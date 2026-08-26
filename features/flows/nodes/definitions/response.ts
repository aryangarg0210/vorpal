/**
 * Response — where a flow ends.
 *
 * The mirror of Request-Inputs. It declares no ports and offers no "+": every
 * field appears because something was wired into it, and the set of them *is*
 * the flow's response payload, the way Request's fields are its request.
 *
 * That is why the policy is `auto-grow` rather than `user-typed`. There is no
 * menu to pick a type from, because the type is whatever the upstream port
 * produces, and no name to type, because the name is the upstream node's —
 * `naming: "source"` is what turns a Gemini node into a `gemini_3_5_flash`
 * field. A person adding an empty, untyped result field by hand would be
 * describing a response the flow cannot produce.
 */

import { defineNode } from "../registries/definition"
import type { AutoGrowPolicy } from "../registries/dynamic-ports"
import { PORT_TYPE_IDS } from "../registries/port-types"
import { nodeRegistry } from "../registries/registry"

export const RESPONSE_NODE_TYPE = "io.response"

/**
 * Referenced by the renderer and by the canvas's connection rule to find the
 * one policy fields grow through. Exported rather than re-derived so a rename
 * here is a compile error there.
 */
export const RESPONSE_FIELD_POLICY_ID = "result"

const resultPolicy: AutoGrowPolicy = {
  id: RESPONSE_FIELD_POLICY_ID,
  mode: "auto-grow",
  direction: "input",
  /**
   * Every type, deliberately wider than Request's curated menu. That list is a
   * menu a person reads and so leaves out what has no editor worth showing;
   * this one is never read by anyone — it is the set of things the node may be
   * handed. Narrowing it would make `createDynamicPort` throw on a perfectly
   * valid wire, and `any` has to be in it because a pass-through utility's
   * output resolves to `any` until something upstream fixes it.
   */
  allowedTypes: PORT_TYPE_IDS,
  /**
   * Not a guess at what anyone needs, but a ceiling: past this the node is
   * taller than the viewport and the response payload stops being reviewable.
   */
  max: 32,
  /**
   * A field's name is the upstream node's, and its lifetime is the wire's — so
   * there is nothing to rename and nothing to remove. Unwiring is the delete
   * affordance, which is why the field cards carry no controls.
   */
  renamable: false,
  removable: false,
  naming: "source",
  slotLabel: "Connect anything",
  idPrefix: "result",
}

export const responseNode = defineNode({
  type: RESPONSE_NODE_TYPE,
  label: "Response",
  description:
    "Collects the results of your workflow. Wire an output into this node " +
    "and it becomes a field of the response.",
  icon: "log-out",
  // Produces nothing downstream, which `defineNode` enforces by refusing any
  // connectable output on a terminal.
  behavior: "terminal",
  domain: "io",
  category: { group: "input" },
  keywords: ["output", "response", "result", "end", "return", "payload"],
  dynamicPorts: [resultPolicy],
  // One exit per flow. Declared here; enforcement lands with the graph
  // validator, since it is a whole-graph question this node cannot answer.
  limits: { maxPerFlow: 1 },
  execution: {
    // It computes nothing — it collects what arrived. No task, no cost, and
    // nothing worth caching.
    runtime: "passthrough",
    deterministic: true,
    cacheable: false,
  },
})

nodeRegistry.register(responseNode)
