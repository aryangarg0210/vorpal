import {
  nodeRegistry,
  resolveNode,
  type NodeInstanceData,
  type ResolvedNode,
} from "@/features/flows/nodes/registries"

/**
 * A React Flow node's stored `data` → the resolved node, or null when the type
 * is unknown to the catalogue.
 *
 * Shared because two callers on the canvas need the same three steps and the
 * same "we do not know this node" answer: the connection rule, which resolves
 * both ends of a drag, and the edge, which resolves the source to find out what
 * colour it carries.
 *
 * `wiredInputs` is deliberately never passed. It only affects a port's
 * `binding` and `editable`, which neither caller reads, and computing it means
 * scanning every edge in the graph — on a pointer-move handler, for one field
 * nobody looks at.
 */
export function resolveInstance(data: unknown): ResolvedNode | null {
  const instance = data as NodeInstanceData | undefined
  if (!instance?.type) return null

  const definition = nodeRegistry.get(instance.type)
  if (!definition) return null

  return resolveNode(definition, instance)
}
