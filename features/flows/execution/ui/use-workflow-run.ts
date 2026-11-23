"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { useReactFlow, type Edge, type Node } from "@xyflow/react"

import { toast } from "@/components/ui/toast"
import { REQUEST_NODE_TYPE } from "@/features/flows/nodes/definitions"
import type { PortValue } from "@/features/flows/nodes/registries"
import { resolveInstance } from "@/features/flows/ui/canvas/resolve-instance"
import { useRightSidebar } from "@/features/flows/ui/right-sidebar"

import { cancelWorkflowRunAction, runWorkflowAction } from "../actions"
import { planExecution } from "../plan"
import { planOptionsFor, type RunScope } from "../run-scope"
import { useGraphValidation } from "./graph-validation"
import { useRunPanel } from "./run-panel/run-panel-context"
import {
  isFinishedStatus,
  runScopeOf,
  useLatestRun,
  useLiveRun,
  useRunsControl,
  type WorkflowRun,
} from "./run-provider"

export type WorkflowRunControl = {
  liveRun: WorkflowRun | undefined
  liveScope: RunScope | undefined
  /** The live run was started with this hook's scope. */
  isLive: boolean
  starting: boolean
  stopping: boolean
  start: () => void
  stop: () => void
}

export function useWorkflowRun(scope: RunScope): WorkflowRunControl {
  const { getNodes, getEdges } = useReactFlow()
  const { workflowId, replaceToken } = useRunsControl()
  const liveRun = useLiveRun()
  const latestRun = useLatestRun()
  const validation = useGraphValidation()
  const { setTab } = useRunPanel()
  const { setOpen: openSidebar } = useRightSidebar()
  const [isStarting, startStarting] = useTransition()
  const [stopping, startStopping] = useTransition()

  // Covers the gap between the action returning and the subscription
  // delivering the run, so a second press can't start a duplicate.
  const [startedRunId, setStartedRunId] = useState<string>()
  const awaitingRun =
    startedRunId !== undefined && latestRun?.id !== startedRunId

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

    if (latestRun.status === "CANCELED") return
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

  const liveScope = liveRun ? runScopeOf(liveRun) : undefined

  function start() {
    const nodes = getNodes()
    const edges = getEdges()
    const graph = graphOf(nodes, edges)

    const plan =
      scope.kind === "all"
        ? undefined
        : planExecution(graph, planOptionsFor(scope))
    const blocking = plan
      ? plan.issues.find((issue) => issue.severity === "error")
      : validation.errors[0]
    if (blocking) {
      toast.add({
        title: "This can't run yet",
        description: blocking.message,
        type: "error",
      })
      return
    }

    const plannedEdges = plan
      ? edges.filter((edge) => plan.edges.some((e) => e.id === edge.id))
      : edges
    const { input, missing } = requestInput(nodes, plannedEdges)
    if (missing.length > 0) {
      toast.add({
        title: "Fill in the Request fields first",
        description: `Missing: ${missing.join(", ")}`,
        type: "error",
      })
      return
    }

    startStarting(async () => {
      const result = await runWorkflowAction({
        workflowId,
        graph,
        input,
        scope,
      })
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
          title: "This can't run yet",
          description: issue?.message,
          type: "error",
        })
        return
      }
      replaceToken(result.data.publicAccessToken)
      setStartedRunId(result.data.triggerRunId)
      if (scope.kind === "all") {
        setTab("runs")
        openSidebar(true)
      }
    })
  }

  function stop() {
    if (!liveRun) return
    startStopping(async () => {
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

  return {
    liveRun,
    liveScope,
    isLive: liveScope !== undefined && sameScope(liveScope, scope),
    starting: isStarting || awaitingRun,
    stopping,
    start,
    stop,
  }
}

function sameScope(a: RunScope, b: RunScope): boolean {
  if (a.kind === "all" || b.kind === "all") return a.kind === b.kind
  return a.kind === b.kind && a.nodeId === b.nodeId
}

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

function runErrorOf(run: {
  output?: { ok: boolean; error?: string } | null
  error?: { message?: string }
}): string | undefined {
  if (run.output && run.output.ok === false && "error" in run.output) {
    return run.output.error
  }
  return run.error?.message
}
