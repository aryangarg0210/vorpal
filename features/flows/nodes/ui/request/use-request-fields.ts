"use client"

import { useCallback, useMemo } from "react"
import { useReactFlow, useUpdateNodeInternals } from "@xyflow/react"

import {
  canAddPort,
  createDynamicPort,
  normalizePortLabel,
  portsForVariant,
  type DynamicPortInstance,
  type NodeDefinition,
  type NodeInstanceData,
  type PortId,
  type PortTypeId,
  type PortValue,
  type UserTypedPolicy,
} from "../../registries"

/**
 * Every mutation the Request node can perform on its own fields.
 *
 * Kept out of the component because these are graph operations, not rendering:
 * they read the live node from React Flow's store rather than from props, so a
 * rapid second click cannot act on the state the first one already replaced.
 *
 * Nothing here imports Liveblocks. `updateNodeData` emits a `replace` change
 * that travels through `onNodesChange`, which is where the room is wired up —
 * so the multiplayer story costs this file exactly nothing.
 */

type RequestFieldActions = {
  /** Returns the new port's id so the caller can open its rename editor. */
  addField: (type: PortTypeId) => PortId | null
  removeField: (portId: PortId) => void
  renameField: (portId: PortId, label: string) => void
  reorderFields: (activeId: PortId, overId: PortId) => void
  setValue: (portId: PortId, value: PortValue) => void
  canAddMore: boolean
  /** The last field cannot be removed — the policy's `min` is 1. */
  canRemove: boolean
}

export function useRequestFields(
  nodeId: string,
  definition: NodeDefinition,
  policy: UserTypedPolicy,
  fields: readonly DynamicPortInstance[]
): RequestFieldActions {
  const { getNode, getEdges, updateNodeData, deleteElements } = useReactFlow()
  const updateNodeInternals = useUpdateNodeInternals()

  // Generated ids share the node's handle namespace with any declared ports, so
  // those are reserved before a new id is allocated. The Request node declares
  // none today; computing it anyway keeps this correct if it ever gains one.
  const declaredPortIds = useMemo(() => {
    const { inputs, outputs } = portsForVariant(definition, undefined)
    return [...inputs, ...outputs].map((port) => port.id)
  }, [definition])

  /**
   * The node as the store currently has it, not as this render captured it.
   * Two clicks in the same frame both read props showing zero fields and would
   * both allocate `field_1`.
   */
  const currentFields = useCallback((): DynamicPortInstance[] => {
    const node = getNode(nodeId)
    const data = node?.data as NodeInstanceData | undefined
    return data?.dynamicPorts ? [...data.dynamicPorts] : []
  }, [getNode, nodeId])

  const currentValues = useCallback((): Record<PortId, PortValue> => {
    const node = getNode(nodeId)
    const data = node?.data as NodeInstanceData | undefined
    return { ...(data?.values ?? {}) }
  }, [getNode, nodeId])

  const addField = useCallback(
    (type: PortTypeId): PortId | null => {
      const existing = currentFields()
      if (!canAddPort(policy, existing)) return null

      const taken = new Set<PortId>([
        ...declaredPortIds,
        ...existing.map((field) => field.id),
      ])
      const port = createDynamicPort(policy, { type, taken }, existing)

      // Labels are the flow's request parameters, so two fields may not share
      // one — a caller sending `{ text_field: … }` must have one destination.
      const label = uniqueLabel(
        port.label,
        existing.map((field) => field.label)
      )

      updateNodeData(nodeId, {
        dynamicPorts: [...existing, { ...port, label }],
      })
      // A new handle exists but React Flow still has the old measurements, so
      // an edge drawn to it would land at the previous row's coordinates.
      updateNodeInternals(nodeId)
      return port.id
    },
    [
      currentFields,
      declaredPortIds,
      nodeId,
      policy,
      updateNodeData,
      updateNodeInternals,
    ]
  )

  const removeField = useCallback(
    (portId: PortId) => {
      const existing = currentFields()
      // `min` is enforced here as well as in the UI: hiding the button is a
      // courtesy, refusing the operation is the rule.
      if (existing.length <= (policy.min ?? 0)) return

      // Edges outlive the handle they were drawn to unless they are removed in
      // the same breath, and an edge pointing at a port that no longer resolves
      // is the orphan case that breaks a graph on reload.
      const orphaned = getEdges().filter(
        (edge) => edge.source === nodeId && edge.sourceHandle === portId
      )
      if (orphaned.length > 0) void deleteElements({ edges: orphaned })

      const values = currentValues()
      delete values[portId]

      updateNodeData(nodeId, {
        dynamicPorts: existing.filter((field) => field.id !== portId),
        values,
      })
      updateNodeInternals(nodeId)
    },
    [
      currentFields,
      currentValues,
      deleteElements,
      getEdges,
      nodeId,
      policy.min,
      updateNodeData,
      updateNodeInternals,
    ]
  )

  const renameField = useCallback(
    (portId: PortId, label: string) => {
      const existing = currentFields()

      // The label is what a caller sends; the id is what edges are bound to.
      // Renaming touches only the former, which is why an edge survives a
      // rename without any repair.
      const normalized = uniqueLabel(
        normalizePortLabel(label),
        existing.filter((f) => f.id !== portId).map((f) => f.label)
      )

      updateNodeData(nodeId, {
        dynamicPorts: existing.map((field) =>
          field.id === portId ? { ...field, label: normalized } : field
        ),
      })
    },
    [currentFields, nodeId, updateNodeData]
  )

  const reorderFields = useCallback(
    (activeId: PortId, overId: PortId) => {
      if (activeId === overId) return

      const existing = currentFields().sort((a, b) => a.order - b.order)
      const from = existing.findIndex((field) => field.id === activeId)
      const to = existing.findIndex((field) => field.id === overId)
      if (from === -1 || to === -1) return

      const reordered = [...existing]
      const [moved] = reordered.splice(from, 1)
      reordered.splice(to, 0, moved)

      // `order` is renumbered densely rather than interpolated, so a hundred
      // reorders cannot drift into fractional keys that sort unpredictably.
      updateNodeData(nodeId, {
        dynamicPorts: reordered.map((field, index) => ({
          ...field,
          order: index,
        })),
      })
      updateNodeInternals(nodeId)
    },
    [currentFields, nodeId, updateNodeData, updateNodeInternals]
  )

  const setValue = useCallback(
    (portId: PortId, value: PortValue) => {
      updateNodeData(nodeId, {
        values: { ...currentValues(), [portId]: value },
      })
    },
    [currentValues, nodeId, updateNodeData]
  )

  return {
    addField,
    removeField,
    renameField,
    reorderFields,
    setValue,
    // Derived from props rather than the store: this only drives whether a
    // button is shown, and the operations re-check against live state anyway.
    canAddMore: canAddPort(policy, fields),
    canRemove: fields.length > (policy.min ?? 0),
  }
}

/** Appends `_2`, `_3`… until the name is free. */
function uniqueLabel(base: string, taken: readonly string[]): string {
  const used = new Set(taken)
  if (!used.has(base)) return base

  let suffix = 2
  while (used.has(`${base}_${suffix}`)) suffix += 1
  return `${base}_${suffix}`
}
