/**
 * Turning a saved graph into a dispatch plan.
 *
 * Two jobs, in one pass because they need the same intermediate work: decide
 * whether the graph can run at all, and — if it can — say which nodes run and
 * in which order they may be dispatched together.
 *
 * The order is levels rather than a flat sequence. A flat topological order is
 * *a* valid schedule, but it serializes work that has no reason to be
 * serialized: two model calls hanging off the same Request node are independent
 * and should be one batch, not two waits. A level is exactly the set whose
 * dependencies are all satisfied, which is exactly what one
 * `batchTriggerAndWait` takes.
 *
 * Pure and registry-only. It runs in a Server Action before a run is paid for,
 * and again inside the task that was paid for — the client's verdict is a
 * courtesy, the task's is the one that counts.
 */

import {
  OPEN_SLOT_PORT_ID,
  matchPortTypes,
  nodeRegistry,
  resolveNode,
  topologicalOrder,
  type ExecutionContract,
  type NodeInstanceData,
  type NodeTypeId,
  type PortId,
  type ResolvedNode,
} from "../nodes/registries"
import {
  indexIncoming,
  parseGraph,
  type FlowEdge,
  type FlowNode,
} from "./graph"
import { MAX_GRAPH_EDGES, MAX_GRAPH_NODES } from "./limits"

export type PlanIssueCode =
  | "malformed"
  | "empty"
  | "unknown-type"
  | "no-terminal"
  | "too-many"
  | "too-large"
  | "cycle"
  | "unknown-port"
  | "not-connectable"
  | "behavior"
  | "port-type"
  | "port-arity"
  | "open-slot"
  | "node-inputs"
  | "unreachable"
  | "unknown-target"
  | "no-reusable-output"

export type PlanIssue = {
  code: PlanIssueCode
  /** `error` blocks the run; `warning` is reported and does not. */
  severity: "error" | "warning"
  message: string
  nodeId?: string
  edgeId?: string
  portId?: PortId
}

export type PlannedNode = {
  id: string
  type: NodeTypeId
  variantId?: string
  /**
   * 0-based longest-path depth. Longest, not shortest: a node must wait for
   * *every* dependency, so a node fed by both a level-0 and a level-3 node
   * belongs at level 4. Grouping by shortest path would dispatch it before its
   * deep input existed.
   */
  level: number
  execution: ExecutionContract
  /** Resolved once here and carried, so no consumer resolves it again. */
  resolved: ResolvedNode
  /**
   * The stored instance. Carried because `ResolvedNode` folds a typed value and
   * a definition default into one `value` field, and a trace needs to tell them
   * apart — `values` is the only record of which ports a person actually set.
   */
  data: NodeInstanceData
}

export type ExecutionPlan = {
  nodes: PlannedNode[]
  /** Node ids grouped by level. Every id in one entry may be dispatched together. */
  levels: string[][]
  /** Edges between planned nodes only. */
  edges: FlowEdge[]
  issues: PlanIssue[]
  /** False when any issue has severity `error`. */
  runnable: boolean
}

/**
 * Builds the plan.
 *
 * Never throws: every failure is an issue with a message meant for the person
 * who drew the graph, because every caller has a place to show one and none of
 * them can do anything useful with a stack trace.
 */
export type PlanOptions = {
  /** Plan only this node and its ancestors instead of everything feeding the Response node. */
  target?: string
}

export function planExecution(
  graph: {
    nodes: unknown[]
    edges: unknown[]
  },
  options: PlanOptions = {}
): ExecutionPlan {
  const issues: PlanIssue[] = []
  const fail = (issue: Omit<PlanIssue, "severity">) =>
    issues.push({ ...issue, severity: "error" })
  const warn = (issue: Omit<PlanIssue, "severity">) =>
    issues.push({ ...issue, severity: "warning" })

  // Checked on the raw arrays, before any parsing: the size of a graph is the
  // one thing a hostile client controls outright, and parsing is the first
  // thing that would pay for it.
  const nodeCount = graph.nodes?.length ?? 0
  const edgeCount = graph.edges?.length ?? 0
  if (nodeCount > MAX_GRAPH_NODES || edgeCount > MAX_GRAPH_EDGES) {
    fail({
      code: "too-large",
      message: `A workflow can have at most ${MAX_GRAPH_NODES} nodes and ${MAX_GRAPH_EDGES} connections (found ${nodeCount} and ${edgeCount}).`,
    })
    return { nodes: [], levels: [], edges: [], issues, runnable: false }
  }

  const parsed = parseGraph(graph)

  // A dropped entry means what is on disk is not what we would run. That is
  // close to unreachable through the editor, so treating it as fatal costs
  // nobody anything and keeps a corrupt graph from silently running as a
  // different, smaller graph than the one the user is looking at.
  for (const entry of parsed.dropped) {
    fail({
      code: "malformed",
      message: `Could not read ${entry.kind}${entry.id ? ` "${entry.id}"` : ""}: ${entry.reason}`,
      ...(entry.kind === "node" ? { nodeId: entry.id } : { edgeId: entry.id }),
    })
  }

  if (parsed.nodes.length === 0) {
    fail({ code: "empty", message: "This workflow has no nodes yet." })
    return { nodes: [], levels: [], edges: [], issues, runnable: false }
  }

  /* --- resolve every node against the catalogue -------------------------- */

  const incoming = indexIncoming(parsed.edges)
  const resolved = new Map<string, ResolvedNode>()

  for (const node of parsed.nodes) {
    const definition = nodeRegistry.get(node.type)
    if (!definition) {
      // A node type removed between deploys, or a graph imported from another
      // instance. Fatal rather than skipped: the user's graph says this step
      // matters, and running the flow without it would quietly produce a
      // different answer.
      fail({
        code: "unknown-type",
        nodeId: node.id,
        message: `"${node.type}" is not a node this workspace knows about.`,
      })
      continue
    }

    const wiredInputs = new Set<PortId>()
    for (const edge of incoming.get(node.id) ?? []) {
      if (edge.targetHandle) wiredInputs.add(edge.targetHandle)
    }

    resolved.set(node.id, resolveNode(definition, node.data, { wiredInputs }))
  }

  /* --- whole-graph shape ------------------------------------------------- */

  checkPerFlowLimits(parsed.nodes, resolved, fail)

  const terminals = parsed.nodes.filter((node) => {
    const handles = resolved.get(node.id)?.handles
    return handles?.acceptsInputs === true && handles.emitsOutputs === false
  })

  const target = options.target
    ? parsed.nodes.find((node) => node.id === options.target)
    : undefined

  if (options.target && !target) {
    fail({
      code: "unknown-target",
      nodeId: options.target,
      message: "The node to run is no longer on the canvas.",
    })
    return { nodes: [], levels: [], edges: [], issues, runnable: false }
  }

  if (!target && terminals.length === 0) {
    fail({
      code: "no-terminal",
      message:
        "This workflow has no Response node, so nothing would be returned. " +
        "Add one and wire your result into it.",
    })
  }

  /* --- prune to what contributes ----------------------------------------- */

  // Backward closure from the terminals, which is ComfyUI's rule and the right
  // one for cost: you pay for the nodes that feed the answer, and a node
  // abandoned mid-edit on the canvas costs nothing.
  //
  // The rule assumes a node's only reason to exist is its output. That holds
  // for everything in the catalogue today. The day a node's *side effect* is
  // the point — sending an email, writing to a store — it needs to be a root of
  // this walk regardless of what it feeds, the way ComfyUI marks OUTPUT_NODE.
  // That belongs on the execution contract, not here.
  const contributing = ancestorsOf(
    target ? [target.id] : terminals.map((node) => node.id),
    parsed.edges,
    resolved
  )

  for (const node of target ? [] : parsed.nodes) {
    if (contributing.has(node.id)) continue
    const label = resolved.get(node.id)?.label
    if (!label) continue
    warn({
      code: "unreachable",
      nodeId: node.id,
      message: `${label} is not connected to the Response node, so it will not run.`,
    })
  }

  const planNodes = parsed.nodes.filter((node) => contributing.has(node.id))
  const planEdges = parsed.edges.filter(
    (edge) => contributing.has(edge.source) && contributing.has(edge.target)
  )

  /* --- edges and inputs, on the pruned subgraph only ---------------------- */

  checkEdges(planEdges, resolved, fail)

  for (const node of planNodes) {
    const target = resolved.get(node.id)
    if (!target) continue
    for (const issue of target.issues) {
      fail({
        code: "node-inputs",
        nodeId: node.id,
        portId: issue.portId,
        message: `${target.label}: ${issue.message}`,
      })
    }
  }

  /* --- order ------------------------------------------------------------- */

  const ordering = topologicalOrder(
    planNodes.map((node) => node.id),
    planEdges
  )

  if ("cycle" in ordering) {
    fail({
      code: "cycle",
      message: `These nodes form a loop and cannot be ordered: ${ordering.cycle
        .map((id) => resolved.get(id)?.label ?? id)
        .join(", ")}.`,
    })
    return { nodes: [], levels: [], edges: planEdges, issues, runnable: false }
  }

  const depth = levelsFor(ordering.order, planEdges)

  const nodes: PlannedNode[] = planNodes.map((node) => {
    const target = resolved.get(node.id)!
    return {
      id: node.id,
      type: node.type,
      variantId: target.variant?.id,
      level: depth.get(node.id) ?? 0,
      execution: target.execution,
      resolved: target,
      data: node.data,
    }
  })

  // Walking `ordering.order` rather than `nodes` keeps each level's contents in
  // topological order, which makes a run log read in the order a person drew
  // the graph instead of in whatever order the node list happened to be saved.
  const levels: string[][] = []
  for (const id of ordering.order) {
    const level = depth.get(id) ?? 0
    const bucket = levels[level]
    if (bucket) bucket.push(id)
    else levels[level] = [id]
  }

  return {
    nodes,
    levels,
    edges: planEdges,
    issues,
    runnable: !issues.some((issue) => issue.severity === "error"),
  }
}

/* -------------------------------------------------------------------------- */
/* Checks                                                                     */
/* -------------------------------------------------------------------------- */

function checkPerFlowLimits(
  nodes: readonly FlowNode[],
  resolved: ReadonlyMap<string, ResolvedNode>,
  fail: (issue: Omit<PlanIssue, "severity">) => void
): void {
  const counts = new Map<NodeTypeId, number>()
  for (const node of nodes) {
    if (!resolved.has(node.id)) continue
    counts.set(node.type, (counts.get(node.type) ?? 0) + 1)
  }

  for (const [type, count] of counts) {
    const definition = nodeRegistry.get(type)
    const limit = definition?.limits?.maxPerFlow
    if (!definition || limit === undefined || count <= limit) continue
    fail({
      code: "too-many",
      message: `A workflow can only have ${limit} ${definition.label} node${
        limit === 1 ? "" : "s"
      } (found ${count}).`,
    })
  }
}

function checkEdges(
  edges: readonly FlowEdge[],
  resolved: ReadonlyMap<string, ResolvedNode>,
  fail: (issue: Omit<PlanIssue, "severity">) => void
): void {
  // Edges per (target, input port), so a second edge onto a single-value input
  // is caught. The canvas replaces rather than adds, but a graph can also
  // arrive by import or from a client that skipped the check.
  const perTargetPort = new Map<string, FlowEdge[]>()

  for (const edge of edges) {
    const source = resolved.get(edge.source)
    const target = resolved.get(edge.target)
    if (!source || !target) continue

    if (!edge.sourceHandle || !edge.targetHandle) {
      fail({
        code: "unknown-port",
        edgeId: edge.id,
        message: `A connection between ${source.label} and ${target.label} is not attached to a port.`,
      })
      continue
    }

    // The open slot is a drop target, never a wire's home. Reaching execution
    // means the canvas failed to materialise it into a real port, and the value
    // that arrives has nowhere named to go.
    if (edge.targetHandle === OPEN_SLOT_PORT_ID) {
      fail({
        code: "open-slot",
        edgeId: edge.id,
        nodeId: edge.target,
        message: `A connection into ${target.label} was never given a field. Reconnect it.`,
      })
      continue
    }

    if (!source.handles.emitsOutputs) {
      fail({
        code: "behavior",
        edgeId: edge.id,
        message: `${source.label} does not produce an output.`,
      })
      continue
    }
    if (!target.handles.acceptsInputs) {
      fail({
        code: "behavior",
        edgeId: edge.id,
        message: `${target.label} does not take an input.`,
      })
      continue
    }

    const sourcePort = source.outputs.find((p) => p.id === edge.sourceHandle)
    const targetPort = target.inputs.find((p) => p.id === edge.targetHandle)

    if (!sourcePort || !targetPort) {
      const missingOn = sourcePort ? target.label : source.label
      fail({
        code: "unknown-port",
        edgeId: edge.id,
        message: `A connection points at a port that no longer exists on ${missingOn}.`,
      })
      continue
    }
    if (!sourcePort.connectable || !targetPort.connectable) {
      fail({
        code: "not-connectable",
        edgeId: edge.id,
        message: `${sourcePort.label} cannot be wired to ${targetPort.label}.`,
      })
      continue
    }

    if (!matchPortTypes(sourcePort, targetPort)) {
      fail({
        code: "port-type",
        edgeId: edge.id,
        message:
          `${source.label} / ${sourcePort.label} produces ` +
          `${sourcePort.types.join(" or ")}, but ${target.label} / ` +
          `${targetPort.label} takes ${targetPort.types.join(" or ")}.`,
      })
      continue
    }

    const key = `${edge.target} ${edge.targetHandle}`
    const list = perTargetPort.get(key)
    if (list) list.push(edge)
    else perTargetPort.set(key, [edge])
  }

  for (const [key, list] of perTargetPort) {
    if (list.length < 2) continue
    const [nodeId, portId] = key.split(" ")
    const target = resolved.get(nodeId)
    const port = target?.inputs.find((p) => p.id === portId)
    if (!target || !port || port.arity !== "single") continue
    fail({
      code: "port-arity",
      nodeId,
      portId,
      message: `${target.label} / ${port.label} takes one value, but ${list.length} connections land on it.`,
    })
  }
}

/* -------------------------------------------------------------------------- */
/* Graph walks                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Every node that can reach one of `sinks`, plus the sinks themselves.
 *
 * Iterative, and guarded by `seen` before the push rather than after the pop:
 * a graph containing a cycle still has to terminate here, because the cycle is
 * reported by the topological sort further down and this walk runs first.
 */
function ancestorsOf(
  sinks: readonly string[],
  edges: readonly FlowEdge[],
  resolved: ReadonlyMap<string, ResolvedNode>
): Set<string> {
  const sources = new Map<string, string[]>()
  for (const edge of edges) {
    const list = sources.get(edge.target)
    if (list) list.push(edge.source)
    else sources.set(edge.target, [edge.source])
  }

  const seen = new Set<string>()
  const stack: string[] = []

  for (const sink of sinks) {
    if (seen.has(sink)) continue
    seen.add(sink)
    stack.push(sink)
  }

  while (stack.length > 0) {
    const current = stack.pop()!
    for (const next of sources.get(current) ?? []) {
      // A node that failed to resolve is not walked through: it cannot run, so
      // treating it as a conduit would pull its ancestors into a plan that can
      // never execute.
      if (seen.has(next) || !resolved.has(next)) continue
      seen.add(next)
      stack.push(next)
    }
  }

  return seen
}

/**
 * Longest-path depth per node.
 *
 * One pass in topological order is enough: when a node is reached, every node
 * that feeds it has already been assigned, so its own level is one past the
 * deepest of them. That is what makes this O(V+E) rather than a search per node.
 */
function levelsFor(
  order: readonly string[],
  edges: readonly FlowEdge[]
): Map<string, number> {
  const dependencies = new Map<string, string[]>()
  for (const edge of edges) {
    const list = dependencies.get(edge.target)
    if (list) list.push(edge.source)
    else dependencies.set(edge.target, [edge.source])
  }

  const depth = new Map<string, number>()
  for (const id of order) {
    let level = 0
    for (const dependency of dependencies.get(id) ?? []) {
      level = Math.max(level, (depth.get(dependency) ?? 0) + 1)
    }
    depth.set(id, level)
  }
  return depth
}
