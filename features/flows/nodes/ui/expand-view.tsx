"use client"

import { useState, type ReactNode } from "react"
import { Maximize2 } from "lucide-react"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * A port's value at full size, for text too long to read in a node-width box.
 *
 * Generic on purpose: the dialog is the frame and the caller supplies what goes
 * in it — a large textarea for text today, an image or a player later. The
 * trigger is the small icon a row puts beside its ⓘ.
 *
 * `onClose` exists for editors: a row edits through a debounced draft, and
 * closing the dialog is the moment that draft should land.
 */

type ExpandViewProps = {
  title: string
  description?: string
  onClose?: () => void
  /** Rendered inside the dialog. A function so the content mounts on open. */
  children: () => ReactNode
}

function stopPropagation(event: { stopPropagation: () => void }) {
  event.stopPropagation()
}

export function ExpandView({
  title,
  description,
  onClose,
  children,
}: ExpandViewProps) {
  const [open, setOpen] = useState(false)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) onClose?.()
      }}
    >
      <button
        type="button"
        aria-label={`Expand ${title}`}
        title="Expand"
        onClick={(event) => {
          // A click inside a node also selects it and can start a drag.
          event.stopPropagation()
          setOpen(true)
        }}
        className="nodrag rounded-sm text-muted-foreground/70 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Maximize2 className="size-3.5" />
      </button>
      <DialogContent
        className="flex max-h-[85vh] flex-col sm:max-w-3xl"
        // React events bubble through portals, so without this a click in the
        // dialog selects the node behind it and arrow keys can move it.
        onClick={stopPropagation}
        onKeyDown={stopPropagation}
        onPointerDown={stopPropagation}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={description ? undefined : "sr-only"}>
            {description ?? `The full value of ${title}.`}
          </DialogDescription>
        </DialogHeader>
        {open ? children() : null}
      </DialogContent>
    </Dialog>
  )
}
