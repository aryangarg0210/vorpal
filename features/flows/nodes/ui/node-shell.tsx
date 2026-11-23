"use client"

import { memo, type ReactNode } from "react"
import { useNodeId } from "@xyflow/react"

import { cn } from "@/lib/utils"
import { useScopedRunNodes } from "@/features/flows/execution/ui/run-provider"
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
  /**
   * Why the planner would refuse a run because of this node, if it would.
   * Shown as a red outline with the reason on hover, so a bad wiring is
   * visible on the node itself the moment it is made.
   */
  issue?: string
  /** Fixed width in px. Nodes are uniform so a canvas of them reads as a grid. */
  width?: number
  className?: string
  children: ReactNode
}

function NodeShellImpl({
  selected,
  runState,
  issue,
  width = NODE_WIDTH,
  className,
  children,
}: NodeShellProps) {
  const nodeId = useNodeId()
  const scopedRun = useScopedRunNodes()
  const outsideRun =
    scopedRun !== undefined && nodeId !== null && !scopedRun.has(nodeId)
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
      title={issue}
      className={cn(
        // React Flow drops `nopan` from non-draggable (locked) nodes, letting the
        // pane swallow mousedown so menus and fields inside stop working.
        "nopan relative rounded-xl border border-border bg-card shadow-sm transition-shadow",
        // A run's glow takes precedence: during a run the state is the news,
        // and the issue was either fixed or the run would not have started.
        issue && !glowing && "border-dashed border-destructive",
        // The selection ring is offset outward so it never overlaps the glow,
        // which would make a selected running node look like neither.
        selected &&
          "ring-2 ring-[#6366f1] ring-offset-1 ring-offset-background",
        spec.pulse && "animate-pulse",
        outsideRun && "opacity-40 grayscale transition-[opacity,filter]",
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
