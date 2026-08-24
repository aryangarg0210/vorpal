import type { Edge, Node } from "@xyflow/react"

/**
 * The graph from the React Flow quickstart, used as the starting content for a
 * workflow whose stored graph is still empty. It exists so a freshly created
 * workflow opens onto something you can drag, connect and zoom rather than a
 * blank viewport; real seeding belongs to the node palette once that lands.
 */
export const exampleNodes: Node[] = [
  { id: "n1", position: { x: 0, y: 0 }, data: { label: "Node 1" } },
  { id: "n2", position: { x: 0, y: 100 }, data: { label: "Node 2" } },
]

export const exampleEdges: Edge[] = [
  { id: "n1-n2", source: "n1", target: "n2" },
]
