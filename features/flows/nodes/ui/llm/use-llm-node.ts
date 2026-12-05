"use client"

import { useCallback } from "react"
import { useReactFlow, useUpdateNodeInternals } from "@xyflow/react"

import {
  findVariant,
  portsForVariant,
  type NodeDefinition,
  type NodeInstanceData,
  type PortId,
  type PortValue,
} from "../../registries"

/**
 * The mutations an LLM node performs on itself.
 *
 * Kept out of the component for the same reason the Request node's are: these
 * are graph operations, so they read the live node from React Flow's store
 * rather than from the props this render captured. Nothing here imports
 * Liveblocks — `updateNodeData` emits a change that travels through
 * `onNodesChange`, which is where the room is wired up.
 */

type LlmNodeActions = {
  setValue: (portId: PortId, value: PortValue) => void
  setValues: (patch: Record<PortId, PortValue>) => void
  /** Switches the active model. See below for why this is not just `setValue`. */
  setModel: (variantId: string) => void
  setGroupOpen: (groupId: string, open: boolean) => void
}

export function useLlmNode(
  nodeId: string,
  definition: NodeDefinition
): LlmNodeActions {
  const { getNode, getEdges, updateNodeData, deleteElements } = useReactFlow()
  const updateNodeInternals = useUpdateNodeInternals()

  const currentData = useCallback((): NodeInstanceData | undefined => {
    return getNode(nodeId)?.data as NodeInstanceData | undefined
  }, [getNode, nodeId])

  const setValue = useCallback(
    (portId: PortId, value: PortValue) => {
      const values = { ...(currentData()?.values ?? {}) }
      updateNodeData(nodeId, { values: { ...values, [portId]: value } })
    },
    [currentData, nodeId, updateNodeData]
  )

  const setValues = useCallback(
    (patch: Record<PortId, PortValue>) => {
      const values = { ...(currentData()?.values ?? {}) }
      updateNodeData(nodeId, { values: { ...values, ...patch } })
    },
    [currentData, nodeId, updateNodeData]
  )

  /**
   * Changing the model is three writes that have to happen together.
   *
   * The selector is an ordinary port, so `values.model` holds the choice — but
   * `variantId` is what resolution reads to pick the ports, the label and the
   * execution contract. Writing only the first leaves the node rendering the
   * old model's ports under the new model's name; writing only the second
   * leaves the dropdown showing the old value. They are one operation.
   *
   * The third write is the graph repair. A variant may omit ports the previous
   * one had — the lite tiers drop Audio and Video — and an edge left pointing
   * at a handle that no longer resolves is the orphan that breaks the graph on
   * reload, so those edges go in the same breath as the switch.
   */
  const setModel = useCallback(
    (variantId: string) => {
      const selector = definition.variants?.portId
      if (!selector) return

      const data = currentData()
      if (!data) return

      const before = portsForVariant(
        definition,
        findVariant(definition, data.variantId)
      )
      const after = portsForVariant(
        definition,
        findVariant(definition, variantId)
      )

      const survives = new Set([
        ...after.inputs.map((port) => port.id),
        ...after.outputs.map((port) => port.id),
      ])
      const dropped = new Set(
        [...before.inputs, ...before.outputs]
          .map((port) => port.id)
          .filter((portId) => !survives.has(portId))
      )

      if (dropped.size > 0) {
        const orphaned = getEdges().filter(
          (edge) =>
            (edge.target === nodeId &&
              edge.targetHandle != null &&
              dropped.has(edge.targetHandle)) ||
            (edge.source === nodeId &&
              edge.sourceHandle != null &&
              dropped.has(edge.sourceHandle))
        )
        if (orphaned.length > 0) void deleteElements({ edges: orphaned })
      }

      // Values for dropped ports are deliberately kept. Resolution only reads
      // declared ports, so they cost nothing while hidden, and switching back
      // restores what the user had typed instead of silently discarding it.
      updateNodeData(nodeId, {
        variantId,
        values: { ...data.values, [selector]: variantId },
      })

      // Ports came or went, so handles did too, and React Flow is still holding
      // the previous measurements — an edge drawn now would land on the old row.
      updateNodeInternals(nodeId)
    },
    [
      currentData,
      definition,
      deleteElements,
      getEdges,
      nodeId,
      updateNodeData,
      updateNodeInternals,
    ]
  )

  /**
   * Folding a section is stored on the instance rather than in local state, so
   * it survives a reload and everyone in the room sees the same node height.
   *
   * The stored list is authoritative once it exists, so the first toggle has to
   * seed it from the definition's own defaults rather than from an empty array.
   * Seeding empty would mean collapsing one section silently marks every other
   * `collapsed: true` group as open.
   */
  const setGroupOpen = useCallback(
    (groupId: string, open: boolean) => {
      const ui = currentData()?.ui ?? {}
      const collapsed = new Set(
        ui.collapsedGroups ??
          definition.groups
            .filter((group) => group.collapsed)
            .map((group) => group.id)
      )

      if (open) collapsed.delete(groupId)
      else collapsed.add(groupId)

      updateNodeData(nodeId, {
        ui: { ...ui, collapsedGroups: [...collapsed] },
      })
    },
    [currentData, definition, nodeId, updateNodeData]
  )

  return { setValue, setValues, setModel, setGroupOpen }
}
