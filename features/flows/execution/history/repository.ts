/**
 * Reads behind the run history panel.
 *
 * Every query here is tenant-scoped by `org_id` *and* `workflow_id`, because
 * both ids arrive from the browser. A run that belongs to anyone else is simply
 * not found.
 *
 * Column lists are explicit rather than `select()`: a run row carries the
 * Request input and the Response output as jsonb, and a history list that
 * never shows them should not pay to ship them over the wire on every page.
 */

import { and, asc, eq, gte, sql } from "drizzle-orm"

import { db } from "@/lib/db"
import { workflowNodeRuns, workflowRuns } from "@/lib/db/schema"

import type { RunCursor } from "./cursor"

const summaryColumns = {
  id: workflowRuns.id,
  status: workflowRuns.status,
  userId: workflowRuns.userId,
  triggerRunId: workflowRuns.triggerRunId,
  error: workflowRuns.error,
  costUsdMicros: workflowRuns.costUsdMicros,
  durationMs: workflowRuns.durationMs,
  createdAt: workflowRuns.createdAt,
  startedAt: workflowRuns.startedAt,
  finishedAt: workflowRuns.finishedAt,
}

/**
 * One page of a workflow's runs, newest first, plus one extra row that only
 * says whether another page exists.
 *
 * Keyset rather than offset: the predicate and the order both match
 * `workflow_runs_workflow_created_at_idx` (`workflow_id, created_at desc,
 * id desc`), so page fifty is the same single range scan as page one.
 */
export async function listWorkflowRuns(params: {
  orgId: string
  workflowId: string
  cursor: RunCursor | null
  limit: number
}) {
  return db
    .select({
      ...summaryColumns,
      // Microsecond-exact text form, for the next cursor. See `RunCursor`.
      cursorKey: sql<string>`${workflowRuns.createdAt}::text`,
    })
    .from(workflowRuns)
    .where(
      and(
        eq(workflowRuns.workflowId, params.workflowId),
        eq(workflowRuns.orgId, params.orgId),
        params.cursor
          ? sql`(${workflowRuns.createdAt}, ${workflowRuns.id}) < (${params.cursor.createdAt}::timestamptz, ${params.cursor.id}::uuid)`
          : undefined
      )
    )
    .orderBy(sql`${workflowRuns.createdAt} desc`, sql`${workflowRuns.id} desc`)
    .limit(params.limit + 1)
}

/** One run with its input, output and frozen graph hash. */
export async function findWorkflowRun(params: {
  orgId: string
  workflowId: string
  runId: string
}) {
  const [row] = await db
    .select({
      ...summaryColumns,
      graphHash: workflowRuns.graphHash,
      input: workflowRuns.input,
      output: workflowRuns.output,
    })
    .from(workflowRuns)
    .where(
      and(
        eq(workflowRuns.id, params.runId),
        eq(workflowRuns.orgId, params.orgId),
        eq(workflowRuns.workflowId, params.workflowId)
      )
    )
    .limit(1)

  return row
}

/**
 * Every node execution of one run, in the order the panel lists them.
 *
 * `since` is the run row's `created_at`. The table is partitioned by day on
 * `created_at` and a node row is always written after its run row, so the
 * bound is exact — and it is what lets Postgres prune every older partition
 * instead of probing each one. Callers get `since` from `findWorkflowRun`,
 * which is also the tenant check: there is no path to these rows that skips it.
 */
export async function listRunNodeExecutions(runId: string, since: Date) {
  return (
    db
      .select({
        id: workflowNodeRuns.id,
        nodeId: workflowNodeRuns.nodeId,
        nodeType: workflowNodeRuns.nodeType,
        level: workflowNodeRuns.level,
        state: workflowNodeRuns.state,
        itemIndex: workflowNodeRuns.itemIndex,
        itemCount: workflowNodeRuns.itemCount,
        attempt: workflowNodeRuns.attempt,
        inputs: workflowNodeRuns.inputs,
        outputs: workflowNodeRuns.outputs,
        error: workflowNodeRuns.error,
        costUsdMicros: workflowNodeRuns.costUsdMicros,
        durationMs: workflowNodeRuns.durationMs,
        startedAt: workflowNodeRuns.startedAt,
        finishedAt: workflowNodeRuns.finishedAt,
        triggerRunId: workflowNodeRuns.triggerRunId,
      })
      .from(workflowNodeRuns)
      .where(
        and(
          eq(workflowNodeRuns.runId, runId),
          gte(workflowNodeRuns.createdAt, since)
        )
      )
      // Matches `workflow_node_runs_run_level_idx`, then items in fan-out order.
      .orderBy(
        asc(workflowNodeRuns.level),
        asc(workflowNodeRuns.nodeId),
        sql`${workflowNodeRuns.itemIndex} asc nulls first`
      )
  )
}

/**
 * The Trigger.dev run behind one node execution, for fetching a value the
 * trace truncated.
 *
 * Scoped to a run the caller has already resolved through `findWorkflowRun`,
 * which is the tenant check — a row id from the browser alone never reaches
 * Trigger.dev.
 */
export async function findNodeRunTriggerId(params: {
  runId: string
  since: Date
  nodeRunId: string
}): Promise<string | null | undefined> {
  const [row] = await db
    .select({ triggerRunId: workflowNodeRuns.triggerRunId })
    .from(workflowNodeRuns)
    .where(
      and(
        eq(workflowNodeRuns.id, params.nodeRunId),
        eq(workflowNodeRuns.runId, params.runId),
        gte(workflowNodeRuns.createdAt, params.since)
      )
    )
    .limit(1)

  return row ? row.triggerRunId : undefined
}
