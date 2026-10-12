"use client"

import { createContext, useContext, useMemo } from "react"
import { useStore, type Edge, type Node } from "@xyflow/react"

import { planExecution, type PlanIssue } from "../plan"

/**
 * The planner's verdict on the canvas, recomputed as the graph is wired.
 *
 * The same `planExecution` the Server Action and the task run, so what this
 * reports before Run is exactly what would refuse the run after it. It runs
 * here, in the browser, because the planner is pure: a server round trip per
 * connection would add latency to learn nothing new.
 *
 * Recomputed on structural change only. Dragging a node rewrites its position
 * on every pointer move, and a position never changes the verdict, so the
 * selector below ignores it: the plan reruns when a node's id, type or data
 * changes, or when an edge is added or removed.
 */

export type GraphValidation = {
  /** Issues that block a run. */
  errors: PlanIssue[]
  /** Issues reported but not blocking. */
  warnings: PlanIssue[]
  /** Every issue, grouped by the node it points at. */
  byNode: ReadonlyMap<string, PlanIssue[]>
  /** False while the canvas has no nodes yet, e.g. before storage loads. */
  ready: boolean
}

const EMPTY: GraphValidation = {
  errors: [],
  warnings: [],
  byNode: new Map(),
  ready: false,
}

const ValidationContext = createContext<GraphValidation | null>(null)

/** Equal when no node gained, lost or changed anything but its position. */
function sameStructure(a: Node[], b: Node[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].id !== b[i].id ||
      a[i].type !== b[i].type ||
      a[i].data !== b[i].data
    ) {
      return false
    }
  }
  return true
}

/**
 * Edges reduced to what a plan reads. Selecting an edge replaces the array,
 * and that must not count as a change either.
 */
function sameWiring(a: Edge[], b: Edge[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].id !== b[i].id ||
      a[i].source !== b[i].source ||
      a[i].target !== b[i].target ||
      a[i].sourceHandle !== b[i].sourceHandle ||
      a[i].targetHandle !== b[i].targetHandle
    ) {
      return false
    }
  }
  return true
}

export function WorkflowValidationProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const nodes = useStore((state) => state.nodes, sameStructure)
  const edges = useStore((state) => state.edges, sameWiring)

  const value = useMemo<GraphValidation>(() => {
    if (nodes.length === 0) return EMPTY

    const plan = planExecution({
      nodes: nodes.map(({ id, type, data }) => ({ id, type, data })),
      edges: edges.map(
        ({ id, source, sourceHandle, target, targetHandle }) => ({
          id,
          source,
          sourceHandle: sourceHandle ?? null,
          target,
          targetHandle: targetHandle ?? null,
        })
      ),
    })

    const byNode = new Map<string, PlanIssue[]>()
    for (const issue of plan.issues) {
      if (!issue.nodeId) continue
      const list = byNode.get(issue.nodeId)
      if (list) list.push(issue)
      else byNode.set(issue.nodeId, [issue])
    }

    return {
      errors: plan.issues.filter((issue) => issue.severity === "error"),
      warnings: plan.issues.filter((issue) => issue.severity === "warning"),
      byNode,
      ready: true,
    }
  }, [nodes, edges])

  return (
    <ValidationContext.Provider value={value}>
      {children}
    </ValidationContext.Provider>
  )
}

export function useGraphValidation(): GraphValidation {
  return useContext(ValidationContext) ?? EMPTY
}

/**
 * The first blocking issue on one node, if any.
 *
 * Safe outside the provider, where it returns `undefined`: node components
 * also render in places with no live canvas behind them.
 */
export function useNodeIssue(nodeId: string): PlanIssue | undefined {
  const issues = useContext(ValidationContext)?.byNode.get(nodeId)
  return issues?.find((issue) => issue.severity === "error") ?? issues?.[0]
}
