"use client"

import { memo, useCallback, useMemo, useState } from "react"
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useNodesData,
  useReactFlow,
  type EdgeProps,
} from "@xyflow/react"
import { X } from "lucide-react"

import { colorOf } from "@/features/flows/nodes/registries"
import { resolveInstance } from "./resolve-instance"

/**
 * The default edge, plus a button at its midpoint that removes it.
 *
 * The docs' `EdgeToolbar` does exactly this in one component, but it is not in
 * the published package — 12.11.3 does not export it and neither does 12.11.5,
 * so the docs are ahead of the release. `EdgeLabelRenderer` is the shipping
 * equivalent: it portals ordinary HTML into an overlay that tracks the
 * viewport, so the button stays put through pan and zoom without being scaled
 * by the transform.
 *
 * Registered under the key `default`, not a name of its own. React Flow
 * resolves an edge's component as `edgeTypes[type] ?? builtinEdgeTypes[type]`
 * and falls back to `edgeTypes.default` for an unknown one, so claiming that
 * key covers every edge — including the ones already in Liveblocks Storage
 * carrying no `type` field at all, which a new named type would have missed.
 */

/** Diameter of the hit area, in flow-independent screen pixels. */
const BUTTON_SIZE = 18

function DeletableEdgeImpl(props: EdgeProps) {
  const {
    id,
    source,
    sourceHandleId,
    selected,
    markerEnd,
    markerStart,
    style,
    interactionWidth,
  } = props

  const { deleteElements } = useReactFlow()
  const [hovered, setHovered] = useState(false)

  const [edgePath, labelX, labelY] = getBezierPath(props)

  /**
   * The edge is painted the colour of the value travelling along it, which is
   * the same token `PortHandle` paints the dot at each end with — so a wire
   * reads as continuous with the ports it joins instead of as grey pipework
   * between two coloured dots.
   *
   * Derived from the source port rather than stored on the edge. The type is
   * already known at connect time (`ConnectionVerdict.type`), but writing it
   * into edge data would leave every edge already in Storage uncoloured, and
   * would go stale the moment a variant switch changes a port's type.
   *
   * `useNodesData` subscribes to that one node's data alone, so an edge
   * re-renders when its source's ports change and not when anything else on the
   * canvas moves.
   */
  const sourceNode = useNodesData(source)
  const stroke = useMemo(() => {
    if (!sourceHandleId) return undefined
    const port = resolveInstance(sourceNode?.data)?.outputs.find(
      (candidate) => candidate.id === sourceHandleId
    )
    return port ? colorOf(port) : undefined
  }, [sourceNode?.data, sourceHandleId])

  const remove = useCallback(() => {
    // `deleteElements` rather than a local filter: the change travels through
    // the canvas's `onDelete`, which is where the room removes it from shared
    // Storage. Dropping it locally would leave it there for everyone else.
    void deleteElements({ edges: [{ id }] })
  }, [deleteElements, id])

  const visible = hovered || selected === true

  return (
    // Hovering the path itself arms the button. React Flow already renders an
    // invisible wider stroke underneath for interaction, so this catches the
    // pointer well before it has to land on the hairline.
    <g
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <BaseEdge
        id={id}
        path={edgePath}
        // The edge's own style spreads first so a derived colour always wins;
        // the other order let a `style` carrying an explicit `stroke: undefined`
        // silently blank it back to the stylesheet default.
        //
        // Inline `stroke` also beats React Flow's `.selected` rule, so selection
        // is shown by weight instead — the edge keeps its meaning.
        style={{
          ...style,
          stroke: stroke ?? style?.stroke,
          strokeWidth: selected ? 2.5 : style?.strokeWidth,
        }}
        markerStart={markerStart}
        markerEnd={markerEnd}
        interactionWidth={interactionWidth}
      />

      <EdgeLabelRenderer>
        {/*
          The label is portalled out of the <g> above, so its mouseleave is the
          only thing keeping the button alive once the pointer crosses onto it.
          The wrapper therefore always accepts pointer events and sets `hovered`
          itself — otherwise moving from the path to the button would disarm it
          halfway and the click would never land.
        */}
        <div
          className="nodrag nopan absolute"
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            width: BUTTON_SIZE,
            height: BUTTON_SIZE,
            pointerEvents: "all",
          }}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          <button
            type="button"
            onClick={remove}
            aria-label="Remove this connection"
            title="Remove this connection"
            // Hidden *and* inert when not armed. Fading opacity alone would
            // leave an invisible click target sitting on every edge midpoint.
            className={
              "flex size-full items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm transition-[opacity,color,border-color] outline-none hover:border-destructive hover:text-destructive focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring " +
              (visible ? "opacity-100" : "pointer-events-none opacity-0")
            }
          >
            <X className="size-3" strokeWidth={2.5} />
          </button>
        </div>
      </EdgeLabelRenderer>
    </g>
  )
}

export const DeletableEdge = memo(DeletableEdgeImpl)
