"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { getRunTraceAction, listRunHistoryAction } from "../../actions"
import type { RunSummary, RunTrace } from "../../history/types"

/**
 * Client reads of stored runs, through the Server Actions.
 *
 * No data library: the panel has two queries, both keyed by things it already
 * holds, and both refreshed by a realtime signal rather than by focus or
 * polling. Each hook guards against out-of-order responses — a slow first page
 * must never overwrite a fast refresh — with a request counter.
 */

type HistoryState = {
  items: RunSummary[]
  nextCursor: string | null
  status: "loading" | "ready" | "error"
  error?: string
  loadingMore: boolean
}

/**
 * A workflow's stored runs, newest first, refreshed whenever `version` changes.
 *
 * A refresh replaces only the first page and keeps whatever was paged in below
 * it, so a run finishing while someone is scrolled into last week does not
 * throw them back to the top.
 */
export function useRunHistory(workflowId: string, version: string) {
  const [state, setState] = useState<HistoryState>({
    items: [],
    nextCursor: null,
    status: "loading",
    loadingMore: false,
  })
  const request = useRef(0)

  useEffect(() => {
    const id = ++request.current
    let cancelled = false

    void listRunHistoryAction({ workflowId }).then((result) => {
      if (cancelled || id !== request.current) return
      if (!result.ok) {
        setState((prev) => ({ ...prev, status: "error", error: result.error }))
        return
      }
      setState((prev) => {
        const fresh = result.data.items
        const oldest = fresh.at(-1)
        // Rows paged in below the fresh first page. Only runs at the top of the
        // list change status, so everything older than the fresh page is kept
        // as it was, along with the cursor that continues past it.
        const tail = oldest
          ? prev.items.filter((run) => run.createdAt < oldest.createdAt)
          : []
        const pagedPast = tail.length > 0
        return {
          items: pagedPast ? [...fresh, ...tail] : fresh,
          nextCursor: pagedPast ? prev.nextCursor : result.data.nextCursor,
          status: "ready",
          loadingMore: false,
        }
      })
    })

    return () => {
      cancelled = true
    }
  }, [workflowId, version])

  const loadMore = useCallback(async () => {
    const cursor = state.nextCursor
    if (!cursor || state.loadingMore) return
    setState((prev) => ({ ...prev, loadingMore: true }))

    const result = await listRunHistoryAction({ workflowId, cursor })
    setState((prev) => {
      if (!result.ok)
        return { ...prev, loadingMore: false, error: result.error }
      const seen = new Set(prev.items.map((run) => run.id))
      return {
        ...prev,
        items: [
          ...prev.items,
          ...result.data.items.filter((run) => !seen.has(run.id)),
        ],
        nextCursor: result.data.nextCursor,
        loadingMore: false,
      }
    })
  }, [workflowId, state.nextCursor, state.loadingMore])

  return { ...state, loadMore }
}

type TraceState =
  | { status: "idle" }
  | { status: "loading"; trace?: RunTrace }
  | { status: "ready"; trace: RunTrace }
  | { status: "error"; error: string; trace?: RunTrace }

/** How long to coalesce bursts of node completions into one refetch. */
const TRACE_REFRESH_DEBOUNCE_MS = 400

/**
 * One stored run's full trace, refetched whenever `version` changes.
 *
 * While a run is live, `version` moves each time a node changes state, so
 * outputs appear in the panel as the trace rows are written. Refetches are
 * debounced: a level of twenty nodes finishing together is one request.
 */
export function useRunTrace(
  workflowId: string,
  runId: string | null,
  version: string
): TraceState {
  const [state, setState] = useState<TraceState>({ status: "idle" })
  const request = useRef(0)
  const loadedRunId = useRef<string | null>(null)

  useEffect(() => {
    if (!runId) {
      loadedRunId.current = null
      return
    }

    // A different run starts clean; the same run keeps showing its last trace
    // while the refresh is in flight, so nothing flickers on every node tick.
    const sameRun = loadedRunId.current === runId
    const delay = sameRun ? TRACE_REFRESH_DEBOUNCE_MS : 0
    const id = ++request.current

    const timer = setTimeout(() => {
      if (!sameRun) setState({ status: "loading" })
      void getRunTraceAction({ workflowId, runId }).then((result) => {
        if (id !== request.current) return
        loadedRunId.current = runId
        setState((prev) =>
          result.ok
            ? { status: "ready", trace: result.data }
            : {
                status: "error",
                error: result.error,
                trace: "trace" in prev ? prev.trace : undefined,
              }
        )
      })
    }, delay)

    return () => clearTimeout(timer)
  }, [workflowId, runId, version])

  return runId ? state : { status: "idle" }
}
