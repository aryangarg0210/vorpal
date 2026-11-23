"use client"

import { useReactFlow, type Edge, type Node } from "@xyflow/react"
import { MoreHorizontal } from "lucide-react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

const DUPLICATE_OFFSET = 40

export function NodeMenu({
  nodeId,
  locked,
}: {
  nodeId: string
  locked: boolean
}) {
  const { getNode, getEdges, addNodes, addEdges, updateNode, deleteElements } =
    useReactFlow()

  function duplicate(withEdges: boolean) {
    const node = getNode(nodeId)
    if (!node) return
    const copy: Node = {
      id: crypto.randomUUID(),
      type: node.type,
      position: {
        x: node.position.x + DUPLICATE_OFFSET,
        y: node.position.y + DUPLICATE_OFFSET,
      },
      data: structuredClone(node.data),
    }
    addNodes(copy)

    if (!withEdges) return
    // Incoming only: copying outgoing wires would put a second edge on
    // single-value inputs downstream.
    const incoming: Edge[] = getEdges()
      .filter((edge) => edge.target === nodeId)
      .map(({ source, sourceHandle, targetHandle, type }) => ({
        id: crypto.randomUUID(),
        source,
        sourceHandle,
        target: copy.id,
        targetHandle,
        type,
      }))
    if (incoming.length > 0) addEdges(incoming)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="More actions"
        title="More actions"
        className="nodrag grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground/70 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-popup-open:text-foreground"
      >
        <MoreHorizontal className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={() => duplicate(false)}>
          Duplicate
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => duplicate(true)}>
          Duplicate with Edges
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() =>
            updateNode(nodeId, {
              draggable: locked,
              deletable: locked,
            })
          }
        >
          {locked ? "Unlock" : "Lock"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={locked}
          onClick={() => deleteElements({ nodes: [{ id: nodeId }] })}
        >
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
