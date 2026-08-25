"use client"

import { memo } from "react"

import { cn } from "@/lib/utils"
import { Checkbox } from "@/components/ui/checkbox"
import type { ControlProps } from "./types"

/**
 * A ticked box with its state spelled out beside it.
 *
 * Commits immediately rather than debouncing: there is no half-typed state to
 * protect, and a checkbox that appears to lag is a checkbox users click twice.
 */
function CheckboxControlImpl({
  id,
  control,
  value,
  disabled,
  onChange,
}: ControlProps) {
  const labels =
    control.kind === "checkbox" || control.kind === "switch"
      ? (control.labels ?? ["False", "True"])
      : ["False", "True"]

  const checked = value === true

  return (
    <label
      htmlFor={id}
      className={cn(
        "nodrag flex w-fit items-center gap-2 text-xs text-foreground",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
      )}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true, { commit: true })}
      />
      <span className="select-none">{checked ? labels[1] : labels[0]}</span>
    </label>
  )
}

export const CheckboxControl = memo(CheckboxControlImpl)
