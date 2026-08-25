import type { NodeTypes } from "@xyflow/react"

import { REQUEST_NODE_TYPE } from "../definitions/request"
import { RequestNode } from "./request/request-node"

/**
 * Node type → React component.
 *
 * The counterpart to `nodeRegistry`: the registry says what a node *is*, this
 * says how to draw it. They are separate maps because the registry is imported
 * by Server Actions and Trigger.dev workers, and a component in it would drag
 * React into both.
 *
 * A node whose type is absent here still resolves and still runs — React Flow
 * falls back to its default renderer — so shipping a definition ahead of its
 * component degrades rather than breaks.
 */
export const nodeRenderers: NodeTypes = {
  [REQUEST_NODE_TYPE]: RequestNode,
}
