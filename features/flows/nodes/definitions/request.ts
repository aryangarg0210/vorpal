/**
 * Request-Inputs — where a flow starts.
 *
 * It declares no ports of its own. Every field is one a person added, and the
 * set of them *is* the flow's public signature: the parameters a caller sends
 * to the playground or the API. That is why the fields are outputs rather than
 * inputs — the caller supplies them, and they flow downstream from here.
 */

import { defineNode } from "../registries/definition"
import type { UserTypedPolicy } from "../registries/dynamic-ports"
import { nodeRegistry } from "../registries/registry"

export const REQUEST_NODE_TYPE = "io.request"

/**
 * Referenced by the renderer to find the one policy it grows fields through.
 * Exported rather than re-derived so a rename here is a compile error there.
 */
export const REQUEST_FIELD_POLICY_ID = "field"

const fieldPolicy: UserTypedPolicy = {
  id: REQUEST_FIELD_POLICY_ID,
  mode: "user-typed",
  direction: "output",
  /**
   * Spelled out rather than defaulting to every authorable type, because this
   * list is a menu a person reads: `json` has no editor worth showing here, and
   * `document` would sit beside `file` saying almost the same thing. The order
   * is the menu order.
   */
  allowedTypes: [
    "text",
    "number",
    "boolean",
    "image",
    "audio",
    "video",
    "media",
    "file",
  ],
  /**
   * A flow with no inputs is not a thing anyone means to build, and the delete
   * affordance disappears at one field — so `createNodeInstance` seeds the
   * first one and the UI refuses to remove the last.
   */
  min: 1,
  /**
   * Not a guess at what anyone needs, but a ceiling: past this the node is
   * taller than the viewport and the request payload stops being reviewable.
   */
  max: 32,
  renamable: true,
  removable: true,
  idPrefix: "field",
}

export const requestNode = defineNode({
  type: REQUEST_NODE_TYPE,
  label: "Request-Inputs",
  description:
    "Define the input fields for your workflow, these become the request " +
    "parameters for your playground.",
  icon: "log-in",
  // Nothing may connect into it, which `defineNode` enforces by refusing any
  // connectable input on a trigger.
  behavior: "trigger",
  domain: "io",
  category: { group: "input" },
  keywords: [
    "input",
    "request",
    "start",
    "trigger",
    "parameters",
    "playground",
  ],
  dynamicPorts: [fieldPolicy],
  // One entrypoint per flow. Declared here; enforcement lands with the graph
  // validator, since it is a whole-graph question this node cannot answer.
  limits: { maxPerFlow: 1 },
  execution: {
    // It computes nothing — it hands the caller's values to the graph. No task,
    // no cost, and nothing worth caching.
    runtime: "passthrough",
    deterministic: true,
    cacheable: false,
  },
})

nodeRegistry.register(requestNode)
