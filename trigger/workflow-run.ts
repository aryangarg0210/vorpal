/**
 * The orchestrator: one run of one workflow.
 *
 * It owns the schedule and the trace; the child tasks own the work. The shape is
 * a level walk — `planExecution` groups the graph into levels whose members have
 * no dependency on each other, and each level becomes a single batch that the
 * orchestrator waits on before starting the next.
 *
 * Why a batch rather than a loop, and why never `Promise.all`: awaiting several
 * `triggerAndWait` calls concurrently is explicitly unsupported by the platform.
 * Parallelism comes from handing all of a level's items to one batch call, and
 * that is also what makes the level's concurrency governable — the queue and
 * `concurrencyKey` on each item decide how many of them actually run at once.
 *
 * The trace is written per level, not per node: the orchestrator holds the whole
 * level's outcome anyway, so twenty nodes cost one statement instead of twenty.
 */

import {
  batch,
  BatchTriggerError,
  logger,
  metadata,
  task,
  wait,
} from "@trigger.dev/sdk"

// Registers every node type before the run plans its graph. The node task
// imported below registers only its own definition, which would leave the
// Request and Response nodes unknown here.
import "@/features/flows/nodes/definitions"
import {
  planExecution,
  type PlannedNode,
} from "@/features/flows/execution/plan"
import {
  MAX_FAN_OUT_ITEMS,
  MAX_RUN_DISPATCHES,
} from "@/features/flows/execution/limits"
import { queueFor } from "@/features/flows/execution/queues"
import {
  parseRunScope,
  planOptionsFor,
  type RunScope,
} from "@/features/flows/execution/run-scope"
import { toPlannableGraph } from "@/features/flows/execution/snapshot"
import { nodeRunTags } from "@/features/flows/execution/tags"
import {
  finishRun,
  getGraphSnapshot,
  insertNodeRuns,
  markRunStarted,
  stopPendingNodeRuns,
  traceKey,
  updateNodeRuns,
  type NodeRunSeed,
  type NodeRunUpdate,
} from "@/features/flows/execution/trace-repository"
import {
  collectFanOut,
  outputDestinations,
  planDispatch,
  resolveInputs,
  type InputSource,
} from "@/features/flows/execution/values"
import type {
  NodeExecutionOutput,
  NodeRunState,
  PortId,
  PortValue,
} from "@/features/flows/nodes/registries"

import {
  AssetError,
  hydrateAssetRefsInRecord,
} from "@/lib/storage/asset-service"

import type { NodeRunPayload } from "./nodes/node-task"
// Importing a node task gives the batch call a concrete task type to key its
// result types off. Every task built by `defineNodeTask` shares one payload and
// one output shape, so any of them describes all of them.
import type {
  llmAnthropicChatTask,
  llmGeminiChatTask,
  llmOpenAiChatTask,
} from "./nodes/llm"
import type { mediaAiTask, mediaImageTask } from "./nodes/media"

export type WorkflowRunPayload = {
  /** The `workflow_runs` row this run reports into, created before triggering. */
  runId: string
  orgId: string
  workflowId: string
  userId: string
  /** Identifies the frozen graph. The canvas may have moved on since. */
  graphHash: string
  /**
   * The run row's `created_at`, as ISO. Every node-run query is bounded by it
   * so Postgres reads only the partitions this run can have written to.
   */
  runCreatedAt: string
  /** Values for the Request node's fields, keyed by their public labels. */
  input?: Record<string, PortValue>
  scope?: RunScope
  /** Node id → outputs reused from an earlier run instead of executing it again. */
  reusedOutputs?: Record<string, Record<PortId, PortValue>>
}

/**
 * One entry per node the run will walk, published to the run's metadata.
 *
 * This is what the canvas subscribes to. It is deliberately small and flat —
 * metadata is capped at 256KB and re-sent on every change, so outputs live in
 * the trace rows and Trigger's own run records, not here.
 */
export type RunStep = {
  nodeId: string
  nodeType: string
  label: string
  level: number
  state: NodeRunState
  durationMs?: number
  error?: string
  /** Set only while a `map` fan-out is in flight. */
  progress?: { completed: number; total: number }
}

/** Platform ceiling on one batch. A wider level is split across several. */
const MAX_BATCH_ITEMS = 1_000

export const workflowRunTask = task({
  id: "workflow.run",
  machine: "small-1x",
  maxDuration: 3_600,
  // The orchestrator itself is not retried. Its children carry their own retry
  // budgets, and replaying the orchestrator would re-dispatch every level that
  // already succeeded — paying for the whole graph again to recover one node.
  retry: { maxAttempts: 1 },

  // Closes the row for failures the run body never saw — a throw before its
  // try block, or `maxDuration`. It does not fire for crashes, system failures
  // or cancellations; `maintenance.stale-runs` reconciles those. Both writes
  // are guarded to live rows, so repeating what the body already did is a
  // no-op rather than an overwrite.
  onFailure: async ({ payload, error }) => {
    const since = new Date(payload.runCreatedAt)
    await stopPendingNodeRuns(payload.runId, since)
    await finishRun({
      runId: payload.runId,
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
      since,
    })
  },

  run: async (payload: WorkflowRunPayload) => {
    const { runId, workflowId, graphHash } = payload
    const since = new Date(payload.runCreatedAt)

    await markRunStarted(runId)

    const graph = await getGraphSnapshot(graphHash)
    if (!graph) {
      await finishRun({
        runId,
        status: "failed",
        error: "The graph for this run could not be found.",
        since,
      })
      throw new Error(`No graph snapshot for hash ${graphHash}`)
    }

    // Planned again here rather than trusted from the caller. The Server Action
    // plans too, so the user gets an instant verdict, but that verdict came from
    // a client-supplied graph and this is the run that spends money.
    const plan = planExecution(
      toPlannableGraph(graph),
      planOptionsFor(parseRunScope(payload.scope))
    )

    if (!plan.runnable) {
      const errors = plan.issues
        .filter((issue) => issue.severity === "error")
        .map((issue) => issue.message)

      await finishRun({
        runId,
        status: "failed",
        error: errors.join("\n"),
        since,
      })
      return { ok: false as const, issues: plan.issues }
    }

    const reused = payload.reusedOutputs ?? {}
    const executed = plan.nodes.filter((node) => !(node.id in reused))
    const levels = plan.levels
      .map((ids) => ids.filter((id) => !(id in reused)))
      .filter((ids) => ids.length > 0)

    const byId = new Map(plan.nodes.map((node) => [node.id, node]))
    const incomingByNode = new Map<string, typeof plan.edges>()
    for (const edge of plan.edges) {
      const list = incomingByNode.get(edge.target)
      if (list) list.push(edge)
      else incomingByNode.set(edge.target, [edge])
    }

    /* --- publish the whole run up front --------------------------------- */

    // Seeded before anything runs so a canvas opened mid-run paints every node
    // it is waiting on, rather than filling in as results arrive.
    const steps: RunStep[] = executed.map((node) => ({
      nodeId: node.id,
      nodeType: node.type,
      label: node.resolved.label,
      level: node.level,
      state: "queued" as NodeRunState,
    }))
    const stepByNode = new Map(steps.map((step) => [step.nodeId, step]))

    const publish = () => metadata.set("steps", steps)
    publish()
    metadata.set("totalNodes", steps.length)
    await metadata.flush()

    logger.log("Running workflow", {
      runId,
      workflowId,
      nodes: executed.length,
      levels: levels.length,
      reused: Object.keys(reused).length,
    })

    /* --- walk the levels ------------------------------------------------- */

    const outputs = new Map<string, Record<PortId, PortValue>>(
      Object.entries(reused)
    )
    // Shared across levels: a fan-out's width is only known once its inputs
    // exist, so the per-run ceiling can only be enforced as levels are reached.
    const budget = { dispatched: 0 }

    try {
      for (const [level, nodeIds] of levels.entries()) {
        const finished = await runLevel({
          level,
          nodeIds,
          byId,
          incomingByNode,
          outputs,
          steps: stepByNode,
          publish,
          plan,
          payload,
          budget,
        })

        if (!finished.ok) {
          await stopPendingNodeRuns(runId, since)
          await finishRun({
            runId,
            status: "failed",
            error: finished.error,
            since,
          })
          publish()
          await metadata.flush()
          return { ok: false as const, error: finished.error }
        }
      }
    } catch (error) {
      // Flushed before the throw unwinds: a thrown run returns no output, so
      // this metadata is the only record the canvas ever sees of where it got to.
      publish()
      await metadata.flush()
      await stopPendingNodeRuns(runId, since)
      await finishRun({
        runId,
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
        since,
      })
      throw error
    }

    /* --- the answer ------------------------------------------------------ */

    const output = collectResponse(plan.nodes, incomingByNode, outputs)

    await finishRun({ runId, status: "succeeded", output, since })
    publish()
    await metadata.flush()

    return { ok: true as const, output, steps }
  },
})

/* -------------------------------------------------------------------------- */
/* One level                                                                  */
/* -------------------------------------------------------------------------- */

type LevelArgs = {
  level: number
  nodeIds: readonly string[]
  byId: Map<string, PlannedNode>
  incomingByNode: Map<string, ReturnType<typeof planExecution>["edges"]>
  outputs: Map<string, Record<PortId, PortValue>>
  steps: Map<string, RunStep>
  publish: () => void
  plan: ReturnType<typeof planExecution>
  payload: WorkflowRunPayload
  /** Node runs dispatched so far in this workflow run. */
  budget: { dispatched: number }
}

/** One dispatched run: which trace row it reports into, and what produced it. */
type Dispatch = {
  nodeRunId: string
  node: PlannedNode
  itemIndex?: number
  startedAt: number
}

async function runLevel(
  args: LevelArgs
): Promise<{ ok: true } | { ok: false; error: string }> {
  const {
    level,
    nodeIds,
    byId,
    incomingByNode,
    outputs,
    steps,
    publish,
    payload,
    budget,
  } = args
  const { runId, orgId, workflowId, userId } = payload
  const since = new Date(payload.runCreatedAt)

  const seeds: NodeRunSeed[] = []
  const pending: {
    node: PlannedNode
    values: Record<PortId, PortValue>
    sources: Record<PortId, InputSource>
    items: { values: Record<PortId, PortValue>; itemIndex?: number }[]
    isFanOut: boolean
  }[] = []

  /* --- resolve inputs and expand fan-outs ------------------------------- */

  for (const nodeId of nodeIds) {
    const node = byId.get(nodeId)
    if (!node) continue

    const resolved = resolveInputs(
      node,
      incomingByNode.get(nodeId) ?? [],
      outputs
    )

    if (resolved.issues.length > 0) {
      // A value that only became invalid once it arrived. The planner could not
      // have caught it, and the node must not be dispatched with it.
      const step = steps.get(nodeId)
      if (step) {
        step.state = "failed"
        step.error = resolved.issues[0].message
      }
      publish()
      return {
        ok: false,
        error: `${node.resolved.label}: ${resolved.issues[0].message}`,
      }
    }

    let hydratedValues: Record<PortId, PortValue>
    try {
      hydratedValues = await hydrateAssetRefsInRecord(orgId, resolved.values)
    } catch (error) {
      const message =
        error instanceof AssetError
          ? error.message
          : "Attached media assets could not be resolved."
      const step = steps.get(nodeId)
      if (step) {
        step.state = "failed"
        step.error = message
      }
      publish()
      return {
        ok: false,
        error: `${node.resolved.label}: ${message}`,
      }
    }

    const dispatch = planDispatch(node.resolved, hydratedValues)
    if (dispatch.issues.length > 0) {
      return {
        ok: false,
        error: `${node.resolved.label}: ${dispatch.issues[0].message}`,
      }
    }

    if (dispatch.items.length > MAX_FAN_OUT_ITEMS) {
      return {
        ok: false,
        error: `${node.resolved.label}: a node can run over at most ${MAX_FAN_OUT_ITEMS} items (got ${dispatch.items.length}).`,
      }
    }

    const isFanOut = dispatch.plan.kind === "map"

    pending.push({
      node,
      values: hydratedValues,
      sources: resolved.sources,
      items: dispatch.items,
      isFanOut,
    })

    if (dispatch.items.length === 0) {
      // A fan-out over an empty list: no runs, and every output an empty array.
      // Recorded as skipped rather than succeeded, because nothing executed.
      seeds.push({
        runId,
        orgId,
        nodeId,
        nodeType: node.type,
        variantId: node.variantId,
        level,
        state: "skipped",
      })
      continue
    }

    for (const item of dispatch.items) {
      seeds.push({
        runId,
        orgId,
        nodeId,
        nodeType: node.type,
        variantId: node.variantId,
        level,
        itemIndex: isFanOut ? item.itemIndex : undefined,
        itemCount: isFanOut ? dispatch.items.length : undefined,
        state: "queued",
      })
    }
  }

  // Checked before any row is written or any run dispatched, so a run that
  // would cross the ceiling stops cleanly at a level boundary.
  const levelDispatches = seeds.filter((seed) => seed.state === "queued").length
  if (budget.dispatched + levelDispatches > MAX_RUN_DISPATCHES) {
    return {
      ok: false,
      error: `This run would start more than ${MAX_RUN_DISPATCHES} node runs. Reduce the number of items being processed.`,
    }
  }
  budget.dispatched += levelDispatches

  const traceIds = await insertNodeRuns(seeds)

  /* --- split into work we do here and work we dispatch ------------------ */

  // `queue` is a bare name here, not the `{ name, concurrencyLimit }` object
  // that single-trigger accepts: batch dispatch cannot define a queue, only
  // reference one. The limit lives on the task, declared from the same registry
  // spec this name is derived from.
  const batchItems: {
    id: string
    payload: NodeRunPayload
    options: { tags: string[]; queue?: string; concurrencyKey?: string }
  }[] = []
  const dispatches: Dispatch[] = []
  const updates: NodeRunUpdate[] = []

  for (const entry of pending) {
    const { node } = entry
    const step = steps.get(node.id)

    if (entry.items.length === 0) {
      outputs.set(node.id, collectFanOut(node.resolved, []))
      if (step) step.state = "skipped"
      continue
    }

    if (node.execution.runtime !== "task") {
      // Passthrough and inline nodes are computed here rather than dispatched.
      // Paying for a run to move a value from one port to another would double
      // the cost of every flow for nothing.
      const rawResult = runLocally(entry.node, entry.values, payload)
      let result: Record<PortId, PortValue>
      try {
        result = await hydrateAssetRefsInRecord(orgId, rawResult)
      } catch (error) {
        const message =
          error instanceof AssetError
            ? error.message
            : "Attached media assets could not be resolved."
        if (step) {
          step.state = "failed"
          step.error = message
        }
        const id = traceIds.get(traceKey(node.id, undefined))
        if (id) {
          updates.push({
            id,
            state: "failed",
            inputs: entry.values,
            inputSources: entry.sources,
            error: message,
            startedAt: new Date(),
            finishedAt: new Date(),
            durationMs: 0,
          })
          await updateNodeRuns(updates, since)
        }
        return {
          ok: false,
          error: `${node.resolved.label}: ${message}`,
        }
      }
      outputs.set(node.id, result)

      const id = traceIds.get(traceKey(node.id, undefined))
      if (id) {
        updates.push({
          id,
          state: "succeeded",
          inputs: entry.values,
          inputSources: entry.sources,
          outputs: result,
          outputDestinations: outputDestinations(node.id, args.plan.edges),
          startedAt: new Date(),
          finishedAt: new Date(),
          durationMs: 0,
        })
      }
      if (step) step.state = "succeeded"
      continue
    }

    if (step) {
      step.state = "running"
      if (entry.isFanOut) {
        step.progress = { completed: 0, total: entry.items.length }
      }
    }

    for (const item of entry.items) {
      const itemIndex = entry.isFanOut ? item.itemIndex : undefined
      const nodeRunId = traceIds.get(traceKey(node.id, itemIndex))
      if (!nodeRunId) continue

      const queue = queueFor(node.execution.concurrency, {
        orgId,
        workflowId,
        nodeId: node.id,
        nodeType: node.type,
        provider: node.execution.provider,
      })

      batchItems.push({
        id: node.execution.taskId!,
        payload: {
          nodeRunId,
          nodeId: node.id,
          nodeType: node.type,
          variantId: node.variantId,
          values: item.values,
          context: {
            orgId,
            userId,
            workflowId,
            runId,
            itemIndex,
            itemCount: entry.isFanOut ? entry.items.length : undefined,
          },
        },
        options: {
          tags: nodeRunTags({
            orgId,
            runId,
            nodeId: node.id,
            nodeType: node.type,
            variantId: node.variantId,
            provider: node.execution.provider,
          }),
          ...(queue
            ? { queue: queue.name, concurrencyKey: queue.concurrencyKey }
            : {}),
        },
      })

      dispatches.push({
        nodeRunId,
        node,
        itemIndex,
        startedAt: Date.now(),
      })
    }
  }

  // Flushed before the wait: without forcing it, the "running" set above is
  // overwritten by the next `set` before the SDK's background flush, and the
  // canvas never shows the level as in flight at all.
  publish()
  await metadata.flush()

  if (updates.length > 0) await updateNodeRuns(updates, since)

  if (batchItems.length === 0) return { ok: true }

  /* --- dispatch, wait, record ------------------------------------------- */

  const results: NodeExecutionOutput[] = []
  const failures: { dispatch: Dispatch; message: string }[] = []
  const resultUpdates: NodeRunUpdate[] = []
  const perNodeOutputs = new Map<
    string,
    (Record<PortId, PortValue> | undefined)[]
  >()

  // A level wider than the platform's batch ceiling is split. The chunks are
  // sequential, which is slower than one batch would be — but a level that wide
  // is already bounded by its queue's concurrency, not by the batch call.
  for (let offset = 0; offset < batchItems.length; offset += MAX_BATCH_ITEMS) {
    const chunk = batchItems.slice(offset, offset + MAX_BATCH_ITEMS)
    const chunkDispatches = dispatches.slice(offset, offset + MAX_BATCH_ITEMS)

    const { runs } = await withBatchBackoff(() =>
      batch.triggerAndWait<
        | typeof llmGeminiChatTask
        | typeof llmOpenAiChatTask
        | typeof llmAnthropicChatTask
        | typeof mediaImageTask
        | typeof mediaAiTask
      >(chunk)
    )

    runs.forEach((run, index) => {
      const dispatch = chunkDispatches[index]
      if (!dispatch) return

      const durationMs = Date.now() - dispatch.startedAt
      const key = dispatch.node.id
      const slot = perNodeOutputs.get(key) ?? []

      if (run.ok) {
        const output = run.output as NodeExecutionOutput
        results.push(output)
        slot[dispatch.itemIndex ?? 0] = output.outputs

        resultUpdates.push({
          id: dispatch.nodeRunId,
          state: "succeeded",
          triggerRunId: run.id,
          outputs: output.outputs,
          outputDestinations: outputDestinations(
            dispatch.node.id,
            args.plan.edges
          ),
          costUsd: output.costUsd,
          finishedAt: new Date(),
          durationMs,
        })
      } else {
        const message =
          typeof run.error === "object" && run.error && "message" in run.error
            ? String((run.error as { message: unknown }).message)
            : String(run.error)

        failures.push({ dispatch, message })
        slot[dispatch.itemIndex ?? 0] = undefined

        resultUpdates.push({
          id: dispatch.nodeRunId,
          state: "failed",
          triggerRunId: run.id,
          error: message,
          finishedAt: new Date(),
          durationMs,
        })
      }

      perNodeOutputs.set(key, slot)
    })
  }

  /* --- fold results back into the run ----------------------------------- */

  for (const entry of pending) {
    if (entry.node.execution.runtime !== "task") continue
    const slot = perNodeOutputs.get(entry.node.id)
    if (!slot) continue

    const step = steps.get(entry.node.id)
    const nodeFailed = failures.some(
      (failure) => failure.dispatch.node.id === entry.node.id
    )

    outputs.set(
      entry.node.id,
      entry.isFanOut
        ? collectFanOut(entry.node.resolved, slot)
        : (slot[0] ?? {})
    )

    if (step) {
      step.state = nodeFailed ? "failed" : "succeeded"
      step.progress = undefined
      if (nodeFailed) {
        step.error = failures.find(
          (failure) => failure.dispatch.node.id === entry.node.id
        )?.message
      }
    }

    // The inputs and their provenance are recorded once per node, on the first
    // item's row. Repeating the broadcast values on all sixty rows of a fan-out
    // would multiply the trace's size by the width of the widest node.
    const firstId = dispatches.find(
      (d) => d.node.id === entry.node.id
    )?.nodeRunId
    const update = resultUpdates.find((candidate) => candidate.id === firstId)
    if (update) {
      update.inputs = entry.values
      update.inputSources = entry.sources
    }
  }

  await updateNodeRuns(resultUpdates, since)
  publish()
  await metadata.flush()

  if (failures.length > 0) {
    return {
      ok: false,
      error: `${failures[0].dispatch.node.resolved.label}: ${failures[0].message}`,
    }
  }

  return { ok: true }
}

/** Attempts at a batch the platform refused for rate limiting. */
const MAX_BATCH_RATE_LIMIT_RETRIES = 5

/**
 * Sends a batch, waiting out the environment's batch rate limit.
 *
 * The free plan refills 100 runs every ten seconds, shared by every
 * orchestrator in the environment, so a burst of wide levels can be refused.
 * Only a refusal in the `create` phase is retried: the batch never existed, so
 * sending it again cannot start anything twice. The wait is a checkpointed
 * `wait.for` — at least ten seconds, well past the five below which a wait is
 * not checkpointed — so the orchestrator holds no concurrency slot meanwhile.
 */
async function withBatchBackoff<T>(send: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await send()
    } catch (error) {
      const retryable =
        error instanceof BatchTriggerError &&
        error.isRateLimited &&
        error.phase === "create" &&
        attempt < MAX_BATCH_RATE_LIMIT_RETRIES
      if (!retryable) throw error

      const seconds = Math.max(10, Math.ceil((error.retryAfterMs ?? 0) / 1000))
      logger.warn("Batch rate limited, waiting", { attempt, seconds })
      await wait.for({ seconds })
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Nodes that do not need a run                                               */
/* -------------------------------------------------------------------------- */

/**
 * Passthrough nodes, computed in place.
 *
 * The Request node is the only one that produces something out of nothing: its
 * output ports are the flow's public signature, and the caller's values fill
 * them. Ports are addressed by *label* rather than id, because the label is what
 * the signature exposes — `field_1` is an internal handle nobody outside the
 * canvas has ever seen.
 */
function runLocally(
  node: PlannedNode,
  values: Record<PortId, PortValue>,
  payload: WorkflowRunPayload
): Record<PortId, PortValue> {
  const handles = node.resolved.handles

  if (!handles.acceptsInputs) {
    const supplied = payload.input ?? {}
    const produced: Record<PortId, PortValue> = {}
    for (const port of node.resolved.outputs) {
      const value = supplied[port.label] ?? supplied[port.id]
      if (value !== undefined) produced[port.id] = value
    }
    return produced
  }

  // A terminal collects rather than produces; its inputs are read straight off
  // the graph when the run finishes, so it has nothing to hand downstream.
  if (!handles.emitsOutputs) return {}

  // A pass-through utility in the middle of a graph: same-named ports carry
  // through. Nothing in the catalogue is shaped like this yet, and the loop is
  // here so that adding one does not require touching the orchestrator.
  const produced: Record<PortId, PortValue> = {}
  for (const port of node.resolved.outputs) {
    if (values[port.id] !== undefined) produced[port.id] = values[port.id]
  }
  return produced
}

/**
 * The flow's answer: whatever landed on the terminal node's inputs.
 *
 * Keyed by label for the same reason the Request node reads by label — these
 * become the response payload a caller parses.
 */
function collectResponse(
  nodes: readonly PlannedNode[],
  incomingByNode: Map<string, ReturnType<typeof planExecution>["edges"]>,
  outputs: Map<string, Record<PortId, PortValue>>
): Record<string, PortValue> {
  const terminal = nodes.find(
    (node) =>
      node.resolved.handles.acceptsInputs && !node.resolved.handles.emitsOutputs
  )
  if (!terminal) return {}

  const collected: Record<string, PortValue> = {}
  for (const edge of incomingByNode.get(terminal.id) ?? []) {
    if (!edge.targetHandle || !edge.sourceHandle) continue
    const port = terminal.resolved.inputs.find(
      (candidate) => candidate.id === edge.targetHandle
    )
    if (!port) continue
    const value = outputs.get(edge.source)?.[edge.sourceHandle]
    if (value !== undefined) collected[port.label] = value
  }
  return collected
}
