"use client"

import { memo, type ReactNode } from "react"
import { ChevronRight } from "lucide-react"

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

/**
 * A folded section of a node body — the LLM node's "Settings" disclosure.
 *
 * The registry has described these all along (`PortGroup.collapsed`, and
 * `NodeInstanceData.ui.collapsedGroups` for the per-instance override) with
 * nothing rendering them. This is that half.
 *
 * Controlled rather than self-managing, because the open state belongs to the
 * node instance: it is saved with the graph, so reopening a canvas finds the
 * sections the way they were left, and everyone in the room sees the same node
 * height.
 *
 * Knows nothing about ports. It takes rows as children, which is what lets an
 * image or video node fold its own settings without touching this file.
 */

type NodeGroupProps = {
  label: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
  className?: string
}

function NodeGroupImpl({
  label,
  open,
  onOpenChange,
  children,
  className,
}: NodeGroupProps) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className={className}>
      <CollapsibleTrigger
        // `nodrag` so pressing the header folds the section instead of dragging
        // the node out from under the pointer.
        className="nodrag flex w-full items-center gap-1 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 transition-transform",
            open && "rotate-90"
          )}
          aria-hidden
        />
        <span className="truncate">{label}</span>
      </CollapsibleTrigger>

      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  )
}

export const NodeGroup = memo(NodeGroupImpl)
