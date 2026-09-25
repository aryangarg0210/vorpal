/**
 * Whether one port may be wired to another.
 *
 * This is the rule the canvas runs on every pointer move during a connection
 * drag, *and* the rule a Server Action runs again before it saves a graph — a
 * client that skipped the first check must not be able to persist an edge the
 * executor cannot honour. One implementation, both call sites.
 *
 * The graph is described structurally rather than imported from
 * `@xyflow/react`, so this module keeps working from a worker that has never
 * heard of React Flow. `EdgeLike` is deliberately assignable from `Edge`.
 */

import { OPEN_SLOT_PORT_ID } from "./dynamic-ports"
import type {
  ResolvedInputPort,
  ResolvedNode,
  ResolvedOutputPort,
} from "./instance"
import {
  isAssignable,
  resolveAssignableType,
  type PortTypeId,
} from "./port-types"
import type { PortId } from "./ports"

export type EdgeLike = {
  id: string
  source: string
  sourceHandle?: string | null
  target: string
  targetHandle?: string | null
}

export type ConnectionAttempt = {
  source: string
  sourceHandle?: string | null
  target: string
  targetHandle?: string | null
}

export type ConnectionRejectionCode =
  | "self"
  | "missing-handle"
  | "unknown-port"
  | "not-connectable"
  | "behavior"
  | "type"
  | "duplicate"
  | "cycle"

export type ConnectionVerdict =
  | {
      ok: true
      /** The concrete type flowing across the edge; paint it this colour. */
      type: PortTypeId
      /**
       * An existing edge this connection displaces. A single-arity input takes
       * one edge, and dropping a second onto it should replace rather than
       * refuse — refusing makes the user hunt for the old edge to delete first.
       */
      replaces?: string
      /**
       * The target was an auto-grow open slot. The caller must materialise it
       * into a real port before adding the edge, because the slot's id is
       * shared and the next connection would land on the same handle.
       */
      materializesSlot: boolean
    }
  | { ok: false; code: ConnectionRejectionCode; message: string }

/** Handle ids are port ids. Kept behind a function so that can change once. */
export function handleIdFor(port: { id: PortId }): string {
  return port.id
}

export function isOpenSlot(handleId: string | null | undefined): boolean {
  return handleId === OPEN_SLOT_PORT_ID
}

/**
 * The full check. `source` and `target` are the already-resolved nodes, because
 * the caller has them: the canvas resolves every node it renders, and the
 * server resolves the graph it is about to validate. Resolving them again here
 * would double the work on the hottest path in the editor.
 */
export function validateConnection(args: {
  attempt: ConnectionAttempt
  source: ResolvedNode
  target: ResolvedNode
  edges: readonly EdgeLike[]
}): ConnectionVerdict {
  const { attempt, source, target, edges } = args

  if (attempt.source === attempt.target) {
    return { ok: false, code: "self", message: "A node cannot feed itself." }
  }
  if (!attempt.sourceHandle || !attempt.targetHandle) {
    return {
      ok: false,
      code: "missing-handle",
      message: "Drag from a port, not from the node body.",
    }
  }

  if (!source.handles.emitsOutputs) {
    return {
      ok: false,
      code: "behavior",
      message: `${source.label} does not produce an output.`,
    }
  }
  if (!target.handles.acceptsInputs) {
    return {
      ok: false,
      code: "behavior",
      message: `${target.label} does not take an input.`,
    }
  }

  const sourcePort = source.outputs.find(
    (port) => port.id === attempt.sourceHandle
  )
  const targetPort = target.inputs.find(
    (port) => port.id === attempt.targetHandle
  )

  if (!sourcePort || !targetPort) {
    return {
      ok: false,
      code: "unknown-port",
      message: "That port no longer exists on this node.",
    }
  }
  if (!sourcePort.connectable || !targetPort.connectable) {
    return {
      ok: false,
      code: "not-connectable",
      message: "That field is set on the node, not wired to one.",
    }
  }

  const matched = matchPortTypes(sourcePort, targetPort)
  if (!matched) {
    return {
      ok: false,
      code: "type",
      message: `${sourcePort.label} produces ${sourcePort.types.join(" or ")}, but ${targetPort.label} takes ${targetPort.types.join(" or ")}.`,
    }
  }

  const duplicate = edges.find(
    (edge) =>
      edge.source === attempt.source &&
      edge.sourceHandle === attempt.sourceHandle &&
      edge.target === attempt.target &&
      edge.targetHandle === attempt.targetHandle
  )
  if (duplicate) {
    return {
      ok: false,
      code: "duplicate",
      message: "These ports are already wired.",
    }
  }

  if (wouldCreateCycle(edges, attempt.source, attempt.target)) {
    return {
      ok: false,
      code: "cycle",
      message: "That would make the flow loop back on itself.",
    }
  }

  // An open slot never counts as occupied: it exists precisely to be connected
  // to, and the caller turns it into a real port on the way through.
  const openSlot = isOpenSlot(attempt.targetHandle)
  const existing = openSlot
    ? undefined
    : edges.find(
        (edge) =>
          edge.target === attempt.target &&
          edge.targetHandle === attempt.targetHandle
      )

  return {
    ok: true,
    type: matched,
    replaces: targetPort.arity === "single" ? existing?.id : undefined,
    materializesSlot: openSlot,
  }
}

/**
 * The concrete type an edge carries, or null when the ports are incompatible.
 *
 * A multi-typed source is only accepted when *every* type it might produce fits
 * the target — the value is not known until the node runs, so "one of its types
 * would work" is not good enough to promise the downstream node anything.
 *
 * Exported because the executor asks the same question of edges already saved,
 * where `validateConnection` cannot be reused: that function also checks for a
 * duplicate against the edge list, and an existing edge always finds itself.
 */
export function matchPortTypes(
  sourcePort: ResolvedOutputPort,
  targetPort: ResolvedInputPort
): PortTypeId | null {
  if (sourcePort.types.length === 1) {
    return resolveAssignableType(sourcePort.types[0], targetPort.types)
      ? sourcePort.types[0]
      : null
  }

  const allFit = sourcePort.types.every((type) =>
    targetPort.types.some((accepted) => isAssignable(type, accepted))
  )
  return allFit ? sourcePort.types[0] : null
}

/**
 * Would adding `source → target` close a loop?
 *
 * Walks forward from `target`, which is the cheap direction: a flow is wide and
 * shallow, so the reachable set downstream of a node is small, and the walk
 * stops the moment it meets `source`. Iterative rather than recursive because a
 * deep graph should not risk the stack on a pointer-move handler.
 */
export function wouldCreateCycle(
  edges: readonly EdgeLike[],
  source: string,
  target: string
): boolean {
  if (source === target) return true

  const outgoing = new Map<string, string[]>()
  for (const edge of edges) {
    const list = outgoing.get(edge.source)
    if (list) list.push(edge.target)
    else outgoing.set(edge.source, [edge.target])
  }

  const seen = new Set<string>([target])
  const stack = [target]

  while (stack.length > 0) {
    const current = stack.pop()!
    for (const next of outgoing.get(current) ?? []) {
      if (next === source) return true
      if (seen.has(next)) continue
      seen.add(next)
      stack.push(next)
    }
  }

  return false
}

/**
 * Input ports of a node that currently have an edge landing on them — the set
 * `resolveNode` wants. Built once per node per render rather than scanning the
 * edge list inside the resolver.
 */
export function wiredInputsOf(
  nodeId: string,
  edges: readonly EdgeLike[]
): ReadonlySet<PortId> {
  const wired = new Set<PortId>()
  for (const edge of edges) {
    if (edge.target !== nodeId) continue
    if (edge.targetHandle) wired.add(edge.targetHandle)
  }
  return wired
}

/**
 * Every node id in dependency order, or the cycle that prevents one.
 *
 * The orchestrator needs this before it dispatches anything: nodes at the same
 * depth have no dependency on each other and are exactly the set that can be
 * triggered in parallel. Kahn's algorithm, so a cycle surfaces as leftover
 * nodes rather than as a hang.
 */
export function topologicalOrder(
  nodeIds: readonly string[],
  edges: readonly EdgeLike[]
): { order: string[] } | { cycle: string[] } {
  const indegree = new Map<string, number>(nodeIds.map((id) => [id, 0]))
  const outgoing = new Map<string, string[]>()

  for (const edge of edges) {
    if (!indegree.has(edge.source) || !indegree.has(edge.target)) continue
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1)
    const list = outgoing.get(edge.source)
    if (list) list.push(edge.target)
    else outgoing.set(edge.source, [edge.target])
  }

  const ready = nodeIds.filter((id) => indegree.get(id) === 0)
  const order: string[] = []

  while (ready.length > 0) {
    const current = ready.shift()!
    order.push(current)
    for (const next of outgoing.get(current) ?? []) {
      const remaining = (indegree.get(next) ?? 0) - 1
      indegree.set(next, remaining)
      if (remaining === 0) ready.push(next)
    }
  }

  if (order.length !== nodeIds.length) {
    return { cycle: nodeIds.filter((id) => (indegree.get(id) ?? 0) > 0) }
  }
  return { order }
}
