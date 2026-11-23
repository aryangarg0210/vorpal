"use client"

import { ArrowLeft, History, RotateCw } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"

import type { RunSummary } from "../../history/types"
import {
  realtimeRunStatus,
  useRealtimeRunFor,
  useRunsControl,
  useRunsVersion,
} from "../run-provider"
import { formatCost } from "./format"
import { RunDetail } from "./run-detail"
import { useRunPanel } from "./run-panel-context"
import {
  ActorAvatar,
  RelativeTime,
  RunDuration,
  RunStatusBadge,
} from "./run-pieces"
import { useRunHistory } from "./use-run-data"

/**
 * Every stored run of this workflow, newest first, with a drill-in to any one.
 *
 * The list is Postgres; the live rows on it are overlaid from the realtime
 * subscription, so a run in flight shows its real status and a ticking clock
 * rather than whatever the row said when the page was fetched. The list itself
 * refetches whenever a run starts or finishes.
 */
export function RunHistoryPanel() {
  const { workflowId } = useRunsControl()
  const { openRunId, closeRun } = useRunPanel()
  const version = useRunsVersion()
  const history = useRunHistory(workflowId, version)

  if (openRunId) {
    return (
      <div className="flex flex-col gap-3">
        <Button
          variant="ghost"
          size="sm"
          onClick={closeRun}
          className="-ml-2 w-fit text-muted-foreground"
        >
          <ArrowLeft data-icon="inline-start" />
          All runs
        </Button>
        <RunDetail
          // Remount per run, so expanded rows and picked items never carry
          // over from one run to the next.
          key={openRunId}
          workflowId={workflowId}
          runId={openRunId}
          summary={history.items.find((run) => run.id === openRunId)}
        />
      </div>
    )
  }

  if (history.status === "loading" && history.items.length === 0) {
    return <HistorySkeleton />
  }

  if (history.status === "error" && history.items.length === 0) {
    return (
      <Empty className="border-none">
        <EmptyHeader>
          <EmptyTitle>Couldn&apos;t load run history</EmptyTitle>
          <EmptyDescription>{history.error}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  if (history.items.length === 0) {
    return (
      <Empty className="border-none">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <History />
          </EmptyMedia>
          <EmptyTitle>No runs yet</EmptyTitle>
          <EmptyDescription>
            Every run of this workflow is kept here, with what each node
            received and produced.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-1">
        {history.items.map((run) => (
          <HistoryRow key={run.id} run={run} />
        ))}
      </ul>
      {history.nextCursor ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => void history.loadMore()}
          disabled={history.loadingMore}
          className="w-full"
        >
          {history.loadingMore ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <RotateCw data-icon="inline-start" />
          )}
          {history.loadingMore ? "Loading…" : "Load older runs"}
        </Button>
      ) : (
        <p className="py-2 text-center text-[11px] text-muted-foreground">
          That&apos;s every run.
        </p>
      )}
    </div>
  )
}

function HistoryRow({ run }: { run: RunSummary }) {
  const { openRun } = useRunPanel()
  const realtime = useRealtimeRunFor(run.id)
  const status = realtime ? realtimeRunStatus(realtime) : run.status
  const live = status === "queued" || status === "running"
  const cost = formatCost(run.costUsdMicros)

  return (
    <li>
      <button
        type="button"
        onClick={() => openRun(run.id)}
        className={cn(
          "flex w-full flex-col gap-1.5 rounded-lg border bg-background/40 px-3 py-2.5 text-left transition-colors hover:border-foreground/20 hover:bg-accent",
          live && "border-blue-500/40"
        )}
      >
        <span className="flex items-center justify-between gap-2">
          <RunStatusBadge status={status} />
          <ActorAvatar actor={run.actor} />
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <RelativeTime date={run.createdAt} />
          <Dot />
          <RunDuration
            startedAt={realtime?.startedAt ?? run.startedAt}
            durationMs={run.durationMs}
            live={live}
          />
          {cost ? (
            <>
              <Dot />
              <span>{cost}</span>
            </>
          ) : null}
        </span>
        {run.error && !live ? (
          <span className="line-clamp-2 text-xs text-destructive/90">
            {run.error}
          </span>
        ) : null}
      </button>
    </li>
  )
}

function Dot() {
  return <span aria-hidden>·</span>
}

function HistorySkeleton() {
  return (
    <div className="flex flex-col gap-1">
      {[0, 1, 2, 3].map((key) => (
        <div key={key} className="flex flex-col gap-2 rounded-lg border p-3">
          <div className="flex justify-between">
            <Skeleton className="h-5 w-20 rounded-full" />
            <Skeleton className="size-5 rounded-full" />
          </div>
          <Skeleton className="h-3 w-32" />
        </div>
      ))}
    </div>
  )
}
