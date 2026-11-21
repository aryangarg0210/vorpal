/**
 * What the run history panel reads, as plain serializable shapes.
 *
 * This file is imported by Client Components, so it holds types only: nothing
 * here may pull in the database, the Trigger.dev SDK or the node registry's
 * server half. The repository derives its row types from the Drizzle schema;
 * these are the narrower views that actually cross the wire.
 */

import type { workflowNodeRuns, workflowRuns } from "@/lib/db/schema"

type RunRow = typeof workflowRuns.$inferSelect
type NodeRunRow = typeof workflowNodeRuns.$inferSelect

export type RunStatus = RunRow["status"]

/** Who pressed Run, resolved against the org's members. */
export type RunActor = { name: string; avatar?: string }

/** One row of the history list. No `input`/`output`: a list never shows them. */
export type RunSummary = Pick<
  RunRow,
  | "id"
  | "status"
  | "triggerRunId"
  | "error"
  | "costUsdMicros"
  | "durationMs"
  | "createdAt"
  | "startedAt"
  | "finishedAt"
> & {
  /** Null for a run started by a schedule or the API, or by a former member. */
  actor: RunActor | null
}

export type RunHistoryPage = {
  items: RunSummary[]
  nextCursor: string | null
}

/**
 * One execution of one node. A node that fanned out has one of these per item,
 * which is why a step holds a list rather than a single result.
 */
export type NodeExecution = Pick<
  NodeRunRow,
  | "id"
  | "state"
  | "itemIndex"
  | "itemCount"
  | "attempt"
  | "error"
  | "costUsdMicros"
  | "durationMs"
  | "startedAt"
  | "finishedAt"
  | "triggerRunId"
> & {
  /** Truncated per port by the trace writer; see `TruncatedValue`. */
  inputs: Record<string, unknown> | null
  outputs: Record<string, unknown> | null
}

/** A node in the run, with everything it did. */
export type RunTraceStep = {
  nodeId: string
  nodeType: string
  /** As the node was named when the run started, not as it is named now. */
  label: string
  /** Registry icon key, or undefined for a node type no longer installed. */
  icon?: string
  level: number
  /**
   * Port id → label as the node had them when it ran. Values are stored by
   * port id (`field_1`), which means nothing to a person reading the trace.
   */
  portLabels: Record<string, string>
  executions: NodeExecution[]
}

export type RunTrace = {
  run: RunSummary & {
    input: Record<string, unknown> | null
    output: Record<string, unknown> | null
  }
  steps: RunTraceStep[]
}

/** The marker `truncateForTrace` leaves in place of an oversized value. */
export type TruncatedValue = { __truncated: true; bytes: number }

export function isTruncatedValue(value: unknown): value is TruncatedValue {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { __truncated?: unknown }).__truncated === true
  )
}
