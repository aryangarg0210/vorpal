"use client"

import { useCallback, useState } from "react"
import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  type ColorMode,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
} from "@xyflow/react"
import { useTheme } from "next-themes"

// React Flow ships unstyled without this: nodes collapse and the drag targets
// stop lining up with what you see. Importing it from the client component that
// renders the canvas keeps it in this route's bundle instead of every page's.
import "@xyflow/react/dist/style.css"

import type { WorkflowGraph } from "@/features/flows/lib/types"
import { edgeTypes, nodeTypes } from "./node-types"
import { exampleEdges, exampleNodes } from "./example-graph"

type WorkflowCanvasProps = {
  graph: WorkflowGraph
}

/**
 * `graph` is an unvalidated jsonb blob, so it is typed as `unknown[]` upstream.
 * Until the graph gets a schema, treat a non-empty stored graph as nodes and
 * edges and fall back to the quickstart example when it is empty.
 */
function readGraph(graph: WorkflowGraph) {
  const hasContent = graph.nodes.length > 0 || graph.edges.length > 0

  return hasContent
    ? { nodes: graph.nodes as Node[], edges: graph.edges as Edge[] }
    : { nodes: exampleNodes, edges: exampleEdges }
}

function Canvas({ graph }: WorkflowCanvasProps) {
  // React Flow paints its own surface, so it has to be told which theme is
  // active or the canvas stays light while the rest of the app is dark. Before
  // next-themes resolves, "system" is the one value the server and the first
  // client render agree on, which keeps this out of hydration.
  const { resolvedTheme } = useTheme()
  const colorMode: ColorMode =
    resolvedTheme === "dark" || resolvedTheme === "light"
      ? resolvedTheme
      : "system"

  // Lazy initializer: the fallback graph is picked once on mount rather than
  // rebuilt on every render.
  const [initial] = useState(() => readGraph(graph))
  const [nodes, setNodes] = useState<Node[]>(initial.nodes)
  const [edges, setEdges] = useState<Edge[]>(initial.edges)

  // The change-based handlers are the seam Liveblocks plugs into later: the
  // same `changes` arrays that drive local state are what a shared storage
  // mutation would consume, so nothing below has to be rewritten for it.
  const onNodesChange = useCallback(
    (changes: NodeChange[]) =>
      setNodes((current) => applyNodeChanges(changes, current)),
    []
  )

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) =>
      setEdges((current) => applyEdgeChanges(changes, current)),
    []
  )

  const onConnect = useCallback(
    (connection: Connection) =>
      setEdges((current) => addEdge(connection, current)),
    []
  )

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      colorMode={colorMode}
    >
      <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
      <Controls />
      <MiniMap pannable zoomable />
    </ReactFlow>
  )
}

export function WorkflowCanvas({ graph }: WorkflowCanvasProps) {
  return (
    // React Flow measures its own container, so the wrapper needs a resolved
    // height. `min-h-0` stops this flex child from being sized by its content
    // and overflowing the sidebar inset instead of filling it.
    <div className="min-h-0 flex-1">
      {/* Provider is hoisted above the canvas so toolbars and panels rendered
          as siblings can reach the same store through `useReactFlow`. */}
      <ReactFlowProvider>
        <Canvas graph={graph} />
      </ReactFlowProvider>
    </div>
  )
}
