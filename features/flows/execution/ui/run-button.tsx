"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { useReactFlow, type Edge, type Node } from "@xyflow/react"
import { Play, Square } from "lucide-react"

import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { REQUEST_NODE_TYPE } from "@/features/flows/nodes/definitions"
import type { PortValue } from "@/features/flows/nodes/registries"
import { resolveInstance } from "@/features/flows/ui/canvas/resolve-instance"

import { cancelWorkflowRunAction, runWorkflowAction } from "../actions"
import { useRightSidebar } from "@/features/flows/ui/right-sidebar"

import { useGraphValidation } from "./graph-validation"
import { useRunPanel } from "./run-panel/run-panel-context"
import {
  isFinishedStatus,
  useLatestRun,
  useLiveRun,
  useRunsControl,
} from "./run-provider"

/**
 * Runs the workflow on the canvas, or stops the run in flight.
 *
 * Everything that decides whether a run may start happens on the server; what
 * happens here is only the part that can be answered instantly. The graph is
 * already checked as it is wired (`WorkflowValidationProvider`), so a press on
 * a broken graph is a toast rather than a round trip — the Server Action and
 * the task both plan again, and theirs are the verdicts that count.
 *
 * The run itself never depends on this page staying open. The action starts a
 * Trigger.dev run and returns; the canvas only watches it through the shared
 * realtime subscription, so closing the tab leaves the run going.
 */
export function WorkflowRunButton() {
  const { getNodes, getEdges } = useReactFlow()
  const { workflowId, replaceToken } = useRunsControl()
  const liveRun = useLiveRun()
  const latestRun = useLatestRun()
  const [isPending, startTransition] = useTransition()
  const validation = useGraphValidation()
  const { setTab } = useRunPanel()
  const { setOpen: openSidebar } = useRightSidebar()

  // The Trigger.dev id of the last run this button started. It closes the gap
  // between the action returning and the subscription delivering the run, so
  // the button cannot be pressed twice in between.
  const [startedRunId, setStartedRunId] = useState<string>()
  const awaitingRun =
    startedRunId !== undefined && latestRun?.id !== startedRunId

  // Reports how a run started here ended, once. The ref only records what has
  // been announced; nothing about rendering depends on it.
  const announced = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!startedRunId || latestRun?.id !== startedRunId) return
    if (
      announced.current === startedRunId ||
      !isFinishedStatus(latestRun.status)
    ) {
      return
    }
    announced.current = startedRunId

    if (latestRun.status === "COMPLETED" && latestRun.output?.ok !== false) {
      toast.add({ title: "Run finished", type: "success" })
    } else {
      toast.add({
        title: "Run did not finish",
        description: runErrorOf(latestRun) ?? "Open the run for details.",
        type: "error",
      })
    }
  }, [latestRun, startedRunId])

  if (liveRun) {
    return (
      <Button
        size="sm"
        variant="destructive"
        disabled={isPending}
        onClick={() =>
          startTransition(async () => {
            const result = await cancelWorkflowRunAction({
              workflowId,
              triggerRunId: liveRun.id,
            })
            if (!result.ok) {
              toast.add({
                title: "Couldn't stop the run",
                description: result.error,
                type: "error",
              })
            }
          })
        }
      >
        <Square data-icon="inline-start" className="fill-current" />
        Stop
      </Button>
    )
  }

  const starting = isPending || awaitingRun

  return (
    <Button
      size="sm"
      disabled={starting}
      onClick={() => {
        const nodes = getNodes()
        const edges = getEdges()
        const graph = graphOf(nodes, edges)

        const blocking = validation.errors[0]
        if (blocking) {
          toast.add({
            title: "This workflow can't run yet",
            description: blocking.message,
            type: "error",
          })
          return
        }

        const { input, missing } = requestInput(nodes, edges)
        if (missing.length > 0) {
          toast.add({
            title: "Fill in the Request fields first",
            description: `Missing: ${missing.join(", ")}`,
            type: "error",
          })
          return
        }

        startTransition(async () => {
          const result = await runWorkflowAction({ workflowId, graph, input })
          if (!result.ok) {
            toast.add({
              title: "Couldn't start the run",
              description: result.error,
              type: "error",
            })
            return
          }
          if (!result.data.ok) {
            const issue = result.data.issues.find(
              (candidate) => candidate.severity === "error"
            )
            toast.add({
              title: "This workflow can't run yet",
              description: issue?.message,
              type: "error",
            })
            return
          }
          // A fresh hour of subscription, minted with the run.
          replaceToken(result.data.publicAccessToken)
          setStartedRunId(result.data.triggerRunId)
          // Bring the live view forward, so the run is watched from the
          // moment it starts rather than found later.
          setTab("runs")
          openSidebar(true)
        })
      }}
    >
      <Play data-icon="inline-start" />
      {starting ? "Starting…" : "Run"}
    </Button>
  )
}

/**
 * The graph as the planner and the action take it.
 *
 * React Flow nodes carry measurement and selection state alongside the stored
 * fields; none of it means anything to a run, and all of it would ride along
 * in the action's request body.
 */
function graphOf(nodes: Node[], edges: Edge[]) {
  return {
    nodes: nodes.map(({ id, type, data }) => ({ id, type, data })),
    edges: edges.map(({ id, source, sourceHandle, target, targetHandle }) => ({
      id,
      source,
      sourceHandle: sourceHandle ?? null,
      target,
      targetHandle: targetHandle ?? null,
    })),
  }
}

/**
 * The run's input: each Request field's value, keyed by its label.
 *
 * Keyed by label because the label is the flow's public signature — it is how
 * a run started from the API names its inputs too. A field that is wired into
 * the graph but left empty is reported rather than sent, since the node it
 * feeds would otherwise fail after the run has already been paid for.
 */
function requestInput(nodes: Node[], edges: Edge[]) {
  const input: Record<string, PortValue> = {}
  const missing: string[] = []

  for (const node of nodes) {
    if (node.type !== REQUEST_NODE_TYPE) continue
    const resolved = resolveInstance(node.data)
    if (!resolved) continue
    const values = (node.data as { values?: Record<string, PortValue> }).values

    for (const port of resolved.outputs) {
      const value = values?.[port.id]
      const wired = edges.some(
        (edge) => edge.source === node.id && edge.sourceHandle === port.id
      )
      if (value === undefined || value === null || value === "") {
        if (wired) missing.push(port.label)
        continue
      }
      input[port.label] = value
    }
  }

  return { input, missing }
}

/** The message a finished-but-failed run carries, wherever it put it. */
function runErrorOf(run: {
  output?: { ok: boolean; error?: string } | null
  error?: { message?: string }
}): string | undefined {
  if (run.output && run.output.ok === false && "error" in run.output) {
    return run.output.error
  }
  return run.error?.message
}
