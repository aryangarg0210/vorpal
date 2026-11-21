import { formatDistanceToNowStrict } from "date-fns"

import type { RunStatus } from "../../history/types"

/**
 * Formatting shared by every run view, so "1.2s" in the live panel and "1.2s"
 * in history are produced by the same function and cannot drift apart.
 */

/** 372ms · 10.5s · 2m 03s · 1h 04m */
export function formatDuration(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return null
  }
  if (ms < 1_000) return `${Math.round(ms)}ms`
  if (ms < 60_000) {
    const seconds = ms / 1_000
    return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}s`
  }
  const totalSeconds = Math.round(ms / 1_000)
  const hours = Math.floor(totalSeconds / 3_600)
  const minutes = Math.floor((totalSeconds % 3_600) / 60)
  const seconds = totalSeconds % 60
  return hours > 0
    ? `${hours}h ${String(minutes).padStart(2, "0")}m`
    : `${minutes}m ${String(seconds).padStart(2, "0")}s`
}

/**
 * Integer micro-USD to dollars. Model calls cost fractions of a cent, so small
 * amounts keep enough precision to be distinguishable from zero.
 */
export function formatCost(micros: number | null | undefined): string | null {
  if (micros === null || micros === undefined || micros <= 0) return null
  const usd = micros / 1_000_000
  if (usd < 0.0001) return "<$0.0001"
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  return `$${usd.toFixed(2)}`
}

/** "3m ago", or "just now" inside the first few seconds. */
export function formatRelative(date: Date | string): string {
  const value = typeof date === "string" ? new Date(date) : date
  if (Date.now() - value.getTime() < 5_000) return "just now"
  return `${formatDistanceToNowStrict(value)} ago`
}

/** Absolute timestamp for a tooltip: "Oct 12, 2026, 8:21:14 PM". */
export function formatTimestamp(date: Date | string): string {
  return new Date(date).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  })
}

/** "12.4 KB" */
export function formatBytes(bytes: number): string {
  if (bytes < 1_024) return `${bytes} B`
  if (bytes < 1_024 * 1_024) return `${(bytes / 1_024).toFixed(1)} KB`
  return `${(bytes / (1_024 * 1_024)).toFixed(1)} MB`
}

export type RunStatusSpec = {
  label: string
  /** Dot and accent colour; literal so it matches the canvas glow tokens. */
  color: string
  live: boolean
}

/**
 * The run-level vocabulary. Colours mirror `NODE_RUN_STATE_SPECS`, so a failed
 * run and a failed node read as the same red.
 */
export const RUN_STATUS_SPECS: Readonly<Record<RunStatus, RunStatusSpec>> = {
  queued: { label: "Queued", color: "#a1a1aa", live: true },
  running: { label: "Running", color: "#3b82f6", live: true },
  succeeded: { label: "Succeeded", color: "#22c55e", live: false },
  failed: { label: "Failed", color: "#ef4444", live: false },
  canceled: { label: "Canceled", color: "#f59e0b", live: false },
}
