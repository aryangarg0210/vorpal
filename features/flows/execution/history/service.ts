/**
 * Run history: the paged list of a workflow's runs, and the full trace of one.
 *
 * Both are reads of what the run task already persists — `workflow_runs` for
 * the run and `workflow_node_runs` for every node execution — so history needs
 * no extra writes, and it survives long after Trigger.dev's own log retention
 * has dropped the runs.
 */

import { runs } from "@trigger.dev/sdk"

import { resolveOrgUsers } from "@/lib/liveblocks/users"
import { refreshAssetRefsForOrg } from "@/lib/storage/asset-service"

// Registers every node type, so a step's label and icon resolve from the
// registry when the snapshot does not carry a custom one.
import "../../nodes/definitions"
import { nodeRegistry } from "../../nodes/registries"
import { planExecution } from "../plan"
import { toPlannableGraph, type CanonicalGraph } from "../snapshot"
import { getGraphSnapshot } from "../trace-repository"
import { WorkflowError } from "../../lib/errors"
import { decodeRunCursor, encodeRunCursor, assertRunId } from "./cursor"
import {
  findNodeRunTriggerId,
  findWorkflowRun,
  listRunNodeExecutions,
  listWorkflowRuns,
} from "./repository"
import type {
  NodeExecution,
  RunActor,
  RunHistoryPage,
  RunSummary,
  RunTrace,
  RunTraceStep,
} from "./types"

export const RUN_HISTORY_PAGE_SIZE = 20

export async function listRunHistory(params: {
  orgId: string
  workflowId: string
  cursor?: string | null
}): Promise<RunHistoryPage> {
  const limit = RUN_HISTORY_PAGE_SIZE
  const rows = await listWorkflowRuns({
    orgId: params.orgId,
    workflowId: params.workflowId,
    cursor: decodeRunCursor(params.cursor),
    limit,
  })

  // The repository returns limit + 1; the extra row only says more exist.
  const hasMore = rows.length > limit
  const page = hasMore ? rows.slice(0, limit) : rows
  const last = page.at(-1)
  const actors = await actorsFor(params.orgId, page)

  return {
    items: page.map((row) => toSummary(row, actors)),
    nextCursor:
      hasMore && last
        ? encodeRunCursor({ createdAt: last.cursorKey, id: last.id })
        : null,
  }
}

export async function getRunTrace(params: {
  orgId: string
  workflowId: string
  runId: string
}): Promise<RunTrace> {
  const run = await findWorkflowRun({
    orgId: params.orgId,
    workflowId: params.workflowId,
    runId: assertRunId(params.runId),
  })
  if (!run) {
    throw new WorkflowError("not_found", "That run could not be found.")
  }

  // Independent reads: the snapshot is keyed by hash, the executions by run.
  const [graph, executions, actors] = await Promise.all([
    getGraphSnapshot(run.graphHash),
    listRunNodeExecutions(run.id, run.createdAt),
    actorsFor(params.orgId, [run]),
  ])

  const steps = buildSteps(graph, executions)
  const refreshed = await refreshAssetRefsForOrg(params.orgId, {
    input: asRecord(run.input),
    output: asRecord(run.output),
    executions: steps.map((step) =>
      step.executions.map((execution) => ({
        inputs: execution.inputs,
        outputs: execution.outputs,
      }))
    ),
  })

  steps.forEach((step, stepIndex) => {
    const stepIo = refreshed.executions[stepIndex]
    if (!stepIo) return
    step.executions.forEach((execution, execIndex) => {
      const io = stepIo[execIndex]
      if (!io) return
      execution.inputs = io.inputs
      execution.outputs = io.outputs
    })
  })

  return {
    run: {
      ...toSummary(run, actors),
      input: refreshed.input,
      output: refreshed.output,
    },
    steps,
  }
}

/**
 * One port's value from one node execution, in full.
 *
 * The trace keeps at most a few kilobytes per value, which a model's reply
 * routinely exceeds. The untruncated value still exists on the Trigger.dev run
 * that produced it — as its output, or inside its payload for an input — for
 * as long as the plan retains runs, so that is where this reads it from.
 *
 * Passthrough nodes never had a Trigger.dev run, and Trigger.dev offloads
 * anything past 512KB to a presigned URL; both are reported plainly rather
 * than fetched, so the canvas can point at the run panel instead.
 */
export async function getNodeRunValue(params: {
  orgId: string
  workflowId: string
  runId: string
  nodeRunId: string
  side: "inputs" | "outputs"
  portId: string
}): Promise<unknown> {
  const run = await findWorkflowRun({
    orgId: params.orgId,
    workflowId: params.workflowId,
    runId: assertRunId(params.runId),
  })
  if (!run) {
    throw new WorkflowError("not_found", "That run could not be found.")
  }

  const triggerRunId = await findNodeRunTriggerId({
    runId: run.id,
    since: run.createdAt,
    nodeRunId: assertRunId(params.nodeRunId),
  })
  if (!triggerRunId) {
    throw new WorkflowError(
      "not_found",
      "The full value was not kept for this step."
    )
  }

  let retrieved: Awaited<ReturnType<typeof runs.retrieve>>
  try {
    retrieved = await runs.retrieve(triggerRunId)
  } catch {
    throw new WorkflowError(
      "not_found",
      "This run is past its log retention, so only the preview remains."
    )
  }

  // A node task returns `NodeExecutionOutput` — `{ outputs, costUsd }` — and
  // takes `NodeRunPayload`, whose resolved inputs are under `values`.
  const record =
    params.side === "outputs"
      ? asRecord(asRecord(retrieved.output)?.outputs)
      : asRecord(asRecord(retrieved.payload)?.values)
  const offloaded =
    params.side === "outputs"
      ? retrieved.outputPresignedUrl
      : retrieved.payloadPresignedUrl

  if (!record) {
    throw new WorkflowError(
      "not_found",
      offloaded
        ? "This value is too large to show on the canvas."
        : "The full value is no longer available."
    )
  }
  // A missing port is an error, not an empty value: returning null here would
  // read on the canvas as "no output yet" for a reply that does exist.
  if (!Object.hasOwn(record, params.portId)) {
    throw new WorkflowError(
      "not_found",
      "The full value is no longer available."
    )
  }
  return refreshAssetRefsForOrg(params.orgId, record[params.portId])
}

/**
 * Every node of the run, in execution order, each with its executions.
 *
 * Built from the frozen graph rather than from the execution rows alone, so a
 * run that failed at level one still lists the nodes it never reached — the
 * panel shows them as not run, which is the honest answer to "what happened to
 * the rest". Labels come from the same snapshot: a node renamed or deleted on
 * the canvas since still reads as it did when it ran.
 */
function buildSteps(
  graph: CanonicalGraph | null,
  executions: Awaited<ReturnType<typeof listRunNodeExecutions>>
): RunTraceStep[] {
  const steps = new Map<string, RunTraceStep>()

  if (graph) {
    const plan = planExecution(toPlannableGraph(graph))
    for (const node of plan.nodes) {
      steps.set(node.id, {
        nodeId: node.id,
        nodeType: node.type,
        label: node.resolved.label,
        icon: node.resolved.icon,
        level: node.level,
        portLabels: Object.fromEntries(
          [...node.resolved.inputs, ...node.resolved.outputs].map((port) => [
            port.id,
            port.label,
          ])
        ),
        executions: [],
      })
    }
  }

  for (const { nodeId, nodeType, level, ...execution } of executions) {
    let step = steps.get(nodeId)
    if (!step) {
      // A node the plan cannot place — its type was uninstalled since, or the
      // snapshot is gone. The trace row still says what it was.
      const definition = nodeRegistry.get(nodeType)
      step = {
        nodeId,
        nodeType,
        label: definition?.label ?? nodeType,
        icon: definition?.icon,
        level,
        portLabels: Object.fromEntries(
          [...(definition?.inputs ?? []), ...(definition?.outputs ?? [])].map(
            (port) => [port.id, port.label]
          )
        ),
        executions: [],
      }
      steps.set(nodeId, step)
    }
    step.executions.push({
      ...execution,
      inputs: asRecord(execution.inputs),
      outputs: asRecord(execution.outputs),
    } satisfies NodeExecution)
  }

  return [...steps.values()].sort(
    (a, b) => a.level - b.level || a.nodeId.localeCompare(b.nodeId)
  )
}

/**
 * Names and avatars for whoever started these runs.
 *
 * Resolved over the org's membership, never the whole Clerk instance, and
 * cached there per org. A lookup that fails costs the panel its avatars, not
 * the history itself.
 */
async function actorsFor(
  orgId: string,
  rows: readonly { userId: string | null }[]
): Promise<Map<string, RunActor>> {
  const userIds = [
    ...new Set(rows.flatMap((row) => (row.userId ? [row.userId] : []))),
  ]
  if (userIds.length === 0) return new Map()

  try {
    const infos = await resolveOrgUsers(orgId, userIds)
    const actors = new Map<string, RunActor>()
    infos.forEach((info, index) => {
      if (info)
        actors.set(userIds[index], { name: info.name, avatar: info.avatar })
    })
    return actors
  } catch (error) {
    console.error("[flows] could not resolve run actors", error)
    return new Map()
  }
}

/**
 * A row narrowed to exactly the summary fields. Picked field by field rather
 * than spread, so a column added to the query later cannot ride along to the
 * browser without someone deciding it should.
 */
function toSummary(
  row: Omit<RunSummary, "actor"> & { userId: string | null },
  actors: ReadonlyMap<string, RunActor>
): RunSummary {
  return {
    id: row.id,
    status: row.status,
    triggerRunId: row.triggerRunId,
    error: row.error,
    costUsdMicros: row.costUsdMicros,
    durationMs: row.durationMs,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    actor: row.userId ? (actors.get(row.userId) ?? null) : null,
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}
