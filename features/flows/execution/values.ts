/**
 * Filling a node's input ports from the run so far, and deciding how many runs
 * that node becomes.
 *
 * This is the seam the whole trace hangs off. Alongside the values it produces
 * a `sources` map saying, per port, exactly where the value came from — which
 * upstream node, which of its output ports, or that a person typed it. That is
 * the "which node did this input come from" half of the tracing story, and it
 * is recorded here because here is the only place that knows: once the payload
 * reaches a task, the edge it travelled along is gone.
 *
 * Pure, and deliberately ignorant of Trigger.dev. It is handed the outputs of
 * finished nodes and returns payloads; whether those payloads become batched
 * child runs or a loop is the orchestrator's business.
 */

import {
  collectExecutionValues,
  planFanOut,
  validatePortValue,
  type FanOutPlan,
  type PortId,
  type PortIssue,
  type PortValue,
  type ResolvedNode,
} from "../nodes/registries"
import type { FlowEdge } from "./graph"
import type { PlannedNode } from "./plan"

/**
 * Where one input port's value came from.
 *
 * `default` means the value is still the one the definition ships with, not
 * that nobody ever touched the field — `createNodeInstance` writes every
 * default into `values` at creation, so "typed it" and "left it alone" are
 * genuinely indistinguishable afterwards. Equality with the default is the
 * question a trace can answer, and the one worth answering: it separates a run
 * configured by a person from one that took whatever it was given.
 */
export type InputSource =
  | { kind: "manual" }
  | { kind: "default" }
  | { kind: "wired"; fromNodeId: string; fromPortId: PortId; edgeId: string }

export type ResolvedInputs = {
  values: Record<PortId, PortValue>
  sources: Record<PortId, InputSource>
  /**
   * Problems with the values that actually arrived. Distinct from the planner's
   * issues, which can only check what was known before the run: a wired port is
   * unverifiable until something has flowed through it.
   */
  issues: PortIssue[]
}

/** Outputs of every node that has finished, keyed by node id then port id. */
export type OutputsByNode = ReadonlyMap<string, Record<PortId, PortValue>>

/**
 * Whether a port still holds what its definition shipped with.
 *
 * Reference equality covers every scalar, which is almost every port. The
 * stringify fallback exists for the few that hold an object or a list; both
 * sides originate from the same definition and travel the same JSON round
 * trips, so key order is stable enough to compare this way.
 */
function isDefaultValue(
  value: PortValue | undefined,
  defaultValue: PortValue | undefined
): boolean {
  if (defaultValue === undefined) return false
  if (value === defaultValue) return true
  if (typeof value !== "object" || typeof defaultValue !== "object")
    return false
  return JSON.stringify(value) === JSON.stringify(defaultValue)
}

/**
 * Local values plus whatever upstream produced.
 *
 * Order matters: locals are laid down first and wired ports overwrite them, so
 * a value left behind on a port that was later wired can never win. That is the
 * same rule `resolveNode` renders as a disabled editor, enforced here where it
 * decides what a provider actually gets sent.
 */
export function resolveInputs(
  planned: PlannedNode,
  incoming: readonly FlowEdge[],
  outputs: OutputsByNode
): ResolvedInputs {
  const node = planned.resolved
  const values: Record<PortId, PortValue> = collectExecutionValues(node)
  const sources: Record<PortId, InputSource> = {}
  const issues: PortIssue[] = []

  // `collectExecutionValues` returns locals only, so anything it produced is
  // either the definition's default or something chosen over it.
  for (const port of node.inputs) {
    if (!(port.id in values)) continue
    sources[port.id] = isDefaultValue(values[port.id], port.defaultValue)
      ? { kind: "default" }
      : { kind: "manual" }
  }

  const byPortId = new Map(node.inputs.map((port) => [port.id, port]))

  for (const edge of incoming) {
    if (!edge.targetHandle) continue

    const port = byPortId.get(edge.targetHandle)
    // A port that vanished from the definition. The planner already refused the
    // run for this, so reaching it here means the plan was bypassed; dropping
    // the value is safer than inventing a port to put it on.
    if (!port) continue

    const upstream = outputs.get(edge.source)
    const value = edge.sourceHandle ? upstream?.[edge.sourceHandle] : undefined

    sources[port.id] = {
      kind: "wired",
      fromNodeId: edge.source,
      fromPortId: edge.sourceHandle ?? "",
      edgeId: edge.id,
    }

    if (value === undefined) {
      // The upstream node ran and produced nothing on this port. Leaving the
      // local value in place would silently substitute it for the result the
      // user is waiting on, so the port is cleared and judged on its own terms.
      delete values[port.id]
      continue
    }

    values[port.id] = value
  }

  // The trust boundary. `resolveNode` skips validation for wired ports because
  // nothing has flowed yet; this is the "yet". Unwired ports were checked by the
  // planner against values that have not changed since, so re-checking them here
  // would only duplicate an issue the caller has already seen.
  for (const port of node.inputs) {
    if (sources[port.id]?.kind !== "wired") continue
    issues.push(...validatePortValue(port, values[port.id]))
  }

  return { values, sources, issues }
}

/* -------------------------------------------------------------------------- */
/* Fan-out                                                                    */
/* -------------------------------------------------------------------------- */

/** One run a node becomes, with the values that run receives. */
export type DispatchItem = {
  values: Record<PortId, PortValue>
  /** Set only on a `map` fan-out, so a task can say "3 of 12" in its logs. */
  itemIndex?: number
  itemCount?: number
}

export type NodeDispatch = {
  plan: FanOutPlan
  items: DispatchItem[]
  /** Fan-out problems, e.g. two ports both trying to drive the split. */
  issues: PortIssue[]
}

/**
 * Expands resolved values into the runs they imply.
 *
 * A `map` over n items produces n items here and, at the far end,
 * `collectFanOut` puts the n results back into one array per output port. The
 * two functions are the matched pair that makes a fan-out invisible to
 * everything downstream of the node.
 */
export function planDispatch(
  node: ResolvedNode,
  values: Record<PortId, PortValue>
): NodeDispatch {
  const { plan, issues } = planFanOut(node.inputs, values)

  if (plan.kind === "single") {
    return { plan, items: [{ values }], issues }
  }

  const port = node.inputs.find((candidate) => candidate.id === plan.port)
  const source = values[plan.port]

  // `planFanOut` only reports `map` for an array on a port it found, so both of
  // these are unreachable together. Handled rather than asserted because the
  // alternative is a thrown error inside a paid run.
  if (!port || !Array.isArray(source)) {
    return { plan: { kind: "single" }, items: [{ values }], issues }
  }

  const items = source.map((item, index) => ({
    // The port keeps its declared shape. A `list` port fanned out still hands
    // its executor a list — of one — so node code reads `values.images[0]`
    // whether it was given one image or the third of ten, and never has to know
    // it is inside a fan-out.
    values: { ...values, [plan.port]: port.arity === "list" ? [item] : item },
    itemIndex: index,
    itemCount: source.length,
  }))

  return { plan, items, issues }
}

/**
 * The inverse: n runs' outputs back into one output map of arrays.
 *
 * Every output port of the node becomes an array of length n, in input order,
 * including ports a given run left empty — a hole is filled with `null` rather
 * than skipped, because dropping it would shift every later item and quietly
 * misalign the results against the inputs that produced them.
 */
export function collectFanOut(
  node: ResolvedNode,
  results: readonly (Record<PortId, PortValue> | undefined)[]
): Record<PortId, PortValue> {
  const collected: Record<PortId, PortValue> = {}
  for (const port of node.outputs) {
    collected[port.id] = results.map((result) => result?.[port.id] ?? null)
  }
  return collected
}

/* -------------------------------------------------------------------------- */
/* Provenance                                                                 */
/* -------------------------------------------------------------------------- */

/** Where one output port's value went. The other half of the trace. */
export type OutputDestination = {
  toNodeId: string
  toPortId: PortId
  edgeId: string
}

/**
 * Per output port, the ports downstream that consumed it.
 *
 * Derived from the plan's edges rather than recorded during execution: the
 * graph already knows, and asking it here keeps the executor from carrying a
 * second bookkeeping structure whose only job is to agree with the edge list.
 */
export function outputDestinations(
  nodeId: string,
  edges: readonly FlowEdge[]
): Record<PortId, OutputDestination[]> {
  const destinations: Record<PortId, OutputDestination[]> = {}
  for (const edge of edges) {
    if (edge.source !== nodeId || !edge.sourceHandle || !edge.targetHandle) {
      continue
    }
    const list = (destinations[edge.sourceHandle] ??= [])
    list.push({
      toNodeId: edge.target,
      toPortId: edge.targetHandle,
      edgeId: edge.id,
    })
  }
  return destinations
}
