import type { Edge, Node } from "@xyflow/react"

import {
  llmChatNode,
  requestNode,
  responseNode,
} from "@/features/flows/nodes/definitions"
import { createNodeInstance } from "@/features/flows/nodes/registries"

/**
 * The starting content for a workflow whose stored graph is still empty.
 *
 * A flow begins at its Request node, so that is what a new canvas opens onto —
 * already holding the one field its policy requires, courtesy of
 * `createNodeInstance`.
 *
 * Built by a function rather than exported as a constant because the returned
 * data is handed to Liveblocks and then mutated as the user edits it. A module
 * -level object would be shared by every workflow opened in the tab, and the
 * second one would inherit the first one's fields.
 */
export function createSeedGraph(): { nodes: Node[]; edges: Edge[] } {
  return {
    nodes: [
      {
        id: "request",
        type: requestNode.type,
        position: { x: 0, y: 0 },
        data: createNodeInstance(requestNode),
      },
      // Seeded beside the Request node only because there is no add-node
      // palette yet, and a node nobody can place is a node nobody can review.
      // Drop this entry the moment the palette lands.
      {
        id: "llm",
        type: llmChatNode.type,
        position: { x: 420, y: 0 },
        data: createNodeInstance(llmChatNode),
      },
      {
        id: "response",
        type: responseNode.type,
        position: { x: 840, y: 0 },
        data: createNodeInstance(responseNode),
      },
    ],
    edges: [],
  }
}
