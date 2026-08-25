"use client"

import { memo, type ReactNode } from "react"

import { cn } from "@/lib/utils"
import { NODE_RUN_STATE_SPECS, type NodeRunState } from "../registries"

/**
 * The card every node sits in: surface, selection ring and run-state glow.
 *
 * Deliberately knows nothing about ports, values or node types. It takes a run
 * state and paints it, which is the whole of what the Gemini node and the
 * Request node share at this level — and what the browser-automation node will
 * share too, since a glowing border does not care what is running.
 */

export const NODE_WIDTH = 320

type NodeShellProps = {
  selected?: boolean
  runState: NodeRunState
  /** Fixed width in px. Nodes are uniform so a canvas of them reads as a grid. */
  width?: number
  className?: string
  children: ReactNode
}

function NodeShellImpl({
  selected,
  runState,
  width = NODE_WIDTH,
  className,
  children,
}: NodeShellProps) {
  const spec = NODE_RUN_STATE_SPECS[runState]
  const glowing = runState !== "idle"

  return (
    <div
      style={{
        width,
        // Inline rather than a class because the colour comes from the registry
        // as a literal token — the same value the run log and the minimap use.
        // Two rings: a tight one that reads as a border at any zoom, and a soft
        // outer bloom that survives being scaled down with the viewport.
        boxShadow: glowing
          ? `0 0 0 2px ${spec.color}, 0 0 20px 2px ${spec.color}59`
          : undefined,
      }}
      className={cn(
        "relative rounded-xl border border-border bg-card shadow-sm transition-shadow",
        // The selection ring is offset outward so it never overlaps the glow,
        // which would make a selected running node look like neither.
        selected &&
          "ring-2 ring-[#6366f1] ring-offset-1 ring-offset-background",
        spec.pulse && "animate-pulse",
        className
      )}
    >
      {children}
    </div>
  )
}

/**
 * Memoised because a canvas of a hundred nodes re-renders on every viewport
 * change otherwise, and this is the outermost component of each one.
 */
export const NodeShell = memo(NodeShellImpl)
