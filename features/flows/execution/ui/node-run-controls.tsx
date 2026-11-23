"use client"

import { Play, RotateCcw, Square } from "lucide-react"

import { cn } from "@/lib/utils"
import { Spinner } from "@/components/ui/spinner"

import { useRunsWorkflowId } from "./run-provider"
import { useWorkflowRun } from "./use-workflow-run"

export function NodeRunControls({ nodeId }: { nodeId: string }) {
  // Nodes also render outside a workflow's run providers.
  if (!useRunsWorkflowId()) return null
  return <Controls nodeId={nodeId} />
}

function Controls({ nodeId }: { nodeId: string }) {
  const path = useWorkflowRun({ kind: "path", nodeId })
  const single = useWorkflowRun({ kind: "node", nodeId })

  const busy =
    path.starting || single.starting || path.stopping || single.stopping
  const otherRunLive =
    path.liveRun !== undefined && !path.isLive && !single.isLive

  return (
    <>
      <button
        type="button"
        aria-label={single.isLive ? "Stop re-run" : "Re-run only this node"}
        title={single.isLive ? "Stop re-run" : "Re-run only this node"}
        disabled={busy || otherRunLive || path.isLive}
        onClick={single.isLive ? single.stop : single.start}
        className="nodrag group/rerun grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground/70 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
      >
        {single.starting ? (
          <Spinner className="size-3.5" />
        ) : single.isLive ? (
          <>
            <RotateCcw className="size-3.5 animate-spin [animation-direction:reverse] group-hover/rerun:hidden" />
            <Square className="hidden size-3 fill-current text-destructive group-hover/rerun:block" />
          </>
        ) : (
          <RotateCcw className="size-3.5" />
        )}
      </button>

      <button
        type="button"
        aria-label={path.isLive ? "Stop this run" : "Run this node's path"}
        title={
          path.isLive
            ? "Stop this run"
            : "Run this node and every node feeding it"
        }
        disabled={busy || otherRunLive || single.isLive}
        onClick={path.isLive ? path.stop : path.start}
        className={cn(
          "nodrag group/run flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40",
          path.isLive
            ? "bg-amber-500/15 text-amber-700 hover:bg-destructive/15 hover:text-destructive dark:text-amber-300"
            : "bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400"
        )}
      >
        {path.starting ? (
          <>
            <Spinner className="size-3" />
            Starting
          </>
        ) : path.isLive ? (
          <>
            <Spinner className="size-3 group-hover/run:hidden" />
            <Square className="hidden size-3 fill-current group-hover/run:block" />
            <span className="group-hover/run:hidden">Running</span>
            <span className="hidden group-hover/run:inline">Stop</span>
          </>
        ) : (
          <>
            <Play className="size-3 fill-current" />
            Run
          </>
        )}
      </button>
    </>
  )
}
