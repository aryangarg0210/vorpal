/**
 * The stored graph, parsed into something the executor is willing to trust.
 *
 * `WorkflowGraph` is `{ nodes: unknown[]; edges: unknown[] }` — a jsonb column
 * and a Liveblocks document, both of which are written by a browser. Everything
 * downstream of this module treats a `FlowNode` as well-formed, so this is the
 * one place that earns that right.
 *
 * Parsing is deliberately lenient about *which* nodes survive and strict about
 * what a survivor looks like. A single malformed node should cost the user that
 * node and a legible message, not the whole run — a graph half-written by an
 * older client is a normal thing to meet, and refusing to open it is worse than
 * reporting it.
 */

import type { NodeInstanceData, NodeTypeId } from "../nodes/registries"

/** A node the executor is prepared to reason about. */
export type FlowNode = {
  id: string
  type: NodeTypeId
  data: NodeInstanceData
}

/**
 * Structurally identical to React Flow's `Edge` in the fields we read, and
 * assignable from it. Handles are normalized to `string | null` because React
 * Flow writes `undefined`, Liveblocks round-trips it as absent, and Postgres
 * gives it back as `null` — three spellings of one fact, collapsed here so no
 * later comparison has to know which storage a graph came through.
 */
export type FlowEdge = {
  id: string
  source: string
  sourceHandle: string | null
  target: string
  targetHandle: string | null
}

export type ParsedGraph = {
  nodes: FlowNode[]
  edges: FlowEdge[]
  /** Entries dropped during parsing, each with the reason. */
  dropped: DroppedEntry[]
}

export type DroppedEntry = {
  kind: "node" | "edge"
  /** The id if one could be read; absent when the id itself was the problem. */
  id?: string
  reason: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Non-empty strings only: an empty id is indistinguishable from a missing one. */
function readId(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null
}

function readHandle(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null
}

/**
 * Parses a stored graph.
 *
 * Never throws. The caller is either a Server Action about to trigger a run or
 * a task that has already been paid for; both want a list of problems they can
 * show, and neither is helped by an exception carrying one.
 */
export function parseGraph(graph: {
  nodes: unknown[]
  edges: unknown[]
}): ParsedGraph {
  const dropped: DroppedEntry[] = []
  const nodes: FlowNode[] = []
  const seenNodes = new Set<string>()

  for (const raw of graph.nodes ?? []) {
    if (!isRecord(raw)) {
      dropped.push({ kind: "node", reason: "Node is not an object." })
      continue
    }

    const id = readId(raw.id)
    if (!id) {
      dropped.push({ kind: "node", reason: "Node has no id." })
      continue
    }
    if (seenNodes.has(id)) {
      // Two nodes under one id makes every edge touching it ambiguous. Keeping
      // the first is arbitrary but stable, which is what matters for a replay.
      dropped.push({ kind: "node", id, reason: "Duplicate node id." })
      continue
    }

    const data = raw.data
    if (!isRecord(data)) {
      dropped.push({ kind: "node", id, reason: "Node has no data." })
      continue
    }

    // The node's type is read from `data`, not from React Flow's `type` field.
    // They agree today, but `data.type` is the one the registry is keyed by and
    // the one `resolveNode` reads; the React Flow field exists to pick a
    // renderer and is meaningless to a worker.
    const type = readId(data.type)
    if (!type) {
      dropped.push({ kind: "node", id, reason: "Node declares no type." })
      continue
    }

    seenNodes.add(id)
    nodes.push({ id, type, data: data as unknown as NodeInstanceData })
  }

  const edges: FlowEdge[] = []
  const seenEdges = new Set<string>()

  for (const raw of graph.edges ?? []) {
    if (!isRecord(raw)) {
      dropped.push({ kind: "edge", reason: "Edge is not an object." })
      continue
    }

    const id = readId(raw.id)
    const source = readId(raw.source)
    const target = readId(raw.target)

    if (!id) {
      dropped.push({ kind: "edge", reason: "Edge has no id." })
      continue
    }
    if (seenEdges.has(id)) {
      dropped.push({ kind: "edge", id, reason: "Duplicate edge id." })
      continue
    }
    if (!source || !target) {
      dropped.push({
        kind: "edge",
        id,
        reason: "Edge has no source or target.",
      })
      continue
    }

    // An edge pointing at a node that did not survive parsing — or never
    // existed — would otherwise leave a phantom dependency that no node can
    // ever satisfy, and the level planner would report a false cycle.
    if (!seenNodes.has(source) || !seenNodes.has(target)) {
      dropped.push({
        kind: "edge",
        id,
        reason: "Edge references a missing node.",
      })
      continue
    }

    seenEdges.add(id)
    edges.push({
      id,
      source,
      sourceHandle: readHandle(raw.sourceHandle),
      target,
      targetHandle: readHandle(raw.targetHandle),
    })
  }

  return { nodes, edges, dropped }
}

/** Node lookup by id. Built once per plan rather than scanned per edge. */
export function indexNodes(nodes: readonly FlowNode[]): Map<string, FlowNode> {
  return new Map(nodes.map((node) => [node.id, node]))
}

/**
 * Incoming edges per node, which is what both validation and value resolution
 * walk: "what feeds this port" is the question asked once per input port per
 * node, and answering it by filtering the edge list each time is quadratic on
 * the one path that runs inside a paid task.
 */
export function indexIncoming(
  edges: readonly FlowEdge[]
): Map<string, FlowEdge[]> {
  const incoming = new Map<string, FlowEdge[]>()
  for (const edge of edges) {
    const list = incoming.get(edge.target)
    if (list) list.push(edge)
    else incoming.set(edge.target, [edge])
  }
  return incoming
}

export function indexOutgoing(
  edges: readonly FlowEdge[]
): Map<string, FlowEdge[]> {
  const outgoing = new Map<string, FlowEdge[]>()
  for (const edge of edges) {
    const list = outgoing.get(edge.source)
    if (list) list.push(edge)
    else outgoing.set(edge.source, [edge])
  }
  return outgoing
}
