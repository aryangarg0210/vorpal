import type { EdgeTypes, NodeTypes } from "@xyflow/react"

// Importing the definitions module registers every node in `nodeRegistry` as a
// side effect. It happens here rather than in the canvas component so the
// catalogue is populated before the first render reads it.
import "@/features/flows/nodes/definitions"
import { nodeRenderers } from "@/features/flows/nodes/ui/node-renderers"
import { DeletableEdge } from "./deletable-edge"

/**
 * Both maps are module-scope constants on purpose. React Flow treats a new
 * object identity here as a new set of renderers and remounts every node and
 * edge, so an inline `{...}` literal in the component would throw the canvas
 * away on each render.
 */
export const nodeTypes: NodeTypes = nodeRenderers

/**
 * `default` rather than a name of its own, which is what makes this the edge
 * every connection gets. React Flow looks a component up as
 * `edgeTypes[type] ?? builtinEdgeTypes[type]` and falls back to
 * `edgeTypes.default` when the type is unknown — so claiming that key reaches
 * edges already saved in Storage with no `type` field, which a named type would
 * have left on the built-in bezier.
 */
export const edgeTypes: EdgeTypes = {
  default: DeletableEdge,
}
