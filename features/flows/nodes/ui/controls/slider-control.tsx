"use client"

import { memo } from "react"

import { Slider } from "@/components/ui/slider"
import { cn } from "@/lib/utils"
import type { ControlProps } from "./types"

/**
 * A track with the numeric box beside it — Temperature, Top P, Top K.
 *
 * Dragging fires continuously, so the two callbacks are used for what they are
 * named: `onValueChange` records the live position without writing through, and
 * `onValueCommitted` (pointer release, or a key press settling) is what commits.
 * Otherwise one drag across the track becomes a hundred shared-document
 * mutations for every other person in the room to apply.
 */
function SliderControlImpl({
  id,
  control,
  value,
  disabled,
  onChange,
}: ControlProps) {
  const bounds = control.kind === "slider" ? control : undefined
  const min = bounds?.min ?? 0
  const max = bounds?.max ?? 1
  const step = bounds?.step ?? 0.01
  const precision = bounds?.precision
  const showValue = bounds?.showValue ?? true

  const current = typeof value === "number" ? value : min

  // A step of 0.05 lands on 0.15000000000000002 often enough to be visible in a
  // two-character box, so the displayed value is rounded to the precision the
  // port declared rather than to whatever the float happens to be.
  const display =
    precision !== undefined ? current.toFixed(precision) : String(current)

  const clamp = (next: number) => Math.min(max, Math.max(min, next))

  return (
    <div
      className={cn(
        "nodrag flex items-center gap-2",
        disabled && "cursor-not-allowed opacity-60"
      )}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <Slider
        // The track is the wide half of the row; the box beside it is fixed.
        className="min-w-0 flex-1"
        value={current}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next === "number") onChange(next)
        }}
        onValueCommitted={(next) => {
          if (typeof next === "number") onChange(next, { commit: true })
        }}
      />

      {showValue ? (
        <input
          id={id}
          type="text"
          inputMode="decimal"
          disabled={disabled}
          value={display}
          aria-label={`${control.placeholder ?? "Value"}`}
          onChange={(event) => {
            const parsed = Number(event.target.value)
            // Hold a partial entry ("0.", "-") on screen without committing it.
            if (event.target.value.trim() === "" || Number.isNaN(parsed)) return
            onChange(clamp(parsed), { commit: true })
          }}
          onKeyDown={(event) => event.stopPropagation()}
          className="h-7 w-14 shrink-0 rounded-md border border-input bg-muted/40 px-1.5 text-center text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
        />
      ) : null}
    </div>
  )
}

export const SliderControl = memo(SliderControlImpl)
