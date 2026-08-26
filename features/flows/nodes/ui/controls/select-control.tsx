"use client"

import { memo, useMemo } from "react"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { ControlOption } from "../../registries"
import type { ControlProps } from "./types"

/**
 * A dropdown over a fixed list. The Model picker is the main caller.
 *
 * Commits immediately rather than debouncing: picking from a list has no
 * half-typed intermediate state to protect, and the node's title follows the
 * chosen model, so a delay would read as the header lagging behind the menu.
 *
 * `searchable` is not honoured yet — `input.select` sets it past eight options
 * and no list is that long today. It wants the combobox primitive rather than
 * this one, which is why it is left undone rather than half-built here.
 */
const EMPTY_OPTIONS: readonly ControlOption[] = []

function SelectControlImpl({
  id,
  control,
  value,
  disabled,
  onChange,
}: ControlProps) {
  // Derived together and memoised on `control` alone. Splitting them would let
  // the empty fallback allocate a fresh array each render, which is a new
  // dependency identity and re-runs the mapping for every node on the canvas.
  const { options, items } = useMemo(() => {
    const list: readonly ControlOption[] =
      control.kind === "select" ? control.options : EMPTY_OPTIONS

    return {
      options: list,
      // Base UI renders the *label* in the trigger only when handed the
      // value→label mapping; without it the closed select shows the raw id.
      items: list.map((option) => ({
        value: option.value,
        label: option.label,
      })),
    }
  }, [control])

  const current = typeof value === "string" ? value : null

  return (
    <div
      className="nodrag"
      // React Flow reads a pointer-down on a node as the start of a drag, which
      // would tear the node off the canvas instead of opening the menu.
      onPointerDown={(event) => event.stopPropagation()}
    >
      <Select
        items={items}
        value={current}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next === "string") onChange(next, { commit: true })
        }}
      >
        <SelectTrigger
          id={id}
          size="sm"
          className={cn(
            "h-8 w-full rounded-md border-input bg-muted/40 text-xs",
            disabled && "cursor-not-allowed opacity-60"
          )}
        >
          <SelectValue placeholder={control.placeholder ?? "Select…"} />
        </SelectTrigger>

        <SelectContent align="start">
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              disabled={option.disabled}
              className="text-xs"
            >
              <span className="truncate">{option.label}</span>
              {option.badge ? (
                <span className="ml-1.5 shrink-0 rounded-sm bg-muted px-1 py-px text-[10px] text-muted-foreground">
                  {option.badge}
                </span>
              ) : null}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export const SelectControl = memo(SelectControlImpl)
