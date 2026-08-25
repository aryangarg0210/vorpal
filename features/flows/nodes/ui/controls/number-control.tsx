"use client"

import { memo } from "react"
import { ChevronDown, ChevronUp } from "lucide-react"

import { cn } from "@/lib/utils"
import type { ControlProps } from "./types"

/**
 * A number with a compact stepper.
 *
 * The field is `type="text"` with a numeric input mode rather than
 * `type="number"`, because a native number input silently reports an empty
 * string for "1e" and for "-" — so a user typing a negative value loses the
 * digit they just typed. Parsing here keeps what was typed on screen and simply
 * declines to commit until it parses.
 */
function NumberControlImpl({
  id,
  control,
  value,
  disabled,
  onChange,
  onFlush,
}: ControlProps) {
  const bounds = control.kind === "number" ? control : undefined
  const step = bounds?.step ?? 1
  const min = bounds?.min
  const max = bounds?.max

  const current = typeof value === "number" ? value : 0

  const clamp = (next: number) => {
    if (min !== undefined && next < min) return min
    if (max !== undefined && next > max) return max
    return next
  }

  const nudge = (direction: 1 | -1) => {
    // Re-rounding to the step keeps repeated nudges from accumulating float
    // drift — 0.1 + 0.2 + 0.2 should read 0.5, not 0.5000000000000001.
    const next = clamp(current + direction * step)
    onChange(Number(next.toFixed(10)), { commit: true })
  }

  return (
    <div
      className={cn(
        "nodrag flex h-8 w-full items-center rounded-md border border-input bg-muted/40 pl-2.5 transition-colors focus-within:ring-2 focus-within:ring-ring",
        disabled && "cursor-not-allowed opacity-60"
      )}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <input
        id={id}
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={String(value ?? 0)}
        placeholder={control.placeholder ?? "0"}
        onChange={(event) => {
          const raw = event.target.value
          const parsed = Number(raw)
          // Hold a partial entry ("-", "1.") on screen without committing it.
          if (raw.trim() === "" || Number.isNaN(parsed)) return
          onChange(clamp(parsed))
        }}
        onBlur={onFlush}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === "ArrowUp") {
            event.preventDefault()
            nudge(1)
          }
          if (event.key === "ArrowDown") {
            event.preventDefault()
            nudge(-1)
          }
        }}
        className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/70 disabled:cursor-not-allowed"
      />

      {/* Stacked rather than side-by-side so the control keeps a single-row
          height at the node's fixed width. */}
      <div className="flex h-full flex-col justify-center border-l border-input">
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label="Increase"
          onClick={() => nudge(1)}
          className="flex h-1/2 items-center px-1 text-muted-foreground/70 transition-colors outline-none hover:text-foreground disabled:cursor-not-allowed"
        >
          <ChevronUp className="size-3" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label="Decrease"
          onClick={() => nudge(-1)}
          className="flex h-1/2 items-center px-1 text-muted-foreground/70 transition-colors outline-none hover:text-foreground disabled:cursor-not-allowed"
        >
          <ChevronDown className="size-3" />
        </button>
      </div>
    </div>
  )
}

export const NumberControl = memo(NumberControlImpl)
