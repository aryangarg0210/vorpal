"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react"
import { useRealtimeRunsWithTag } from "@trigger.dev/react-hooks"

import { refreshRunsTokenAction } from "@/features/flows/execution/actions"
import type { RunStatus } from "@/features/flows/execution/history/types"
import {
  TAG_PREFIX,
  workflowSubscriptionTag,
} from "@/features/flows/execution/tags"
import {
  nodeValuesOf,
  type NodeRunValues,
} from "@/features/flows/execution/node-values"
import {
  parseRunScope,
  RUN_SCOPE_METADATA_KEY,
  type RunScope,
} from "@/features/flows/execution/run-scope"
import type { NodeRunState } from "@/features/flows/nodes/registries"
import type { RunStep, workflowRunTask } from "@/trigger/workflow-run"
import { useRunTrace } from "./run-panel/use-run-data"

/**
 * One realtime subscription per open canvas, shared by everything that paints
 * run state.
 *
 * Subscribing by *tag* rather than by run id is what makes this a single socket
 * for the life of the canvas: the token is scoped to `flow:<id>`, so runs
 * started later — including ones a collaborator started — arrive on the same
 * subscription with no re-subscribe and no new token.
 *
 * Run state deliberately does not live in Liveblocks. It is server-authoritative
 * and meaningless once the run ends, and writing every node transition into the
 * shared document would make a CRDT mutation out of each one.
 */

export type WorkflowRun = ReturnType<
  typeof useRealtimeRunsWithTag<typeof workflowRunTask>
>["runs"][number]

type RunsContextValue = {
  workflowId: string
  runs: WorkflowRun[]
  /** Per-node state of the latest run, computed once for every node to read. */
  nodeStates: ReadonlyMap<string, NodeRunView>
  /** What the latest run's Response node collected; see `LatestResponse`. */
  latestResponse: LatestResponse
  /** Per-node inputs and outputs of the latest run, from its stored trace. */
  nodeValues: ReadonlyMap<string, NodeRunValues>
  /** Swaps in a fresher token, e.g. the one a successful Run hands back. */
  replaceToken: (token: string) => void
  error?: Error
}

/** Must match the `id` of `workflowRunTask`, which cannot be imported here. */
const WORKFLOW_RUN_TASK_ID = "workflow.run"

/** How far back the subscription reaches when a canvas opens. */
const RUN_WINDOW = "1d"

/**
 * How often the subscription token is renewed. Tokens are minted for an hour
 * (`SUBSCRIPTION_TTL`), so a canvas left open renews well before expiry rather
 * than dropping its subscription mid-run.
 */
const TOKEN_REFRESH_MS = 45 * 60 * 1000

const NO_NODE_VALUES: ReadonlyMap<string, NodeRunValues> = new Map()

const RunsContext = createContext<RunsContextValue | null>(null)

export function WorkflowRunsProvider({
  workflowId,
  accessToken: initialToken,
  children,
}: {
  workflowId: string
  /** Minted server-side, scoped to read this workflow's runs. */
  accessToken: string
  children: React.ReactNode
}) {
  const [accessToken, setAccessToken] = useState(initialToken)

  useEffect(() => {
    const timer = setInterval(async () => {
      const result = await refreshRunsTokenAction(workflowId)
      if (result.ok) setAccessToken(result.data)
    }, TOKEN_REFRESH_MS)
    return () => clearInterval(timer)
  }, [workflowId])

  const { runs, error } = useRealtimeRunsWithTag<typeof workflowRunTask>(
    workflowSubscriptionTag(workflowId),
    {
      accessToken,
      // The payload is the Request node's input, which nothing here reads and
      // which can be large. `output` stays: a finished run's steps live there.
      skipColumns: ["payload"],
      // Bounds what a canvas downloads on connect. Older runs belong to the
      // trace tables, not to a live socket.
      createdAt: RUN_WINDOW,
    }
  )

  // Only orchestrator runs describe the whole graph. Node runs are no longer
  // filed under `flow:`, but a run tagged before that change, or a task added
  // later with the wrong tags, must not become "the latest run".
  const orchestratorRuns = useMemo(
    () => runs.filter((run) => run.taskIdentifier === WORKFLOW_RUN_TASK_ID),
    [runs]
  )

  // Built here, once per update, rather than in each node: every node on the
  // canvas reads it, and a per-node build would repeat the same walk N times.
  const latest = useMemo(() => latestOf(orchestratorRuns), [orchestratorRuns])
  const nodeStates = useMemo(() => nodeStatesOf(latest), [latest])
  // A path or single-node run never reaches the Response node, so it must not
  // replace the answer the last full run left there.
  const latestResponse = useMemo(
    () =>
      responseOf(
        latestOf(
          orchestratorRuns.filter((run) => runScopeOf(run).kind === "all")
        )
      ),
    [orchestratorRuns]
  )

  // Values are not on the socket — metadata is capped and re-sent whole on
  // every change — so they are read from the trace rows instead. The key moves
  // whenever a node changes state, and the rows are written before the step
  // is published, so each refetch finds what the socket just announced.
  const latestDbRunId = latest ? (dbRunIdOf(latest) ?? null) : null
  const stepsKey = useMemo(
    () =>
      latest
        ? `${latest.status}|${stepsOf(latest)
            .map((step) => `${step.nodeId}:${step.state}`)
            .join("|")}`
        : "",
    [latest]
  )
  const trace = useRunTrace(workflowId, latestDbRunId, stepsKey)
  const loadedTrace = "trace" in trace ? trace.trace : undefined
  const nodeValues = useMemo(
    () =>
      loadedTrace && loadedTrace.run.id === latestDbRunId
        ? nodeValuesOf(loadedTrace)
        : NO_NODE_VALUES,
    [loadedTrace, latestDbRunId]
  )

  const replaceToken = useCallback((token: string) => setAccessToken(token), [])

  const value = useMemo<RunsContextValue>(
    () => ({
      workflowId,
      runs: orchestratorRuns,
      nodeStates,
      latestResponse,
      nodeValues,
      replaceToken,
      error,
    }),
    [
      workflowId,
      orchestratorRuns,
      nodeStates,
      latestResponse,
      nodeValues,
      replaceToken,
      error,
    ]
  )

  return <RunsContext.Provider value={value}>{children}</RunsContext.Provider>
}

function useRuns(): RunsContextValue {
  const context = useContext(RunsContext)
  if (!context) {
    throw new Error("useRuns must be used within a WorkflowRunsProvider")
  }
  return context
}

/**
 * Statuses a run cannot leave. Everything else is live — including the ones
 * that look idle: an orchestrator waiting on a batch of node runs is
 * checkpointed and reports `WAITING` or `FROZEN` for most of its life, and
 * `REATTEMPTING` or `DELAYED` will still go on to produce steps.
 */
const FINISHED_STATUSES: ReadonlySet<string> = new Set([
  "COMPLETED",
  "CANCELED",
  "FAILED",
  "CRASHED",
  "INTERRUPTED",
  "SYSTEM_FAILURE",
  "EXPIRED",
  "TIMED_OUT",
])

export function isFinishedStatus(status: string): boolean {
  return FINISHED_STATUSES.has(status)
}

/** A run is still producing steps until it reaches a finished status. */
function isLive(run: WorkflowRun): boolean {
  return !isFinishedStatus(run.status)
}

/**
 * The steps of a run, wherever they currently live.
 *
 * Prefers the final output, which is guaranteed once the run succeeds, and falls
 * back to the metadata the task publishes as it goes — an in-flight or failed
 * run only ever has the latter, because a thrown run returns no output at all.
 */
export function stepsOf(run: WorkflowRun): RunStep[] {
  const live = run.metadata?.steps as RunStep[] | undefined
  return run.output?.steps ?? live ?? []
}

function latestOf(runs: readonly WorkflowRun[]): WorkflowRun | undefined {
  return runs.reduce<WorkflowRun | undefined>(
    (newest, run) =>
      !newest || run.createdAt > newest.createdAt ? run : newest,
    undefined
  )
}

/** The most recent run, live or not. */
export function useLatestRun(): WorkflowRun | undefined {
  const { runs } = useRuns()
  return useMemo(() => latestOf(runs), [runs])
}

export function runScopeOf(run: WorkflowRun): RunScope {
  return parseRunScope(run.metadata?.[RUN_SCOPE_METADATA_KEY])
}

export function useScopedRunNodes(): ReadonlySet<string> | undefined {
  const runs = useContext(RunsContext)?.runs
  return useMemo(() => {
    const live = runs?.find(isLive)
    if (!live) return undefined
    const scope = runScopeOf(live)
    if (scope.kind === "all") return undefined
    return new Set([scope.nodeId, ...stepsOf(live).map((step) => step.nodeId)])
  }, [runs])
}

/** The run currently in flight, if any. A Stop button reads this. */
export function useLiveRun(): WorkflowRun | undefined {
  const { runs } = useRuns()
  return useMemo(() => runs.find(isLive), [runs])
}

export type NodeRunView = {
  state: NodeRunState
  error?: string
  durationMs?: number
  progress?: { completed: number; total: number }
}

/**
 * Per-node run state for one run, keyed by node id.
 *
 * This is what the canvas paints from. It is a Map rather than state spliced
 * into each node's stored `data.run`, so run state never becomes part of the
 * document: a node renders its glow by looking itself up here, and the graph
 * on disk stays exactly what the user drew.
 */
function nodeStatesOf(
  latest: WorkflowRun | undefined
): ReadonlyMap<string, NodeRunView> {
  const states = new Map<string, NodeRunView>()
  if (!latest) return states

  for (const step of stepsOf(latest)) {
    // Live fan-out progress arrives on its own metadata key, not inside
    // `steps`: each child increments `progress:<nodeId>` on the parent as it
    // finishes, which the orchestrator never sees — it is blocked on the
    // batch. The step carries the total, the counter carries the count.
    const completed = latest.metadata?.[`progress:${step.nodeId}`]
    const progress =
      step.progress && typeof completed === "number"
        ? { completed, total: step.progress.total }
        : step.progress

    states.set(step.nodeId, {
      state: step.state,
      error: step.error,
      durationMs: step.durationMs,
      progress,
    })
  }
  return states
}

/** Per-node run state for the latest run. */
export function useNodeRunStates(): ReadonlyMap<string, NodeRunView> {
  return useRuns().nodeStates
}

/**
 * One node's state in the latest run, or `undefined` when it has none.
 *
 * Safe outside the provider, where it also returns `undefined`: node
 * components render wherever a graph is drawn, and only a workflow's own
 * canvas has runs to show.
 */
export function useNodeRunView(nodeId: string): NodeRunView | undefined {
  return useContext(RunsContext)?.nodeStates.get(nodeId)
}

/**
 * The latest run's answer, as the Response node shows it.
 *
 * `values` is keyed by result-field *label* (`gemini_3_5_flash`), because that
 * is how `collectResponse` keys the run's output — the label is the flow's
 * public response signature, the same name an API caller reads. Only a run that
 * succeeded has values; the other states say why there are none.
 */
export type LatestResponse =
  | { status: "none" }
  | { status: "running" }
  | { status: "failed"; error?: string }
  | { status: "succeeded"; values: Readonly<Record<string, unknown>> }

const NO_RESPONSE: LatestResponse = { status: "none" }

function responseOf(run: WorkflowRun | undefined): LatestResponse {
  if (!run) return NO_RESPONSE
  if (!isFinishedStatus(run.status)) return { status: "running" }

  const output = run.output
  if (output && output.ok && "output" in output) {
    return { status: "succeeded", values: output.output }
  }
  const error =
    output && !output.ok && "error" in output
      ? output.error
      : run.error?.message
  return { status: "failed", error }
}

/**
 * What the latest run's Response node collected. Safe outside the provider,
 * where there are no runs and so no response.
 */
export function useLatestResponse(): LatestResponse {
  return useContext(RunsContext)?.latestResponse ?? NO_RESPONSE
}

/**
 * What one node received and produced in the latest run, or `undefined` before
 * it has run. Safe outside the provider, like `useNodeRunView`.
 */
export function useNodeRunValues(nodeId: string): NodeRunValues | undefined {
  return useContext(RunsContext)?.nodeValues.get(nodeId)
}

/** The workflow open on this canvas, or `undefined` outside the provider. */
export function useRunsWorkflowId(): string | undefined {
  return useContext(RunsContext)?.workflowId
}

/** The workflow these runs belong to, and a way to adopt a fresher token. */
export function useRunsControl(): {
  workflowId: string
  replaceToken: (token: string) => void
} {
  const { workflowId, replaceToken } = useRuns()
  return { workflowId, replaceToken }
}

/**
 * Our `workflow_runs.id` for a realtime run, read from its `run:` tag.
 *
 * The two ids name the same run from different sides — Trigger's is what the
 * socket delivers, ours is what the trace tables are keyed by — and the tag is
 * the join. The payload carries it too, but the subscription skips payloads.
 */
export function dbRunIdOf(run: WorkflowRun): string | undefined {
  const prefix = `${TAG_PREFIX.run}:`
  return run.tags.find((tag) => tag.startsWith(prefix))?.slice(prefix.length)
}

/**
 * A realtime run's status in the same vocabulary as `workflow_runs.status`, so
 * one badge renders both. `COMPLETED` is not automatically a success: a graph
 * that fails returns `{ ok: false }` rather than throwing.
 */
export function realtimeRunStatus(run: WorkflowRun): RunStatus {
  switch (run.status) {
    case "COMPLETED":
      return run.output?.ok === false ? "failed" : "succeeded"
    case "CANCELED":
      return "canceled"
    case "PENDING_VERSION":
    case "QUEUED":
    case "DEQUEUED":
    case "DELAYED":
    case "WAITING":
      return run.startedAt ? "running" : "queued"
    default:
      return isFinishedStatus(run.status) ? "failed" : "running"
  }
}

/** The realtime view of one stored run, while it is inside the socket's window. */
export function useRealtimeRunFor(
  dbRunId: string | undefined
): WorkflowRun | undefined {
  const { runs } = useRuns()
  return useMemo(
    () =>
      dbRunId ? runs.find((run) => dbRunIdOf(run) === dbRunId) : undefined,
    [runs, dbRunId]
  )
}

/**
 * Changes whenever a run starts, moves status, or finishes — and only then.
 * Metadata ticks (a node finishing) leave it alone, so a stored list keyed on
 * it refetches once per run transition rather than once per node.
 */
export function useRunsVersion(): string {
  const { runs } = useRuns()
  return useMemo(
    () =>
      runs
        .map((run) => `${run.id}:${realtimeRunStatus(run)}`)
        .sort()
        .join("|"),
    [runs]
  )
}

/**
 * The runs inside the subscription's window, newest first. Stored history past
 * that window comes from `listRunHistoryAction`, not from here.
 */
export function useRecentRuns(): WorkflowRun[] {
  const { runs } = useRuns()
  return useMemo(
    () =>
      [...runs].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    [runs]
  )
}
