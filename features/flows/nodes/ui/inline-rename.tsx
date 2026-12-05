"use client"

import { memo, useCallback, useRef, useState } from "react"

import { cn } from "@/lib/utils"

/**
 * Click-to-edit label.
 *
 * Renamed values are normalised by the caller, not here — a Request field's
 * label becomes an API parameter name and has to be snake-cased and made
 * unique, while some other node's label may not. This component only owns the
 * interaction: enter edit, commit, or abandon.
 */

type InlineRenameProps = {
  value: string
  onCommit: (next: string) => void
  disabled?: boolean
  className?: string
  buttonClassName?: string
  inputClassName?: string
}

function InlineRenameImpl({
  value,
  onCommit,
  disabled = false,
  className,
  buttonClassName,
  inputClassName,
}: InlineRenameProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const [seenValue, setSeenValue] = useState(value)

  // Guards against `onBlur` firing after Escape has already reverted, which
  // would otherwise commit the abandoned draft on the way out.
  const abandonedRef = useRef(false)

  // Adopt an external rename by adjusting state during render rather than in an
  // effect — no paint of the stale name, no extra frame. Skipped while editing
  // so a remote change never overwrites what is being typed.
  if (!editing && !Object.is(value, seenValue)) {
    setSeenValue(value)
    setDraft(value)
  }

  const commit = useCallback(() => {
    setEditing(false)
    const next = draft.trim()
    // An empty rename means "I changed my mind", not "call this field nothing".
    if (next.length === 0 || next === value) {
      setDraft(value)
      return
    }
    onCommit(next)
  }, [draft, value, onCommit])

  /**
   * Stable identity, and that is the whole point.
   *
   * React re-attaches a ref whose function identity changed — null, then the
   * node — so an inline arrow here re-runs on *every* render. That put a
   * `select()` after each keystroke: type one character, watch the field
   * reselect itself, and the next character replaced it. Memoised, it runs on
   * mount and unmount only, which is what "focus the editor when it opens"
   * actually means.
   */
  const focusOnOpen = useCallback((node: HTMLInputElement | null) => {
    if (!node) return
    node.focus()
    node.select()
  }, [])

  const abandon = useCallback(() => {
    abandonedRef.current = true
    setDraft(value)
    setEditing(false)
  }, [value])

  if (!editing) {
    return (
      <button
        type="button"
        disabled={disabled}
        // `nodrag` or a click-and-wiggle drags the node instead of opening the
        // editor. `stopPropagation` keeps the click from also selecting it.
        className={cn(
          "nodrag min-w-0 truncate rounded-sm px-0.5 text-left text-xs font-medium text-foreground transition-colors outline-none",
          !disabled &&
            "hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
          className,
          buttonClassName
        )}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          if (!disabled) setEditing(true)
        }}
        title={disabled ? value : `Rename ${value}`}
      >
        {value}
      </button>
    )
  }

  return (
    <input
      // A callback ref rather than a focus effect: this input only mounts when
      // editing begins, so "on mount" and "on entering edit" are the same
      // moment, and the ref runs before paint instead of after it.
      ref={focusOnOpen}
      value={draft}
      className={cn(
        "nodrag w-full min-w-0 rounded-sm border border-input bg-background px-1 py-0 text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
        inputClassName
      )}
      onChange={(event) => setDraft(event.target.value)}
      onPointerDown={(event) => event.stopPropagation()}
      onBlur={() => {
        if (abandonedRef.current) {
          abandonedRef.current = false
          return
        }
        commit()
      }}
      onKeyDown={(event) => {
        // React Flow listens for Backspace/Delete on the pane to remove the
        // selected node. Without this, editing a name deletes the node.
        event.stopPropagation()
        if (event.key === "Enter") {
          event.preventDefault()
          commit()
        }
        if (event.key === "Escape") {
          event.preventDefault()
          abandon()
        }
      }}
    />
  )
}

export const InlineRename = memo(InlineRenameImpl)
