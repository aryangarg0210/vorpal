/**
 * The other half of the split: what a *placed* node stores, and how a stored
 * instance plus its definition become the thing the canvas renders and the
 * executor runs.
 *
 * An instance stores as little as it can get away with — the variant, the
 * values a person typed, the ports they added, the last run's status. It never
 * copies the definition's ports. That is what lets a node gain a port, tighten
 * a bound or change an icon and have every graph already saved in Postgres and
 * in Liveblocks Storage pick the change up on next open, with no migration.
 *
 * `NodeInstanceData` is what lands in a React Flow node's `data` and therefore
 * in a Liveblocks `LiveObject`, so it stays plain JSON: no class instances, no
 * `undefined` where `null` will do, nothing that will not survive a round trip.
 */

import {
  findVariant,
  portsForVariant,
  executionForVariant,
  type NodeDefinition,
  type NodeTypeId,
  type NodeVariant,
} from "./definition"
import {
  createDynamicPort,
  materializeDynamicPorts,
  type DynamicPortInstance,
} from "./dynamic-ports"
import type { ExecutionContract } from "./execution"
import {
  sortPorts,
  validatePortValue,
  type InputPort,
  type OutputPort,
  type PortGroup,
  type PortId,
  type PortIssue,
  type PortValue,
} from "./ports"
import { IDLE_RUN_STATUS, type NodeRunStatus } from "./run-state"
import { handlePolicyFor, NODE_DOMAINS, type HandlePolicy } from "./taxonomy"

export type NodeInstanceData = {
  type: NodeTypeId
  /** The definition version this instance was written against. */
  schemaVersion: number
  /** Absent means the definition's default variant. */
  variantId?: string
  /** Values for unwired inputs. Wired ports are absent, not null — see below. */
  values: Record<PortId, PortValue>
  dynamicPorts: DynamicPortInstance[]
  run: NodeRunStatus
  /**
   * The last run's outputs, kept so a preview survives a reload and a reopened
   * canvas is not blank. Cleared when an upstream edit invalidates it.
   */
  outputs?: Record<PortId, PortValue>
  /** A name the user typed over the definition's label. */
  label?: string
  ui?: {
    collapsedGroups?: string[]
    width?: number
  }
}

/**
 * Where an input's value comes from.
 *
 * `wired`  — an upstream edge supplies it. The editor is disabled and any local
 *   value is ignored, which is the rule the screenshots show as
 *   "Prompt supplied by wired input…".
 * `manual` — a person filled it in.
 * `unbound`— neither. Required and unbound is what makes a node un-runnable.
 */
export type PortBinding = "wired" | "manual" | "unbound"

export type ResolvedInputPort = InputPort & {
  binding: PortBinding
  /** False whenever the port is wired and `lockWhenConnected` holds. */
  editable: boolean
  /** The manual value, or the default. Never the upstream value — see below. */
  value: PortValue | undefined
  issues: PortIssue[]
}

export type ResolvedOutputPort = OutputPort & {
  /** The last run's value for this port, if there was one. */
  value: PortValue | undefined
}

export type ResolvedNode = {
  definition: NodeDefinition
  variant: NodeVariant | undefined
  /** The user's label, else the variant's, else the definition's. */
  label: string
  icon: string
  /** Domain accent, used for the node's chrome. */
  accent: string
  handles: HandlePolicy
  groups: readonly PortGroup[]
  inputs: ResolvedInputPort[]
  outputs: ResolvedOutputPort[]
  execution: ExecutionContract
  run: NodeRunStatus
  /** Every port issue, flattened, so the header badge is one check. */
  issues: PortIssue[]
  /** False while a required input is unbound or a value fails validation. */
  runnable: boolean
}

/**
 * What resolution needs to know about the graph around the node. Passed in
 * rather than read, because this module must not know what an edge is — that
 * keeps it usable from a worker holding a payload rather than a canvas.
 */
export type ResolutionContext = {
  /** Ids of input ports that currently have an edge landing on them. */
  wiredInputs?: ReadonlySet<PortId>
}

const NO_WIRES: ReadonlySet<PortId> = new Set()

/** A fresh instance of a node, ready to drop on the canvas. */
export function createNodeInstance(
  definition: NodeDefinition,
  options: { variantId?: string } = {}
): NodeInstanceData {
  const variant = findVariant(definition, options.variantId)
  const { inputs, outputs } = portsForVariant(definition, variant)

  const values: Record<PortId, PortValue> = {}
  for (const port of inputs) {
    if (port.defaultValue !== undefined) values[port.id] = port.defaultValue
  }

  // The variant selector is an ordinary port, so the choice has to be written
  // into `values` as well as onto the instance, or the dropdown opens empty.
  if (definition.variants && variant) {
    values[definition.variants.portId] = variant.id
  }

  return {
    type: definition.type,
    schemaVersion: definition.schemaVersion,
    variantId: variant?.id,
    values,
    dynamicPorts: seedDynamicPorts(definition, [...inputs, ...outputs]),
    run: { ...IDLE_RUN_STATUS },
  }
}

/**
 * Creates the ports a policy requires up front.
 *
 * A Request node declares `min: 1` because a flow with no inputs is not a
 * thing anyone means to build, and because its delete affordance disappears at
 * one field — so the node has to arrive holding that first field rather than
 * arriving empty and immediately violating its own policy.
 *
 * `auto-grow` policies are skipped: their open slot already gives the user
 * somewhere to connect, and seeding one would leave a named, empty port beside
 * it that nothing put there.
 */
function seedDynamicPorts(
  definition: NodeDefinition,
  declaredPorts: readonly { id: PortId }[]
): DynamicPortInstance[] {
  const seeded: DynamicPortInstance[] = []
  // Generated ids share the node's handle namespace with the declared ports,
  // so the declared ones are reserved before the first id is allocated.
  const taken = new Set<PortId>(declaredPorts.map((port) => port.id))

  for (const policy of definition.dynamicPorts) {
    if (policy.mode === "auto-grow") continue

    const min = policy.min ?? 0
    for (let index = 0; index < min; index += 1) {
      const port = createDynamicPort(policy, { taken }, seeded)
      seeded.push(port)
      taken.add(port.id)
    }
  }

  return seeded
}

/**
 * Definition + instance + surrounding wires → everything a renderer or an
 * executor needs, with nothing left to derive.
 *
 * Note what it deliberately does *not* do: it never fetches an upstream value.
 * A wired port is marked `wired` and left without one, because the value only
 * exists once the upstream node has run, and that is the executor's business.
 * Keeping this function free of graph traversal is what makes it cheap enough
 * to call on every render of every node on the canvas.
 */
export function resolveNode(
  definition: NodeDefinition,
  data: NodeInstanceData,
  context: ResolutionContext = {}
): ResolvedNode {
  const variant = findVariant(definition, data.variantId)
  const base = portsForVariant(definition, variant)
  const wired = context.wiredInputs ?? NO_WIRES

  // Dynamic ports are appended per policy so their relative order is the order
  // the user created them in, independent of the declared ports around them.
  //
  // Declared ids win on collision. `createDynamicPort` reserves them through
  // `taken`, so a fresh port can never collide — but a graph saved before the
  // definition grew a static port can, and resolving both would put two handles
  // under one id and let one `values` entry stand for two ports. The declared
  // port is the authoritative one, so the stored port is dropped rather than
  // shadowing it.
  const declaredIds = new Set<PortId>([
    ...base.inputs.map((port) => port.id),
    ...base.outputs.map((port) => port.id),
  ])
  const dynamicInputs: InputPort[] = []
  const dynamicOutputs: OutputPort[] = []
  for (const policy of definition.dynamicPorts) {
    const grown = materializeDynamicPorts(policy, data.dynamicPorts)
    for (const port of grown.inputs) {
      if (declaredIds.has(port.id)) continue
      declaredIds.add(port.id)
      dynamicInputs.push(port)
    }
    for (const port of grown.outputs) {
      if (declaredIds.has(port.id)) continue
      declaredIds.add(port.id)
      dynamicOutputs.push(port)
    }
  }

  const issues: PortIssue[] = []

  const inputs = sortPorts([...base.inputs, ...dynamicInputs]).map((port) =>
    resolveInput(port, data, wired, issues)
  )

  const outputs = sortPorts([...base.outputs, ...dynamicOutputs]).map(
    (port): ResolvedOutputPort => ({
      ...port,
      value: data.outputs?.[port.id],
    })
  )

  return {
    definition,
    variant,
    label: data.label ?? variant?.label ?? definition.label,
    icon: variant?.icon ?? definition.icon,
    accent: NODE_DOMAINS[definition.domain].accent,
    handles: handlePolicyFor(definition.behavior),
    // A policy's generated ports render under a group named for the policy, so
    // the Request node's added fields sit together instead of interleaving.
    groups: [
      ...definition.groups,
      ...definition.dynamicPorts.map((policy) => ({
        id: policy.id,
        label: "",
        order: Number.MAX_SAFE_INTEGER,
      })),
    ],
    inputs,
    outputs,
    execution: executionForVariant(definition, variant),
    run: data.run,
    issues,
    runnable: issues.length === 0,
  }
}

function resolveInput(
  port: InputPort,
  data: NodeInstanceData,
  wired: ReadonlySet<PortId>,
  issues: PortIssue[]
): ResolvedInputPort {
  const isWired = port.connectable && wired.has(port.id)
  const stored = data.values[port.id]
  const value = stored !== undefined ? stored : port.defaultValue

  let binding: PortBinding = "unbound"
  if (isWired) binding = "wired"
  else if (value !== undefined && value !== null && value !== "")
    binding = "manual"

  // A wired port is satisfied by definition — whatever arrives is checked
  // against the port at dispatch, not here, because nothing has run yet.
  const portIssues = binding === "wired" ? [] : validatePortValue(port, value)
  issues.push(...portIssues)

  return {
    ...port,
    binding,
    editable: !(isWired && port.lockWhenConnected),
    value,
    issues: portIssues,
  }
}

/**
 * Whether a stored instance predates the definition it points at. Adding an
 * optional port does not bump `schemaVersion`, so this being true means a real
 * migration is owed — a renamed port, a narrowed type — and the loader should
 * run one rather than rendering a node whose values no longer fit its ports.
 */
export function needsMigration(
  definition: NodeDefinition,
  data: NodeInstanceData
): boolean {
  return data.schemaVersion < definition.schemaVersion
}

/**
 * Values as the executor wants them: the port id, the resolved local value, and
 * nothing for wired ports, which the orchestrator fills from upstream results
 * before dispatch. Wired ports are omitted rather than set to null so a node
 * can tell "nothing was supplied" from "null was supplied".
 */
export function collectExecutionValues(
  resolved: ResolvedNode
): Record<PortId, PortValue> {
  const values: Record<PortId, PortValue> = {}
  for (const port of resolved.inputs) {
    if (port.binding === "wired") continue
    if (port.value !== undefined) values[port.id] = port.value
  }
  return values
}
