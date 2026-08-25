"use client"

import { memo } from "react"

import { cn } from "@/lib/utils"
import type { ControlProps } from "./types"

/**
 * Free text. Grows vertically only — a node is a fixed-width card, and letting
 * a textarea widen would push it past the card's edge and out of the layout.
 */
function TextAreaControlImpl({
  id,
  control,
  value,
  disabled,
  onChange,
  onFlush,
}: ControlProps) {
  const rows = control.kind === "textarea" ? (control.rows ?? 3) : 3

  const placeholder = disabled
    ? (control.connectedPlaceholder ?? "Supplied by wired input…")
    : (control.placeholder ?? "Enter text…")

  return (
    <textarea
      id={id}
      rows={rows}
      disabled={disabled}
      value={typeof value === "string" ? value : ""}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onFlush}
      // React Flow removes the selected node on Backspace and pans on space.
      // Both are listened for above this input, so keys stop here.
      onKeyDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn(
        "nodrag nowheel w-full resize-y rounded-md border border-input bg-muted/40 px-2.5 py-2 text-xs text-foreground transition-colors outline-none",
        "placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:cursor-not-allowed disabled:opacity-60"
      )}
    />
  )
}

export const TextAreaControl = memo(TextAreaControlImpl)
