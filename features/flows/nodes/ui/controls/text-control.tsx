"use client"

import { memo } from "react"

import { cn } from "@/lib/utils"
import type { ControlProps } from "./types"

/** Single-line text. Same rules as the textarea, without the resize handle. */
function TextControlImpl({
  id,
  control,
  value,
  disabled,
  onChange,
  onFlush,
}: ControlProps) {
  const placeholder = disabled
    ? (control.connectedPlaceholder ?? "Supplied by wired input…")
    : (control.placeholder ?? "")

  return (
    <input
      id={id}
      type="text"
      disabled={disabled}
      value={typeof value === "string" ? value : ""}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onFlush}
      onKeyDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn(
        "nodrag h-8 w-full rounded-md border border-input bg-muted/40 px-2.5 text-xs text-foreground transition-colors outline-none",
        "placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:cursor-not-allowed disabled:opacity-60"
      )}
    />
  )
}

export const TextControl = memo(TextControlImpl)
