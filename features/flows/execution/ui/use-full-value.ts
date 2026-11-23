"use client"

import { useEffect, useState } from "react"

import { getNodeRunValueAction } from "../actions"
import { isTruncatedValue } from "../history/types"
import type { NodeValueSource } from "../node-values"
import { useRunsWorkflowId } from "./run-provider"

/**
 * A run value as a node can display it, with anything the trace truncated
 * fetched back in full.
 *
 * The trace keeps a few kilobytes per value; a model's reply is routinely
 * more. A truncated value is fetched once from the run that produced it and
 * kept for the session — a run's values never change, so a node scrolled out
 * of view and back does not ask twice.
 */

export type FullValue =
  | { status: "ready"; value: unknown }
  | { status: "loading" }
  | { status: "error"; error: string }

type Side = "inputs" | "outputs"

type Result = { ok: true; value: unknown } | { ok: false; error: string }

const cache = new Map<string, Promise<Result>>()

function keyOf(source: NodeValueSource, side: Side, portId: string) {
  return `${source.runId}:${source.nodeRunId}:${side}:${portId}`
}

function fetchFull(
  workflowId: string,
  source: NodeValueSource,
  side: Side,
  portId: string
): Promise<Result> {
  const key = keyOf(source, side, portId)
  let pending = cache.get(key)
  if (!pending) {
    pending = getNodeRunValueAction({ workflowId, ...source, side, portId })
      .then((result): Result =>
        result.ok
          ? { ok: true, value: result.data }
          : { ok: false, error: result.error }
      )
      .catch(() => ({ ok: false, error: "Could not load the full value." }))
    cache.set(key, pending)
    // A failure is not cached: retention or a network blip may be transient.
    void pending.then((result) => {
      if (!result.ok) cache.delete(key)
    })
  }
  return pending
}

/** Truncated slots of a value: the value itself, or entries of a fan-out list. */
function truncatedSlots(
  value: unknown,
  sources: readonly NodeValueSource[]
): { index: number; source: NodeValueSource }[] {
  if (isTruncatedValue(value) && sources[0]) {
    return [{ index: -1, source: sources[0] }]
  }
  if (!Array.isArray(value)) return []
  return value.flatMap((entry, index) =>
    isTruncatedValue(entry) && sources[index]
      ? [{ index, source: sources[index] }]
      : []
  )
}

export function useFullValue(
  value: unknown,
  sources: readonly NodeValueSource[] | undefined,
  side: Side,
  portId: string
): FullValue {
  const workflowId = useRunsWorkflowId()
  const slots = truncatedSlots(value, sources ?? [])
  const slotsKey = slots
    .map((slot) => keyOf(slot.source, side, portId))
    .join("|")

  const [resolved, setResolved] = useState<{
    key: string
    value: FullValue
  } | null>(null)

  useEffect(() => {
    if (!workflowId || slots.length === 0) return
    let cancelled = false

    void Promise.all(
      slots.map((slot) => fetchFull(workflowId, slot.source, side, portId))
    ).then((results) => {
      if (cancelled) return
      const failed = results.find((result) => !result.ok)
      if (failed && !failed.ok) {
        setResolved({
          key: slotsKey,
          value: { status: "error", error: failed.error },
        })
        return
      }

      let full: unknown = value
      if (slots[0]?.index === -1) {
        full = results[0].ok ? results[0].value : null
      } else if (Array.isArray(value)) {
        const copy = [...value]
        slots.forEach((slot, i) => {
          const result = results[i]
          copy[slot.index] = result.ok ? result.value : null
        })
        full = copy
      }
      setResolved({ key: slotsKey, value: { status: "ready", value: full } })
    })

    return () => {
      cancelled = true
    }
    // `slotsKey` stands for `slots`, `value` and `sources`: it changes exactly
    // when what needs fetching does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflowId, slotsKey, side, portId])

  if (slots.length === 0) return { status: "ready", value }
  if (!workflowId) {
    return { status: "error", error: "The full value is not available here." }
  }
  if (resolved?.key === slotsKey) return resolved.value
  return { status: "loading" }
}
