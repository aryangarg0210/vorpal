"use client"

import { memo, type ReactNode } from "react"
import { Info } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { Icon } from "./icons"

/**
 * The title row.
 *
 * `actions` is a slot rather than a set of props because that is the part that
 * differs most between nodes and changes most often: the Request node puts a
 * "+" there, an LLM node puts a Run button, a rerun and an overflow menu. A
 * slot means adding a node never widens this component's interface.
 */

type NodeHeaderProps = {
  title: string
  /** Registry icon key. Omitted on nodes whose title carries them alone. */
  icon?: string
  /** Shown behind the ⓘ. Omit and the ⓘ is not rendered at all. */
  description?: string
  actions?: ReactNode
  className?: string
}

function NodeHeaderImpl({
  title,
  icon,
  description,
  actions,
  className,
}: NodeHeaderProps) {
  return (
    <div
      className={cn(
        "flex items-center gap-1.5 border-b border-border px-3 py-2.5",
        className
      )}
    >
      {icon ? (
        <Icon name={icon} className="size-4 shrink-0 text-muted-foreground" />
      ) : null}

      {/* `truncate` needs a min-width-0 flex child or a long title pushes the
          actions off the card instead of ellipsising. */}
      <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
        {title}
      </h3>

      {description ? (
        <Tooltip>
          <TooltipTrigger
            // `nodrag` stops React Flow treating a hover-and-move as a node
            // drag. `type="button"` because this may sit inside a form later.
            className="nodrag shrink-0 rounded-sm text-muted-foreground/70 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            type="button"
            aria-label={`About ${title}`}
          >
            <Info className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-56 text-pretty">
            {description}
          </TooltipContent>
        </Tooltip>
      ) : null}

      {actions ? (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {actions}
        </div>
      ) : null}
    </div>
  )
}

export const NodeHeader = memo(NodeHeaderImpl)
