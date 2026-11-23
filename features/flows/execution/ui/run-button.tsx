"use client"

import { useReactFlow } from "@xyflow/react"
import { GitBranch, Play, RotateCcw, Square } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { resolveInstance } from "@/features/flows/ui/canvas/resolve-instance"

import { FULL_RUN, type RunScope } from "../run-scope"
import { useWorkflowRun } from "./use-workflow-run"

export function WorkflowRunButton() {
  const run = useWorkflowRun(FULL_RUN)

  if (run.liveRun) {
    return (
      <div className="flex items-center gap-2">
        {run.liveScope && run.liveScope.kind !== "all" ? (
          <ScopePill scope={run.liveScope} />
        ) : null}
        <Button
          size="sm"
          variant="destructive"
          disabled={run.stopping}
          onClick={run.stop}
        >
          {run.stopping ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <Square data-icon="inline-start" className="fill-current" />
          )}
          {run.stopping ? "Stopping…" : "Stop"}
        </Button>
      </div>
    )
  }

  return (
    <Button size="sm" disabled={run.starting} onClick={run.start}>
      {run.starting ? (
        <Spinner data-icon="inline-start" />
      ) : (
        <Play data-icon="inline-start" />
      )}
      {run.starting ? "Starting…" : "Run"}
    </Button>
  )
}

function ScopePill({ scope }: { scope: Exclude<RunScope, { kind: "all" }> }) {
  const { getNode } = useReactFlow()
  const label =
    resolveInstance(getNode(scope.nodeId)?.data)?.label ?? "a removed node"
  const Icon = scope.kind === "path" ? GitBranch : RotateCcw

  return (
    <span
      className="flex h-7 max-w-64 items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 text-xs font-medium text-amber-700 dark:text-amber-300"
      title={
        scope.kind === "path"
          ? `Running only the nodes that feed ${label}`
          : `Re-running only ${label}`
      }
    >
      <Spinner className="size-3" />
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className="truncate">
        {scope.kind === "path" ? "Path to " : "Only "}
        {label}
      </span>
    </span>
  )
}
