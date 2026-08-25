"use client"

import { useCallback, useRef, useState } from "react"

/**
 * Keeps a value locally while it is being edited, and writes it through on a
 * pause, on blur, or on demand.
 *
 * Every keystroke reaching the shared document would be one CRDT mutation
 * broadcast to every connected client. At a hundred nodes that is the
 * difference between a canvas that keeps up and one that does not, so typing
 * stays local until it settles.
 *
 * The cost is that a collaborator sees the field arrive in chunks rather than
 * character by character. That is the trade this codebase takes deliberately.
 *
 * No effects: the remote value is adopted by adjusting state during render, and
 * a pending write needs no teardown — see `change`.
 */

const DEFAULT_DELAY_MS = 500

type CommittedValue<T> = {
  /** What the input should render. Local while editing, remote when not. */
  draft: T
  /** Record an edit. `commit` writes through immediately instead of debouncing. */
  change: (next: T, options?: { commit?: boolean }) => void
  /** Write through now if anything is pending. Safe to call when nothing is. */
  flush: () => void
}

export function useCommittedValue<T>(
  value: T,
  commit: (next: T) => void,
  delay = DEFAULT_DELAY_MS
): CommittedValue<T> {
  const [draft, setDraft] = useState(value)
  const [seenValue, setSeenValue] = useState(value)
  /**
   * State rather than a ref because the render below reads it, and a ref read
   * during render is exactly the thing that goes stale under concurrent
   * rendering. Everything that *writes* it runs in an event handler or a timer.
   */
  const [editing, setEditing] = useState(false)

  // `flush` closes over the render it was built in, so the pending value lives
  // in a ref. Written and read only outside render.
  const draftRef = useRef(draft)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Adjusting state during render, rather than syncing it in an effect. React
  // documents this as the better shape for "reset local state when a prop
  // changes": it re-renders before anything is painted, where an effect would
  // paint the stale value first and correct it a frame later.
  //
  // The `editing` guard is what keeps a collaborator's update — or the echo of
  // our own write arriving back through the document — from overwriting what
  // someone is halfway through typing.
  if (!Object.is(value, seenValue)) {
    setSeenValue(value)
    if (!editing) setDraft(value)
  }

  const flush = useCallback(() => {
    // A live timer *is* the record of uncommitted work: `change` sets one,
    // and both this and the timer itself clear it. So there is no separate
    // dirty flag to keep in step with it.
    if (!timeoutRef.current) return
    clearTimeout(timeoutRef.current)
    timeoutRef.current = null
    setEditing(false)
    commit(draftRef.current)
  }, [commit])

  const change = useCallback(
    (next: T, options?: { commit?: boolean }) => {
      draftRef.current = next
      setDraft(next)

      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }

      if (options?.commit) {
        setEditing(false)
        commit(next)
        return
      }

      setEditing(true)
      // Left to fire even if this component unmounts in the meantime — a node
      // scrolled out of the viewport under `onlyRenderVisibleElements`, say.
      // The target is React Flow's store, not this component's state, and the
      // node is still in that store whether or not it is currently painted. So
      // an interrupted edit lands rather than being lost.
      timeoutRef.current = setTimeout(() => {
        timeoutRef.current = null
        setEditing(false)
        commit(next)
      }, delay)
    },
    [commit, delay]
  )

  return { draft, change, flush }
}
