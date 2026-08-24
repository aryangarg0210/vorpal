import type { EdgeTypes, NodeTypes } from "@xyflow/react"

/**
 * Both maps are module-scope constants on purpose. React Flow treats a new
 * object identity here as a new set of renderers and remounts every node and
 * edge, so an inline `{...}` literal in the component would throw the canvas
 * away on each render.
 *
 * Empty for now — the realtime-data and browser-interaction node renderers get
 * registered here, and nothing else about the canvas has to change.
 */
export const nodeTypes: NodeTypes = {}

export const edgeTypes: EdgeTypes = {}
