"use client"

import { ReactFlowProvider } from "@xyflow/react"

/**
 * The React Flow store for one workflow page.
 *
 * Sits above both the canvas and the toolbar that floats over it. The toolbar
 * is rendered as the canvas's sibling, not its child, so a provider inside the
 * canvas left the Run button with no store to read the graph from.
 */
export function WorkflowCanvasProvider({
  children,
}: {
  children: React.ReactNode
}) {
  return <ReactFlowProvider>{children}</ReactFlowProvider>
}
