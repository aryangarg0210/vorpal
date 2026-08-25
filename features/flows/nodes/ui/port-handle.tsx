"use client"

import { memo } from "react"
import { Handle, Position } from "@xyflow/react"

import { cn } from "@/lib/utils"
import {
  handleIdFor,
  portColor,
  type PortId,
  type PortTypeId,
} from "../registries"

/**
 * The coloured dot on a node's edge.
 *
 * Two facts about it are registry decisions, not styling ones, and that is why
 * they are read rather than passed: the colour comes from the port's declared
 * types, and the handle id *is* the port id — that identity is what makes an
 * edge's `targetHandle` resolve back to a port after a reload.
 */

type PortHandleProps = {
  portId: PortId
  types: readonly PortTypeId[]
  /** Outputs sit on the right, inputs on the left. */
  direction: "input" | "output"
  className?: string
}

function PortHandleImpl({
  portId,
  types,
  direction,
  className,
}: PortHandleProps) {
  const isOutput = direction === "output"

  return (
    <Handle
      id={handleIdFor({ id: portId })}
      type={isOutput ? "source" : "target"}
      position={isOutput ? Position.Right : Position.Left}
      style={{ background: portColor(types) }}
      // React Flow ships its own handle styles with high specificity, so the
      // size and border have to be forced. The border is the card colour rather
      // than white so the dot reads as punched out of the node in both themes.
      className={cn(
        "!size-2.5 !border-2 !border-card !transition-transform hover:!scale-125",
        className
      )}
    />
  )
}

export const PortHandle = memo(PortHandleImpl)
