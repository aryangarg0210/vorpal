"use client"

import { createContext, useContext, useMemo } from "react"
import { useRealtimeRunsWithTag } from "@trigger.dev/react-hooks"

import type { NodeRunState } from "@/features/flows/nodes/registries"
import type { RunStep, workflowRunTask } from "@/trigger/workflow-run"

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

type WorkflowRun = ReturnType<
  typeof useRealtimeRunsWithTag<typeof workflowRunTask>
>["runs"][number]

type RunsContextValue = {
  runs: WorkflowRun[]
  error?: Error
}

const RunsContext = createContext<RunsContextValue | null>(null)

export function WorkflowRunsProvider({
  workflowId,
  accessToken,
  children,
}: {
  workflowId: string
  /** Minted server-side, scoped to read this workflow's runs. */
  accessToken: string
  children: React.ReactNode
}) {
  const { runs, error } = useRealtimeRunsWithTag<typeof workflowRunTask>(
    `flow:${workflowId}`,
    { accessToken }
  )

  const value = useMemo<RunsContextValue>(
    () => ({ runs, error }),
    [runs, error]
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

/** A run is still producing steps while it is queued or executing. */
function isLive(run: WorkflowRun): boolean {
  return run.status === "QUEUED" || run.status === "EXECUTING"
}

/**
 * The steps of a run, wherever they currently live.
 *
 * Prefers the final output, which is guaranteed once the run succeeds, and falls
 * back to the metadata the task publishes as it goes — an in-flight or failed
 * run only ever has the latter, because a thrown run returns no output at all.
 */
function stepsOf(run: WorkflowRun): RunStep[] {
  const live = run.metadata?.steps as RunStep[] | undefined
  return run.output?.steps ?? live ?? []
}

/** The most recent run, live or not. */
export function useLatestRun(): WorkflowRun | undefined {
  const { runs } = useRuns()
  return useMemo(
    () =>
      runs.reduce<WorkflowRun | undefined>(
        (newest, run) =>
          !newest || run.createdAt > newest.createdAt ? run : newest,
        undefined
      ),
    [runs]
  )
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
 * Per-node run state for the latest run, keyed by node id.
 *
 * This is what the canvas paints from. It is returned as a Map rather than
 * spliced into each node's stored `data.run`, so run state never becomes part of
 * the document: a node renders its glow by looking itself up here, and the graph
 * on disk stays exactly what the user drew.
 */
export function useNodeRunStates(): ReadonlyMap<string, NodeRunView> {
  const latest = useLatestRun()

  return useMemo(() => {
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
  }, [latest])
}

/** Every run, newest first, for a history panel. */
export function useRunHistory(): {
  id: string
  status: WorkflowRun["status"]
  createdAt: Date
  isLive: boolean
  steps: RunStep[]
}[] {
  const { runs } = useRuns()

  return useMemo(
    () =>
      [...runs]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((run) => ({
          id: run.id,
          status: run.status,
          createdAt: run.createdAt,
          isLive: isLive(run),
          steps: stepsOf(run),
        })),
    [runs]
  )
}
