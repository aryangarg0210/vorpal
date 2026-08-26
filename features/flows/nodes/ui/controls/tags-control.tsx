"use client"

import { memo, useState } from "react"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"
import type { PortValue } from "../../registries"
import type { ControlProps } from "./types"

/**
 * A chip input — Stop Sequences is the caller.
 *
 * The half-typed token is local state rather than part of the port's value: a
 * stop sequence only means anything once it is whole, and committing each
 * keystroke would put "E", "EN", "END" into the graph in turn. It becomes a
 * chip on a separator key or on blur, which is the point it is worth sharing.
 */

const DEFAULT_SEPARATORS = ["Enter", ","] as const

function toTags(value: PortValue | undefined): string[] {
  if (Array.isArray(value)) {
    return (value as unknown[]).filter(
      (item): item is string => typeof item === "string"
    )
  }
  return typeof value === "string" && value !== "" ? [value] : []
}

function TagsControlImpl({
  id,
  control,
  value,
  disabled,
  onChange,
  onFlush,
}: ControlProps) {
  const config = control.kind === "tags" ? control : undefined
  const separators = config?.separators ?? DEFAULT_SEPARATORS
  const maxTags = config?.maxTags

  const tags = toTags(value)
  const [draft, setDraft] = useState("")

  const atLimit = maxTags !== undefined && tags.length >= maxTags

  const commitDraft = () => {
    const token = draft.trim()
    setDraft("")
    // Silently dropping a duplicate beats stacking two identical chips the user
    // then has to tell apart to delete the right one.
    if (token === "" || atLimit || tags.includes(token)) return
    onChange([...tags, token], { commit: true })
  }

  const remove = (token: string) =>
    onChange(
      tags.filter((tag) => tag !== token),
      { commit: true }
    )

  return (
    <div
      className={cn(
        "nodrag flex min-h-8 w-full flex-wrap items-center gap-1 rounded-md border border-input bg-muted/40 px-1.5 py-1 transition-colors focus-within:ring-2 focus-within:ring-ring",
        disabled && "cursor-not-allowed opacity-60"
      )}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {tags.map((tag) => (
        <span
          key={tag}
          className="flex max-w-full items-center gap-1 rounded-sm bg-background px-1.5 py-0.5 text-xs text-foreground ring-1 ring-border"
        >
          <span className="truncate">{tag}</span>
          {!disabled ? (
            <button
              type="button"
              onClick={() => remove(tag)}
              aria-label={`Remove ${tag}`}
              className="shrink-0 rounded-sm text-muted-foreground/70 transition-colors outline-none hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </span>
      ))}

      <input
        id={id}
        type="text"
        disabled={disabled || atLimit}
        value={draft}
        placeholder={tags.length === 0 ? (control.placeholder ?? "") : ""}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          commitDraft()
          onFlush()
        }}
        onKeyDown={(event) => {
          // React Flow listens for Backspace on the canvas to delete the
          // selected node, which would take the whole card while you are
          // editing a chip.
          event.stopPropagation()

          if (separators.includes(event.key)) {
            event.preventDefault()
            commitDraft()
            return
          }
          if (event.key === "Backspace" && draft === "" && tags.length > 0) {
            event.preventDefault()
            remove(tags[tags.length - 1])
          }
        }}
        className="min-w-16 flex-1 bg-transparent px-0.5 text-xs text-foreground outline-none placeholder:text-muted-foreground/70 disabled:cursor-not-allowed"
      />
    </div>
  )
}

export const TagsControl = memo(TagsControlImpl)
