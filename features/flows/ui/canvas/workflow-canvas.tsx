"use client"

import { useState } from "react"
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  type ColorMode,
  type Edge,
  type Node,
} from "@xyflow/react"
import { Cursors, useLiveblocksFlow } from "@liveblocks/react-flow"
import { ClientSideSuspense } from "@liveblocks/react/suspense"
import { useTheme } from "next-themes"

// React Flow ships unstyled without this: nodes collapse and the drag targets
// stop lining up with what you see. Importing it from the client component that
// renders the canvas keeps it in this route's bundle instead of every page's.
import "@xyflow/react/dist/style.css"

import { Spinner } from "@/components/ui/spinner"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { WorkflowGraph } from "@/features/flows/lib/types"
import { CanvasDock } from "./canvas-dock"
import { MinimapToggle } from "./minimap-toggle"
import { WorkflowTitle } from "./workflow-title"
import { edgeTypes, nodeTypes } from "./node-types"
import { createSeedGraph } from "./example-graph"
import { useConnectionRules } from "./use-connection-rules"

type WorkflowCanvasProps = {
  graph: WorkflowGraph
  workflowId: string
  name: string
  editable: boolean
}

/**
 * `graph` is an unvalidated jsonb blob, so it is typed as `unknown[]` upstream.
 * Until the graph gets a schema, treat a non-empty stored graph as nodes and
 * edges and fall back to a fresh Request node when it is empty.
 */
function readGraph(graph: WorkflowGraph) {
  const hasContent = graph.nodes.length > 0 || graph.edges.length > 0

  return hasContent
    ? { nodes: graph.nodes as Node[], edges: graph.edges as Edge[] }
    : createSeedGraph()
}

function Canvas({ graph, workflowId, name, editable }: WorkflowCanvasProps) {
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

  // Liveblocks Storage owns the graph from here on. These handlers are the same
  // change-based ones React Flow always wants, except that applying a change
  // writes it into the shared document — which is what makes another person's
  // drag show up here, and what resolves two people dragging the same node.
  //
  // `initial` seeds the room only while its storage is still empty; on every
  // later visit the stored document wins and these values are ignored. That
  // makes the row in Postgres a seed, not a mirror — see the note in the route.
  const {
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    onConnect: connectInRoom,
    onDelete: deleteInRoom,
  } = useLiveblocksFlow<Node, Edge>({
    // Paired with the `ClientSideSuspense` in `WorkflowRoom`, so `nodes` and
    // `edges` are arrays here rather than null-while-loading.
    suspense: true,
    nodes: {
      initial: initial.nodes,
      // Run state is written only by the executor and read by everyone, so
      // it has no edit to reconcile — putting it in Storage would pay CRDT
      // cost and persist churn for it. Marking it local-only keeps a hundred
      // nodes transitioning through a run from becoming hundreds of document
      // mutations; the shared view of a run arrives over Trigger.dev realtime
      // instead, once there is something to run.
      sync: { "*": { run: false } },
    },
    edges: { initial: initial.edges },
  })

  // The registry's connection rule, wrapped around the room's own handlers, so
  // a typed port cannot be wired to one that does not accept it. Without this
  // React Flow's default applies and every handle reaches every other. The
  // delete handler is wrapped too, because a Response field's lifetime is its
  // wire's — removing the edge has to remove the port it created.
  const { isValidConnection, onConnect, onConnectEnd, onDelete } =
    useConnectionRules({
      onConnect: connectInRoom,
      onDelete: deleteInRoom,
    })

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      onConnectEnd={onConnectEnd}
      isValidConnection={isValidConnection}
      // Without this, deleting a node drops it locally but leaves it in
      // Storage, and it reappears for everyone else.
      onDelete={onDelete}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      colorMode={colorMode}
    >
      <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
      <Controls />
      <WorkflowTitle workflowId={workflowId} name={name} editable={editable} />
      <MinimapToggle />
      <CanvasDock />
      {/* Renders everyone else's pointer in canvas space, so cursors track the
          diagram through pan and zoom instead of floating over the viewport. */}
      <Cursors />
    </ReactFlow>
  )
}

export function WorkflowCanvas(props: WorkflowCanvasProps) {
  return (
    // React Flow measures its own container, so the wrapper needs a resolved
    // height. `min-h-0` stops this flex child from being sized by its content
    // and overflowing the sidebar inset instead of filling it.
    <div className="min-h-0 flex-1">
      {/* Nodes render tooltips on their field labels and header info icons, and
          those need a provider above them. It sits outside `ReactFlowProvider`
          so a toolbar rendered beside the canvas shares the same delay group. */}
      <TooltipProvider delay={300}>
        {/* `ReactFlowProvider` lives above this, in `WorkflowCanvasProvider`,
            so the toolbar beside the canvas reaches the same store. */}
        {/* Storage has to load before the canvas can render a single node, so
            it waits here rather than in `WorkflowRoom` — that keeps the wait
            local to the canvas and lets the toolbar paint immediately.
            `ClientSideSuspense` rather than React's own: the suspense hooks
            below throw when run on the server, and this always renders the
            fallback there. */}
        <ClientSideSuspense
          fallback={
            <div className="grid size-full place-items-center">
              <Spinner className="size-5 text-muted-foreground" />
            </div>
          }
        >
          <Canvas {...props} />
        </ClientSideSuspense>
      </TooltipProvider>
    </div>
  )
}
