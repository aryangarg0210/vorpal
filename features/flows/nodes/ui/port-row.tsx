"use client"

import { memo, useCallback, type ReactNode, type Ref } from "react"
import { Info } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type {
  ControlDescriptor,
  PortId,
  PortTypeId,
  PortValue,
} from "../registries"
import { ControlRenderer } from "./controls"
import { InlineRename } from "./inline-rename"
import { PortHandle } from "./port-handle"
import { useCommittedValue } from "./use-committed-value"

/**
 * One labelled port with its editor — the unit every node body is built from.
 *
 * Written against the hardest node in the designs rather than the easiest, so
 * that the LLM node needs no new layout code: a fixed port in a collapsed
 * "Settings" group is this row with every affordance off, and a Request field
 * is the same row with `renamable`, a grip in `leading` and buttons in
 * `actions`. Affordances default off, so a node opts in to what it needs and
 * says nothing about the rest.
 *
 * Deliberately knows nothing about dnd-kit. Reordering is a Request-node
 * concern, so the grip arrives through `leading` already wired.
 */

type PortRowProps = {
  ref?: Ref<HTMLDivElement>
  /** Applied to the outer element — the transform a sortable row needs. */
  style?: React.CSSProperties

  portId: PortId
  label: string
  types: readonly PortTypeId[]
  /** Shown behind the ⓘ. No description, no icon. */
  description?: string
  direction: "input" | "output"

  /** The editor. `null` renders a label-and-handle row with no body. */
  control: ControlDescriptor | null
  value: PortValue | undefined
  onCommit: (value: PortValue) => void
  /** Wired ports lock: upstream owns the value. */
  readOnly?: boolean

  /** Slot before the label — a drag grip, a type icon. */
  leading?: ReactNode
  /** Slot after the ⓘ — copy, delete, a per-port "+". */
  actions?: ReactNode

  renamable?: boolean
  onRename?: (next: string) => void
  /** Opens the rename editor on mount, for a field just added. */
  autoEdit?: boolean

  /** False for a port that is configured on the node rather than wired to one. */
  showHandle?: boolean
  isDragging?: boolean
  className?: string
}

function PortRowImpl({
  ref,
  style,
  portId,
  label,
  types,
  description,
  direction,
  control,
  value,
  onCommit,
  readOnly = false,
  leading,
  actions,
  renamable = false,
  onRename,
  autoEdit = false,
  showHandle = true,
  isDragging = false,
  className,
}: PortRowProps) {
  // A port that has never been filled in reads as `undefined`, but clearing one
  // has to be storable — so an emptied value commits as `null`, which keeps
  // "never set" and "deliberately cleared" distinguishable downstream.
  const commit = useCallback(
    (next: PortValue | undefined) => onCommit(next ?? null),
    [onCommit]
  )

  // Typing stays local until it settles; see the hook for why that matters at
  // a hundred nodes.
  const { draft, change, flush } = useCommittedValue<PortValue | undefined>(
    value,
    commit
  )

  const controlId = `${portId}-control`

  return (
    <div
      ref={ref}
      style={style}
      className={cn(
        "relative",
        // Lifted and translucent while dragging so the drop position stays
        // readable underneath it.
        isDragging && "z-10 opacity-60",
        className
      )}
    >
      {showHandle ? (
        // Anchored to the row's own edge rather than offset by the body's
        // padding, so the dot lands exactly on the card border no matter what
        // padding the body uses. Aligned to the label line, not the row centre,
        // so a tall control does not drag the handle down with it.
        <PortHandle
          portId={portId}
          types={types}
          direction={direction}
          className={cn(
            "!absolute !top-[18px]",
            direction === "output"
              ? "!right-0 !translate-x-1/2"
              : "!left-0 !-translate-x-1/2"
          )}
        />
      ) : null}

      <div className="px-3 py-2">
        <div className="flex items-center gap-1.5">
          {leading}

          {renamable && onRename ? (
            <InlineRename
              value={label}
              onCommit={onRename}
              autoEdit={autoEdit}
            />
          ) : (
            <label
              htmlFor={controlId}
              className="min-w-0 truncate text-xs font-medium text-foreground"
            >
              {label}
            </label>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-1">
            {description ? (
              <Tooltip>
                <TooltipTrigger
                  type="button"
                  aria-label={`About ${label}`}
                  className="nodrag rounded-sm text-muted-foreground/70 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Info className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-56 text-pretty">
                  {description}
                </TooltipContent>
              </Tooltip>
            ) : null}
            {actions}
          </div>
        </div>

        {control ? (
          <div className="mt-1.5">
            <ControlRenderer
              id={controlId}
              control={control}
              types={types}
              value={draft}
              disabled={readOnly}
              onChange={change}
              onFlush={flush}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}

export const PortRow = memo(PortRowImpl)
