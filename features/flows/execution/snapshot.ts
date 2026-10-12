/**
 * Reducing a saved graph to the part that decides what a run does, and hashing
 * it.
 *
 * Two runs of the same workflow should share one snapshot row. Whether they do
 * comes down entirely to what goes into the hash, and the naive answer — hash
 * the stored graph — shares nothing: `position` changes every time somebody
 * nudges a node, and `data.run` and `data.outputs` change on every run by
 * definition, so each run would mint a fresh snapshot of a graph that never
 * semantically changed.
 *
 * So the canonical form keeps only what the executor reads. Dragging a node,
 * selecting it, resizing it or running the flow all leave the hash alone; the
 * things that alter the result — a value, a variant, a wire, a grown port — all
 * change it.
 *
 * The canonical graph is what gets *stored*, too, not just hashed. A snapshot is
 * a record of what executed, not a screenshot of the canvas: positions belong to
 * the workflow, which is still there to be read.
 */

import { createHash } from "node:crypto"

import { IDLE_RUN_STATUS, type NodeInstanceData } from "../nodes/registries"
import { parseGraph, type FlowEdge } from "./graph"

/** A node as the executor sees it: identity, type, and the values it holds. */
export type CanonicalNode = {
  id: string
  type: string
  schemaVersion: number
  variantId?: string
  values: Record<string, unknown>
  dynamicPorts: NodeInstanceData["dynamicPorts"]
  /** A renamed node is a different trace to read, so the label is semantic. */
  label?: string
}

export type CanonicalGraph = {
  nodes: CanonicalNode[]
  edges: FlowEdge[]
}

export type GraphSnapshot = {
  hash: string
  graph: CanonicalGraph
}

/**
 * Sorted by id, both lists.
 *
 * Node order in storage follows whatever order things were added and re-added
 * in, which is not information about the graph. Sorting is what makes two
 * identical graphs assembled in different orders hash the same.
 */
export function canonicalizeGraph(graph: {
  nodes: unknown[]
  edges: unknown[]
}): CanonicalGraph {
  const parsed = parseGraph(graph)

  const nodes = parsed.nodes
    .map((node): CanonicalNode => {
      const data = node.data
      return {
        id: node.id,
        type: node.type,
        schemaVersion: data.schemaVersion,
        // Explicitly omitted: `run` and `outputs`, which are the last run's
        // state and would make every run produce a new snapshot of the same
        // graph; and `ui`, which is collapsed groups and node width.
        ...(data.variantId === undefined ? {} : { variantId: data.variantId }),
        values: sortKeys(data.values ?? {}),
        dynamicPorts: [...(data.dynamicPorts ?? [])].sort((a, b) =>
          a.id < b.id ? -1 : a.id > b.id ? 1 : 0
        ),
        ...(data.label === undefined ? {} : { label: data.label }),
      }
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  const edges = [...parsed.edges].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  )

  return { nodes, edges }
}

/**
 * A stored snapshot back in the shape the planner reads.
 *
 * The canonical node is flat — it is a hashing format, and `data` is a React
 * Flow detail — but `parseGraph` reads a node's instance from `data`, as it
 * arrives from the canvas. Handing it a snapshot as stored made every node
 * "malformed", so the task refused every run. `run` is restored as idle: the
 * snapshot dropped it on purpose, and it has no bearing on what executes.
 */
export function toPlannableGraph(graph: CanonicalGraph): {
  nodes: { id: string; type: string; data: NodeInstanceData }[]
  edges: FlowEdge[]
} {
  return {
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      data: {
        type: node.type,
        schemaVersion: node.schemaVersion,
        ...(node.variantId === undefined ? {} : { variantId: node.variantId }),
        values: node.values as NodeInstanceData["values"],
        dynamicPorts: node.dynamicPorts,
        ...(node.label === undefined ? {} : { label: node.label }),
        run: { ...IDLE_RUN_STATUS },
      },
    })),
    edges: graph.edges,
  }
}

/**
 * SHA-256 over the canonical graph, as lowercase hex.
 *
 * `stableStringify` rather than `JSON.stringify` because object key order is
 * insertion order in JavaScript, and two graphs that differ only in the order
 * their values were typed must not hash differently.
 */
export function hashGraph(graph: CanonicalGraph): string {
  return createHash("sha256").update(stableStringify(graph)).digest("hex")
}

/** The canonical graph and its hash, which is what a run stores. */
export function snapshotGraph(graph: {
  nodes: unknown[]
  edges: unknown[]
}): GraphSnapshot {
  const canonical = canonicalizeGraph(graph)
  return { hash: hashGraph(canonical), graph: canonical }
}

function sortKeys(value: Record<string, unknown>): Record<string, unknown> {
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) sorted[key] = value[key]
  return sorted
}

/**
 * JSON with object keys emitted in sorted order at every depth.
 *
 * `undefined` is dropped the way `JSON.stringify` drops it, so a field that is
 * absent and a field explicitly set to `undefined` hash the same — which is what
 * we want, since they mean the same thing to every reader of the graph.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)

  return `{${entries.join(",")}}`
}
