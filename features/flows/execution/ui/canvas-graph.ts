import type { Edge, Node } from "@xyflow/react"

/** The canvas graph as the planner and the run action take it, without React Flow's view state. */
export function serializeCanvasGraph(
  nodes: readonly Node[],
  edges: readonly Edge[]
) {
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
