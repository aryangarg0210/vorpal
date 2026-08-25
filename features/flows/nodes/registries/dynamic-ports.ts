/**
 * Ports a node grows at run time rather than declaring up front — everything
 * behind a "+" in the node header, and the Response node's open slot.
 *
 * The split that matters: the *definition* declares a policy (what may be
 * added, of which types, between which bounds), and the *instance* stores the
 * ports a person actually added. Nothing about a user's added ports lives in
 * the registry, so a definition can tighten its policy tomorrow without
 * rewriting graphs saved today.
 */

import {
  input,
  output,
  type InputPort,
  type OutputPort,
  type PortId,
} from "./ports"
import {
  AUTHORABLE_PORT_TYPES,
  isPortTypeId,
  type PortTypeId,
} from "./port-types"

/**
 * The trailing "connect something here" socket. Not persisted and not counted
 * against the policy's maximum — resolution synthesises it whenever another
 * port may still be added, and it disappears at the ceiling.
 */
export const OPEN_SLOT_PORT_ID = "__open"

type DynamicPolicyBase = {
  /** Referenced by every instance the policy creates; keep it stable. */
  id: string
  /** Which side of the node grows. The Request node grows outputs. */
  direction: "input" | "output"
  /** Types a person may pick. Defaults to every authorable type. */
  allowedTypes?: readonly PortTypeId[]
  min?: number
  max?: number
  /** Whether the label is renamable in place. */
  renamable?: boolean
  removable?: boolean
  /** Prefix for generated port ids, e.g. "field" → field_1, field_2. */
  idPrefix?: string
}

/**
 * A person clicks "+", picks a type from a menu, and gets an empty port of
 * that type. This is the Request node: its fields are outputs the flow's
 * caller supplies, and their types are the flow's public signature.
 */
export type UserTypedPolicy = DynamicPolicyBase & {
  mode: "user-typed"
}

/**
 * One always-open socket. Connecting to it turns it into a real, named port and
 * a fresh socket appears beneath. This is the Response node: it accepts
 * anything, and each thing wired in becomes a named field of the response.
 */
export type AutoGrowPolicy = DynamicPolicyBase & {
  mode: "auto-grow"
  /**
   * How a materialised port is named. `source` takes the upstream node's label,
   * which is what produces `gemini_3_1_pro` and `crop_image` in the Response
   * node; `sequence` numbers them; `manual` leaves the person to name it.
   */
  naming?: "source" | "sequence" | "manual"
  /** Label on the empty socket. */
  slotLabel?: string
}

/**
 * A fixed roster of optional ports, revealed as they are needed — ComfyUI's
 * Autogrow, kept because a node like "Combine Images" wants exactly
 * image_1…image_n rather than arbitrary user-named fields.
 */
export type TemplatePolicy = DynamicPolicyBase & {
  mode: "template"
  /** The single type every generated port takes. */
  type: PortTypeId
  /** Explicit names, or a prefix plus `max` when omitted. */
  names?: readonly string[]
}

export type DynamicPortPolicy =
  UserTypedPolicy | AutoGrowPolicy | TemplatePolicy

/**
 * A port a person added, persisted on the node instance. Small on purpose:
 * everything else about the port — its control, its colour, its validation —
 * is derived from `type` at resolution time, so a change to a type's defaults
 * reaches every port already saved in every graph.
 */
export type DynamicPortInstance = {
  id: PortId
  /** Which policy created it, so resolution knows the direction and bounds. */
  policyId: string
  type: PortTypeId
  label: string
  /** Ascending within the policy; gaps are fine. */
  order: number
}

export function allowedTypesFor(
  policy: DynamicPortPolicy
): readonly PortTypeId[] {
  if (policy.mode === "template") return [policy.type]
  return policy.allowedTypes ?? AUTHORABLE_PORT_TYPES
}

export function maxPortsFor(policy: DynamicPortPolicy): number {
  if (policy.mode === "template" && policy.names) return policy.names.length
  // A ceiling exists whether or not the author set one: an unbounded "+" is a
  // node body a thousand rows tall and a payload nothing will accept.
  return policy.max ?? 32
}

export function canAddPort(
  policy: DynamicPortPolicy,
  existing: readonly DynamicPortInstance[]
): boolean {
  const mine = existing.filter((port) => port.policyId === policy.id)
  return mine.length < maxPortsFor(policy)
}

/**
 * Port ids have to be unique across the whole node — a dynamic port shares the
 * handle namespace with the declared ones — and stable, because an edge stores
 * the handle id it landed on. Renaming a port's *label* must never change its
 * id for that reason, which is why the two are separate fields.
 */
export function nextDynamicPortId(
  policy: DynamicPortPolicy,
  taken: ReadonlySet<PortId>
): PortId {
  const prefix = policy.idPrefix ?? policy.id
  for (
    let index = 1;
    index <= maxPortsFor(policy) + taken.size + 1;
    index += 1
  ) {
    const candidate = `${prefix}_${index}`
    if (!taken.has(candidate)) return candidate
  }
  // Unreachable given the loop bound; a readable throw beats a silent collision.
  throw new Error(`Could not allocate a port id for policy "${policy.id}".`)
}

/**
 * Turns a label a person typed, or an upstream node's name, into a port label.
 * Snake case because these become the field names of the flow's request and
 * response payloads, which callers read.
 */
export function normalizePortLabel(value: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
  return cleaned.length > 0 ? cleaned.slice(0, 64) : "field"
}

export function createDynamicPort(
  policy: DynamicPortPolicy,
  args: { type?: PortTypeId; label?: string; taken: ReadonlySet<PortId> },
  existing: readonly DynamicPortInstance[] = []
): DynamicPortInstance {
  const allowed = allowedTypesFor(policy)
  const type = args.type ?? allowed[0]

  if (!isPortTypeId(type) || !allowed.includes(type)) {
    throw new Error(`Policy "${policy.id}" does not accept the type "${type}".`)
  }

  const mine = existing.filter((port) => port.policyId === policy.id)
  const id = nextDynamicPortId(policy, args.taken)

  return {
    id,
    policyId: policy.id,
    type,
    label: normalizePortLabel(args.label ?? `${type}_field`),
    order: mine.reduce((max, port) => Math.max(max, port.order), -1) + 1,
  }
}

/**
 * Realises the stored instances, plus the open socket when one is due, into
 * ports the canvas and the executor can treat exactly like declared ones.
 *
 * The synthetic socket is deliberately typed `any` and never persisted: it is a
 * drop target, and the moment something lands on it the caller replaces it with
 * a real instance carrying the concrete type it received.
 */
export function materializeDynamicPorts(
  policy: DynamicPortPolicy,
  instances: readonly DynamicPortInstance[]
): { inputs: InputPort[]; outputs: OutputPort[] } {
  const mine = instances
    .filter((port) => port.policyId === policy.id)
    .sort((a, b) => a.order - b.order)

  const inputs: InputPort[] = []
  const outputs: OutputPort[] = []

  const push = (id: PortId, type: PortTypeId, label: string, order: number) => {
    if (policy.direction === "input") {
      inputs.push(input[type](id, { label, order, group: policy.id }))
    } else {
      outputs.push(output[type](id, { label, order, group: policy.id }))
    }
  }

  for (const instance of mine) {
    push(instance.id, instance.type, instance.label, instance.order)
  }

  if (policy.mode === "auto-grow" && canAddPort(policy, instances)) {
    push(
      OPEN_SLOT_PORT_ID,
      "any",
      policy.slotLabel ?? "Connect anything",
      mine.length
    )
  }

  return { inputs, outputs }
}
