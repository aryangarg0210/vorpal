import type { EdgeTypes, NodeTypes } from "@xyflow/react"

// Importing the definitions module registers every node in `nodeRegistry` as a
// side effect. It happens here rather than in the canvas component so the
// catalogue is populated before the first render reads it.
import "@/features/flows/nodes/definitions"
import { nodeRenderers } from "@/features/flows/nodes/ui/node-renderers"

/**
 * Both maps are module-scope constants on purpose. React Flow treats a new
 * object identity here as a new set of renderers and remounts every node and
 * edge, so an inline `{...}` literal in the component would throw the canvas
 * away on each render.
 */
export const nodeTypes: NodeTypes = nodeRenderers

export const edgeTypes: EdgeTypes = {}
