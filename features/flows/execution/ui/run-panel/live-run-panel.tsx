"use client"

import { useMemo } from "react"
import { Play } from "lucide-react"

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

import {
  dbRunIdOf,
  realtimeRunStatus,
  useLatestRun,
  useRecentRuns,
  useRunsControl,
  type WorkflowRun,
} from "../run-provider"
import { RunDetail } from "./run-detail"
import { useRunPanel } from "./run-panel-context"
import { RelativeTime, RunStatusBadge } from "./run-pieces"

/**
 * The Runs tab: the newest run, live, as it executes.
 *
 * It follows whichever run is newest — including one a collaborator just
 * started — because the subscription is per workflow, not per press of Run.
 * Below it, the rest of today's runs, each a click away from its full trace in
 * History.
 */
export function LiveRunPanel() {
  const { workflowId } = useRunsControl()
  const latest = useLatestRun()
  const latestId = latest ? dbRunIdOf(latest) : undefined

  if (!latest || !latestId) {
    return (
      <Empty className="border-none">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Play />
          </EmptyMedia>
          <EmptyTitle>Nothing running</EmptyTitle>
          <EmptyDescription>
            Press Run to watch each node execute here, step by step, with its
            output as soon as it finishes.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <RunDetail key={latestId} workflowId={workflowId} runId={latestId} />
      <EarlierRuns excludeId={latest.id} />
    </div>
  )
}

/** Today's other runs from the realtime window, newest first. */
function EarlierRuns({ excludeId }: { excludeId: string }) {
  const runs = useRecentRuns()
  const { openRun } = useRunPanel()
  const earlier = useMemo(
    () =>
      runs.filter((run) => run.id !== excludeId && dbRunIdOf(run)).slice(0, 8),
    [runs, excludeId]
  )

  if (earlier.length === 0) return null

  return (
    <section className="flex flex-col gap-1" aria-label="Earlier runs">
      <h3 className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
        Recent runs
      </h3>
      <ul className="flex flex-col">
        {earlier.map((run) => (
          <EarlierRunRow key={run.id} run={run} onOpen={openRun} />
        ))}
      </ul>
    </section>
  )
}

function EarlierRunRow({
  run,
  onOpen,
}: {
  run: WorkflowRun
  onOpen: (runId: string) => void
}) {
  const dbId = dbRunIdOf(run)
  if (!dbId) return null

  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(dbId)}
        className="flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-1.5 text-left text-xs hover:bg-accent"
      >
        <RunStatusBadge status={realtimeRunStatus(run)} />
        <RelativeTime date={run.createdAt} className="text-muted-foreground" />
      </button>
    </li>
  )
}
