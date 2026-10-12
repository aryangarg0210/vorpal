"use client"

import { useCallback } from "react"
import {
  useReactFlow,
  useUpdateNodeInternals,
  type Connection,
  type Edge,
  type IsValidConnection,
  type Node,
  type OnConnect,
  type OnConnectEnd,
  type OnDelete,
} from "@xyflow/react"

import {
  createDynamicPort,
  normalizePortLabel,
  OPEN_SLOT_PORT_ID,
  validateConnection,
  type AutoGrowPolicy,
  type ConnectionAttempt,
  type ConnectionVerdict,
  type DynamicPortInstance,
  type NodeInstanceData,
  type PortId,
  type PortTypeId,
  type ResolvedNode,
} from "@/features/flows/nodes/registries"
import { toast } from "@/components/ui/toast"

import { resolveInstance } from "./resolve-instance"

/**
 * The canvas half of `registries/connection.ts`, and the lifecycle of the ports
 * a connection creates.
 *
 * That module has described the rule all along — types, arity, behavior,
 * duplicates, cycles — and until recently had no callers: the multiplayer
 * canvas was built before the registry existed and was never retrofitted, so
 * React Flow fell back to its default, which is that any handle may reach any
 * other. The coloured dots were decoration over a rule nobody enforced.
 *
 * Three seams, because an auto-grow port's whole life is bounded by its wire:
 *
 *   `isValidConnection` runs on every pointer move during a drag. Returning
 *     false is what greys the target handle and stops the drop, so refusal is
 *     something you see before you commit to it rather than after.
 *   `onConnect` runs once on a successful drop. It honours the verdict's side
 *     effects — displacing the edge a single-arity input already had, and
 *     turning the Response node's open socket into a real named field.
 *   `onDelete` removes that field again when its wire goes, because a result
 *     field is a projection of what is wired in and nothing else.
 *
 * This is only the client half. `connection.ts` also asks for the same check in
 * the Server Action that saves a graph, on the grounds that a client which
 * skipped this one must not be able to persist an edge the executor cannot
 * honour. That call site still does not exist.
 */

/** Both `Connection` and `Edge` carry the four fields the rule needs. */
function toAttempt(connection: Connection | Edge): ConnectionAttempt {
  return {
    source: connection.source,
    target: connection.target,
    sourceHandle: connection.sourceHandle,
    targetHandle: connection.targetHandle,
  }
}

/**
 * The policy behind the open socket on a node.
 *
 * One per node by construction: the socket's handle id is the shared
 * `OPEN_SLOT_PORT_ID`, so a second auto-grow policy on the same side would make
 * a drop ambiguous. Taking the first is the honest reading of that constraint.
 */
function autoGrowPolicyOf(node: ResolvedNode): AutoGrowPolicy | undefined {
  return node.definition.dynamicPorts.find(
    (policy): policy is AutoGrowPolicy =>
      policy.mode === "auto-grow" && policy.direction === "input"
  )
}

/** Appends `_2`, `_3`… until the name is free. */
function uniqueLabel(base: string, taken: readonly string[]): string {
  const used = new Set(taken)
  if (!used.has(base)) return base

  let suffix = 2
  while (used.has(`${base}_${suffix}`)) suffix += 1
  return `${base}_${suffix}`
}

type GraphHandlers = {
  onConnect: OnConnect
  onDelete: OnDelete
}

type ConnectionRules = GraphHandlers & {
  isValidConnection: IsValidConnection
  onConnectEnd: OnConnectEnd
}

export function useConnectionRules(room: GraphHandlers): ConnectionRules {
  const { onConnect, onDelete } = room
  const { getNode, getEdges, updateNodeData, deleteElements } = useReactFlow()
  const updateNodeInternals = useUpdateNodeInternals()

  const resolve = useCallback(
    (nodeId: string): ResolvedNode | null =>
      resolveInstance(getNode(nodeId)?.data),
    [getNode]
  )

  const verdictFor = useCallback(
    (connection: Connection | Edge): ConnectionVerdict => {
      const attempt = toAttempt(connection)

      const source = resolve(attempt.source)
      const target = resolve(attempt.target)
      if (!source || !target) {
        return {
          ok: false,
          code: "unknown-port",
          message: "That node is no longer on the canvas.",
        }
      }

      return validateConnection({
        attempt,
        source,
        target,
        edges: getEdges(),
      })
    },
    [getEdges, resolve]
  )

  const isValidConnection = useCallback<IsValidConnection>(
    (connection) => verdictFor(connection).ok,
    [verdictFor]
  )

  /**
   * Turns the open socket into a real port and returns its id.
   *
   * The socket cannot itself carry the edge: its handle id is shared, so the
   * next connection would land on the very same handle and the two would be
   * indistinguishable after a reload. The port has to exist first, and the edge
   * has to point at *it*.
   */
  const materializeSlot = useCallback(
    (
      target: ResolvedNode,
      targetNodeId: string,
      carriedType: PortTypeId,
      sourceLabel: string
    ): PortId | null => {
      const policy = autoGrowPolicyOf(target)
      if (!policy) return null

      const data = getNode(targetNodeId)?.data as NodeInstanceData | undefined
      if (!data) return null

      const existing: DynamicPortInstance[] = [...(data.dynamicPorts ?? [])]

      // Generated ids share the node's handle namespace with every declared and
      // already-created port, so those are reserved before one is allocated.
      // The socket is excluded: it is synthesised, never persisted.
      const taken = new Set<PortId>(
        [...target.inputs, ...target.outputs]
          .map((port) => port.id)
          .filter((id) => id !== OPEN_SLOT_PORT_ID)
      )

      const port = createDynamicPort(
        policy,
        {
          type: carriedType,
          // `naming: "source"` is what turns a Gemini node into a
          // `gemini_3_5_flash` field. The other modes leave the type to name it.
          label:
            policy.naming === "source"
              ? normalizePortLabel(sourceLabel)
              : undefined,
          taken,
        },
        existing
      )

      // Two Gemini nodes wired into one Response would both want
      // `gemini_3_5_flash`, and these labels are the response payload's keys —
      // a caller reading one needs each to have a single destination.
      const label = uniqueLabel(
        port.label,
        existing.map((field) => field.label)
      )

      updateNodeData(targetNodeId, {
        dynamicPorts: [...existing, { ...port, label }],
      })
      // A new handle exists but React Flow still holds the old measurements, so
      // the edge added below would otherwise land at the socket's coordinates.
      updateNodeInternals(targetNodeId)

      return port.id
    },
    [getNode, updateNodeData, updateNodeInternals]
  )

  const handleConnect = useCallback<OnConnect>(
    (connection) => {
      const verdict = verdictFor(connection)

      // Re-checked rather than trusted. React Flow will not fire this for a
      // connection `isValidConnection` refused, but the verdict is needed here
      // anyway for its side effects, so the guard costs nothing.
      if (!verdict.ok) return

      // A single-arity input takes one edge. Dropping a second onto it displaces
      // the first, because refusing would make the user go hunting for an edge
      // to delete before they could do the obvious thing.
      if (verdict.replaces) {
        void deleteElements({ edges: [{ id: verdict.replaces }] })
      }

      if (verdict.materializesSlot) {
        const target = resolve(connection.target)
        const source = resolve(connection.source)
        if (!target || !source) return

        const portId = materializeSlot(
          target,
          connection.target,
          verdict.type,
          source.label
        )
        if (!portId) return

        onConnect({ ...connection, targetHandle: portId })
        return
      }

      onConnect(connection)
    },
    [deleteElements, materializeSlot, onConnect, resolve, verdictFor]
  )

  /**
   * An auto-grow field lives exactly as long as its wire.
   *
   * Computed from the deleted edges themselves rather than by re-reading the
   * store afterwards: whether the removal has already been applied there is a
   * timing question, and the set of handles that just lost their edge is not.
   */
  const handleDelete = useCallback<OnDelete>(
    ({ nodes, edges }) => {
      onDelete({ nodes, edges })

      // A node being deleted takes its own ports with it; pruning them would be
      // writing to something on its way out.
      const removedNodes = new Set(nodes.map((node: Node) => node.id))

      const orphanedByNode = new Map<string, Set<PortId>>()
      for (const edge of edges) {
        if (!edge.targetHandle || removedNodes.has(edge.target)) continue
        const set = orphanedByNode.get(edge.target) ?? new Set<PortId>()
        set.add(edge.targetHandle)
        orphanedByNode.set(edge.target, set)
      }

      for (const [nodeId, handles] of orphanedByNode) {
        const target = resolve(nodeId)
        const policy = target ? autoGrowPolicyOf(target) : undefined
        if (!policy) continue

        const data = getNode(nodeId)?.data as NodeInstanceData | undefined
        const existing = data?.dynamicPorts ?? []

        const remaining = existing.filter(
          (field) => !(field.policyId === policy.id && handles.has(field.id))
        )
        if (remaining.length === existing.length) continue

        updateNodeData(nodeId, { dynamicPorts: remaining })
        updateNodeInternals(nodeId)
      }
    },
    [getNode, onDelete, resolve, updateNodeData, updateNodeInternals]
  )

  /**
   * Says why a drop was refused.
   *
   * `isValidConnection` can only grey a handle, which shows *that* a wire is
   * not allowed but never *why*. A drop released over a handle it refused
   * gets the rule's own message, so a type mismatch or a cycle is explained
   * the moment it is attempted.
   */
  const handleConnectEnd = useCallback<OnConnectEnd>(
    (_event, state) => {
      if (state.isValid !== false || !state.fromHandle || !state.toHandle) {
        return
      }
      // A drag can start from either end; the rule is always source → target.
      const fromSource = state.fromHandle.type === "source"
      const source = fromSource ? state.fromHandle : state.toHandle
      const target = fromSource ? state.toHandle : state.fromHandle

      const verdict = verdictFor({
        source: source.nodeId,
        sourceHandle: source.id ?? null,
        target: target.nodeId,
        targetHandle: target.id ?? null,
      })
      if (verdict.ok) return

      toast.add({
        title: "Can't connect those",
        description: verdict.message,
        type: "error",
      })
    },
    [verdictFor]
  )

  return {
    isValidConnection,
    onConnect: handleConnect,
    onConnectEnd: handleConnectEnd,
    onDelete: handleDelete,
  }
}
