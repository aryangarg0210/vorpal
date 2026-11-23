"use client"

import { useCallback } from "react"
import { useReactFlow, useStoreApi, type Node } from "@xyflow/react"

import { toast } from "@/components/ui/toast"
import {
  createNodeInstance,
  nodeRegistry,
  type PaletteEntry,
} from "@/features/flows/nodes/registries"
import { rememberRecentNode } from "./recent-nodes"

const APPROX_NODE_SIZE = { width: 320, height: 240 }

export function useAddNode(): (entry: PaletteEntry) => boolean {
  const { addNodes, getNodes, screenToFlowPosition } = useReactFlow()
  const store = useStoreApi()

  return useCallback(
    (entry: PaletteEntry) => {
      const definition = nodeRegistry.get(entry.type)
      if (!definition) return false

      const max = definition.limits?.maxPerFlow
      if (max !== undefined) {
        const count = getNodes().filter(
          (node) => node.type === definition.type
        ).length
        if (count >= max) {
          toast.add({
            title: `A workflow can only have ${max} ${definition.label} node${max === 1 ? "" : "s"}`,
            type: "error",
          })
          return false
        }
      }

      const rect = store.getState().domNode?.getBoundingClientRect()
      const centre = rect
        ? screenToFlowPosition({
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          })
        : { x: 0, y: 0 }

      const node: Node = {
        id: crypto.randomUUID(),
        type: definition.type,
        position: {
          x: centre.x - APPROX_NODE_SIZE.width / 2,
          y: centre.y - APPROX_NODE_SIZE.height / 2,
        },
        data: createNodeInstance(definition, { variantId: entry.variantId }),
      }

      addNodes(node)
      rememberRecentNode({ type: entry.type, variantId: entry.variantId })
      return true
    },
    [addNodes, getNodes, screenToFlowPosition, store]
  )
}
