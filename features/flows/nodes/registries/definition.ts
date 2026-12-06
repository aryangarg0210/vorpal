/**
 * The node definition: the single declaration every other part of the system
 * reads.
 *
 * A definition is pure data. No functions, no components, no imports outside
 * this folder. That is what lets the canvas, a Server Action and a Trigger.dev
 * worker share one module, and what keeps the door open to caching the
 * catalogue as JSON or serving it to a runtime that is not this one.
 *
 * Where behaviour is needed it is inverted out: React renderers are looked up
 * by `type` in the UI layer, executors by `type` in a server-only registry.
 * Adding a node therefore never edits a switch statement anywhere.
 */

import type { DynamicPortPolicy } from "./dynamic-ports"
import type { ExecutionContract } from "./execution"
import {
  sortPorts,
  type InputPort,
  type OutputPort,
  type Port,
  type PortGroup,
  type PortId,
  type PortValue,
} from "./ports"
import { isPortTypeId } from "./port-types"
import {
  handlePolicyFor,
  type NodeBehavior,
  type NodeDomainId,
  type NodeStatus,
  type PaletteGroupId,
} from "./taxonomy"

/**
 * Globally unique and permanent. It is written into every saved graph, so
 * renaming one orphans nodes; deprecate and `supersededBy` instead.
 *
 * Dotted namespace, lower-case alphanumeric segments separated by `.`, `-`, or
 * `_`: `llm.chat`, `image.crop`, `image.bg_remove`, `browser.navigate`. The
 * namespace is what keeps a third-party node from colliding with ours once
 * plugins land.
 */
export type NodeTypeId = string

const NODE_TYPE_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/

/* -------------------------------------------------------------------------- */
/* Variants                                                                   */
/* -------------------------------------------------------------------------- */

/** Fields a variant may override on an inherited port. Never `id` or direction. */
export type InputPortOverride = Omit<Partial<InputPort>, "id" | "direction">
export type OutputPortOverride = Omit<Partial<OutputPort>, "id" | "direction">

export type PortPatch<TPort extends Port, TOverride> = {
  /** Ports this variant has and the base does not. */
  add?: readonly TPort[]
  /** Base ports this variant does not have — a text-only model dropping vision. */
  omit?: readonly PortId[]
  /** Shallow field overrides on inherited ports, keyed by port id. */
  patch?: Readonly<Record<PortId, TOverride>>
}

/**
 * One selectable flavour of a node: a model, a provider tier, a preset.
 *
 * A variant is not a node. It shares the node's implementation, its execution
 * shape and its category, and differs only in what the catalogue says about it
 * — which is exactly the relationship between "Gemini 3.5 Flash" and
 * "Claude 4.5 Sonnet" under one `llm.chat`. Modelling them as separate
 * definitions would mean N copies of one schema drifting apart.
 */
export type NodeVariant = {
  id: string
  label: string
  description?: string
  icon?: string
  /** Extra search terms specific to this variant (e.g. provider aliases). */
  keywords?: readonly string[]
  /** Short trailing marker in the palette, e.g. "new", "preview". */
  badge?: string
  status?: NodeStatus
  /**
   * Free-form capability tags — "vision", "tools", "json-mode", "streaming".
   * Read by the UI to explain why a port is missing, and by the executor to
   * refuse a request the model cannot serve.
   */
  capabilities?: readonly string[]
  inputs?: PortPatch<InputPort, InputPortOverride>
  outputs?: PortPatch<OutputPort, OutputPortOverride>
  /** Per-variant starting values, e.g. a different default temperature. */
  defaults?: Readonly<Record<PortId, PortValue>>
  /** Merged over the node's contract: its own task, pricing or rate limit. */
  execution?: Partial<ExecutionContract>
}

export type NodeVariantSet = {
  /**
   * The input port whose value names the active variant — the Model dropdown.
   * Keeping the selection in an ordinary port means it is wirable, savable and
   * validated like any other value, instead of being a second state channel.
   */
  portId: PortId
  defaultId: string
  options: readonly NodeVariant[]
  /**
   * Whether each variant gets its own row in the add-node menu. True for models
   * — people look for "Gemini", not for "LLM Call" — and false for a preset
   * that only makes sense once the node is already on the canvas.
   */
  listInPalette?: boolean
}

/* -------------------------------------------------------------------------- */
/* Definition                                                                 */
/* -------------------------------------------------------------------------- */

export type NodeDefinition = {
  type: NodeTypeId
  /**
   * Bumped when a change to this definition cannot be absorbed by resolution —
   * a port renamed, a type narrowed. Stored on every instance so a loader knows
   * which migration to run. Adding an optional port does *not* need a bump,
   * because resolution fills it in.
   */
  schemaVersion: number
  label: string
  description: string
  /** Icon key resolved by the UI layer. */
  icon: string
  behavior: NodeBehavior
  domain: NodeDomainId
  category: { group: PaletteGroupId; order?: number }
  /** Extra search terms: synonyms, old names, provider names. */
  keywords: readonly string[]
  status: NodeStatus
  /** Collapsible sections of the node body, e.g. "Settings". */
  groups: readonly PortGroup[]
  inputs: readonly InputPort[]
  outputs: readonly OutputPort[]
  dynamicPorts: readonly DynamicPortPolicy[]
  variants?: NodeVariantSet
  execution: ExecutionContract
  /** Guards against a graph shape the flow cannot mean — one Response node. */
  limits?: { maxPerFlow?: number }
  docsUrl?: string
  /** Where users of a deprecated node should go. */
  supersededBy?: NodeTypeId
}

/** What an author writes. Everything with a sane default is optional. */
export type NodeDefinitionInput = Omit<
  NodeDefinition,
  | "schemaVersion"
  | "keywords"
  | "status"
  | "groups"
  | "inputs"
  | "outputs"
  | "dynamicPorts"
> & {
  schemaVersion?: number
  keywords?: readonly string[]
  status?: NodeStatus
  groups?: readonly PortGroup[]
  inputs?: readonly InputPort[]
  outputs?: readonly OutputPort[]
  dynamicPorts?: readonly DynamicPortPolicy[]
}

export class NodeDefinitionError extends Error {
  constructor(
    readonly type: NodeTypeId,
    message: string
  ) {
    super(`Node "${type}": ${message}`)
    this.name = "NodeDefinitionError"
  }
}

/**
 * Validates and freezes a definition.
 *
 * Every check here is a mistake that would otherwise surface as a broken node
 * in a user's canvas, so it throws at module load: a definition file is
 * imported when the process starts, which makes a bad definition a boot failure
 * in CI rather than a support ticket.
 */
export function defineNode(spec: NodeDefinitionInput): NodeDefinition {
  const definition: NodeDefinition = {
    schemaVersion: 1,
    keywords: [],
    status: "stable",
    groups: [],
    inputs: [],
    outputs: [],
    dynamicPorts: [],
    ...spec,
  }

  validateDefinition(definition)
  return deepFreeze(definition)
}

function validateDefinition(definition: NodeDefinition): void {
  const fail = (message: string) => {
    throw new NodeDefinitionError(definition.type, message)
  }

  if (!NODE_TYPE_PATTERN.test(definition.type)) {
    fail('type must be lower-case, dot-namespaced, e.g. "llm.chat".')
  }
  if (definition.label.trim().length === 0) fail("label is required.")

  // --- port ids -----------------------------------------------------------
  // Inputs and outputs share one namespace because React Flow handle ids are
  // unique per node, not per side. Two ports named `image` would make an edge
  // ambiguous the moment the graph is reloaded.
  //
  // Extracted rather than inlined because a variant's added ports have to
  // satisfy exactly the same rules, against the port set *that variant* ends up
  // with. Two copies of these checks is how the variant path drifted from the
  // base path in the first place.
  const checkPort = (port: Port, seen: Set<PortId>, origin: string) => {
    if (seen.has(port.id)) fail(`${origin} duplicate port id "${port.id}".`)
    seen.add(port.id)

    if (port.types.length === 0)
      fail(`${origin} port "${port.id}" declares no types.`)
    for (const type of port.types) {
      if (!isPortTypeId(type))
        fail(`${origin} port "${port.id}" has unknown type "${type}".`)
    }
    if (port.group && !definition.groups.some((g) => g.id === port.group)) {
      fail(`${origin} port "${port.id}" references unknown group "${port.group}".`)
    }
  }

  const seen = new Set<PortId>()
  const allPorts: Port[] = [...definition.inputs, ...definition.outputs]
  for (const port of allPorts) checkPort(port, seen, "")

  // --- behavior vs handles ------------------------------------------------
  // A trigger may still carry configuration a person fills in; what it may not
  // carry is a wirable input, because nothing can precede it.
  const policy = handlePolicyFor(definition.behavior)
  if (!policy.acceptsInputs) {
    const wirable = definition.inputs.filter((port) => port.connectable)
    if (wirable.length > 0) {
      fail(
        `behavior "${definition.behavior}" cannot have connectable inputs ` +
          `(${wirable.map((p) => p.id).join(", ")}); mark them connectable: false.`
      )
    }
  }
  if (!policy.emitsOutputs) {
    const wirable = definition.outputs.filter((port) => port.connectable)
    if (wirable.length > 0) {
      fail(
        `behavior "${definition.behavior}" cannot have connectable outputs ` +
          `(${wirable.map((p) => p.id).join(", ")}).`
      )
    }
  }

  // --- dynamic port policies ---------------------------------------------
  const policyIds = new Set<string>()
  for (const dynamic of definition.dynamicPorts) {
    if (policyIds.has(dynamic.id))
      fail(`duplicate dynamic policy "${dynamic.id}".`)
    policyIds.add(dynamic.id)

    if (dynamic.direction === "input" && !policy.acceptsInputs) {
      fail(
        `policy "${dynamic.id}" grows inputs on a ${definition.behavior} node.`
      )
    }
    if (dynamic.direction === "output" && !policy.emitsOutputs) {
      fail(
        `policy "${dynamic.id}" grows outputs on a ${definition.behavior} node.`
      )
    }
    // Generated ports are filed under a group named after the policy, so the
    // policy id must not collide with a declared group meant for static ports.
    if (definition.groups.some((g) => g.id === dynamic.id)) {
      fail(`policy "${dynamic.id}" collides with a declared port group.`)
    }
    if (seen.has(dynamic.idPrefix ?? dynamic.id)) {
      fail(
        `policy "${dynamic.id}" would generate ids colliding with a static port.`
      )
    }
  }

  // --- variants -----------------------------------------------------------
  const variants = definition.variants
  if (variants) {
    const selector = definition.inputs.find(
      (port) => port.id === variants.portId
    )
    if (!selector) {
      fail(
        `variants reference input "${variants.portId}", which does not exist.`
      )
    }

    if (variants.options.length === 0) fail("variants declare no options.")

    const variantIds = new Set<string>()
    for (const variant of variants.options) {
      if (variantIds.has(variant.id)) fail(`duplicate variant "${variant.id}".`)
      variantIds.add(variant.id)

      for (const removed of variant.inputs?.omit ?? []) {
        if (!definition.inputs.some((port) => port.id === removed)) {
          fail(`variant "${variant.id}" omits unknown input "${removed}".`)
        }
      }
      for (const removed of variant.outputs?.omit ?? []) {
        if (!definition.outputs.some((port) => port.id === removed)) {
          fail(`variant "${variant.id}" omits unknown output "${removed}".`)
        }
      }
      // A variant must not omit the port that selects it, or changing the model
      // would remove the only way to change it back.
      if (variant.inputs?.omit?.includes(variants.portId)) {
        fail(`variant "${variant.id}" omits its own selector port.`)
      }

      // Added ports go through the same checks as declared ones, against the
      // namespace this variant actually resolves to: base ports minus what it
      // omits. Without this a variant could add a port whose id already exists,
      // and `applyPatch` would happily return both — one id, two handles, and
      // every edge that landed on it ambiguous on the next load.
      //
      // Checking against the post-omit set is deliberate: replacing a port by
      // omitting it and adding a differently-typed one under the same id is a
      // legitimate thing for a variant to do.
      const omitted = new Set<PortId>([
        ...(variant.inputs?.omit ?? []),
        ...(variant.outputs?.omit ?? []),
      ])
      const variantSeen = new Set<PortId>(
        allPorts
          .filter((port) => !omitted.has(port.id))
          .map((port) => port.id)
      )
      const origin = `variant "${variant.id}":`
      for (const port of variant.inputs?.add ?? []) {
        checkPort(port, variantSeen, origin)
      }
      for (const port of variant.outputs?.add ?? []) {
        checkPort(port, variantSeen, origin)
      }
    }

    if (!variantIds.has(variants.defaultId)) {
      fail(`default variant "${variants.defaultId}" is not among the options.`)
    }
  }

  // --- execution ----------------------------------------------------------
  if (definition.execution.runtime === "task" && !definition.execution.taskId) {
    fail('execution.runtime "task" requires a taskId.')
  }
  if (definition.execution.runtime !== "task" && definition.execution.taskId) {
    fail('taskId is only meaningful for execution.runtime "task".')
  }

  // --- type templates -----------------------------------------------------
  // A template with a single member cannot be resolved by anything, which is
  // almost always a typo in the second port's template id.
  const templates = new Map<string, number>()
  for (const port of allPorts) {
    if (!port.typeTemplate) continue
    templates.set(
      port.typeTemplate,
      (templates.get(port.typeTemplate) ?? 0) + 1
    )
  }
  for (const [template, count] of templates) {
    if (count < 2) fail(`type template "${template}" is used by only one port.`)
  }
}

/* -------------------------------------------------------------------------- */
/* Reading a definition                                                       */
/* -------------------------------------------------------------------------- */

export function findVariant(
  definition: NodeDefinition,
  variantId: string | undefined
): NodeVariant | undefined {
  const variants = definition.variants
  if (!variants) return undefined
  const wanted = variantId ?? variants.defaultId
  return (
    variants.options.find((variant) => variant.id === wanted) ??
    variants.options.find((variant) => variant.id === variants.defaultId)
  )
}

/**
 * Ports the node has under a given variant: base ports minus omissions, plus
 * additions, with overrides applied — sorted the way the body renders.
 *
 * Deliberately independent of any instance. Two callers need this without one:
 * the palette, which previews a variant before it exists on the canvas, and
 * connection validation for a node the user has not touched.
 */
export function portsForVariant(
  definition: NodeDefinition,
  variant: NodeVariant | undefined
): { inputs: InputPort[]; outputs: OutputPort[] } {
  const inputs = applyPatch(definition.inputs, variant?.inputs)
  const outputs = applyPatch(definition.outputs, variant?.outputs)

  if (variant?.defaults) {
    for (let index = 0; index < inputs.length; index += 1) {
      const override = variant.defaults[inputs[index].id]
      if (override !== undefined) {
        inputs[index] = { ...inputs[index], defaultValue: override }
      }
    }
  }

  return { inputs: sortPorts(inputs), outputs: sortPorts(outputs) }
}

function applyPatch<TPort extends Port, TOverride extends object>(
  base: readonly TPort[],
  patch: PortPatch<TPort, TOverride> | undefined
): TPort[] {
  if (!patch) return [...base]

  const omitted = new Set(patch.omit ?? [])
  const result = base
    .filter((port) => !omitted.has(port.id))
    .map((port) => {
      const override = patch.patch?.[port.id]
      // Shallow on purpose: a variant that needs a different validation object
      // states the whole object, which is easier to read at the call site than
      // a half-merged one is to reason about.
      return override ? ({ ...port, ...override } as TPort) : port
    })

  return [...result, ...(patch.add ?? [])]
}

/** The execution contract with the active variant's overrides merged in. */
export function executionForVariant(
  definition: NodeDefinition,
  variant: NodeVariant | undefined
): ExecutionContract {
  if (!variant?.execution) return definition.execution
  return { ...definition.execution, ...variant.execution }
}

/**
 * Freezes the definition graph so a consumer cannot mutate the shared
 * catalogue. Definitions are module singletons read by every open canvas in the
 * process; one accidental `port.label = …` would leak across tenants.
 */
function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value
  if (Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const key of Object.getOwnPropertyNames(value)) {
    deepFreeze((value as Record<string, unknown>)[key])
  }
  return value
}
