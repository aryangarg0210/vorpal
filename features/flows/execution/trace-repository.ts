/**
 * Persistence for runs and their per-node trace.
 *
 * Two things shape every function here.
 *
 * **Writes are batched by level, not by node.** The orchestrator holds the whole
 * level's outcome before it moves on, so writing twenty rows takes one statement
 * rather than twenty. At the traffic this is built for, per-node writes would put
 * the database on the critical path of every step of every run.
 *
 * **`db.batch` rather than `db.transaction`.** The neon-http driver has no
 * interactive transactions — `transaction()` exists on the type and throws at
 * runtime. `batch` sends the statements in one round trip and applies them
 * atomically, which is what these call sites actually need.
 */

import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm"

import { db } from "@/lib/db"
import {
  workflowGraphSnapshots,
  workflowNodeRuns,
  workflowRuns,
} from "@/lib/db/schema"

import type { NodeRunState, PortId, PortValue } from "../nodes/registries"
import type { CanonicalGraph } from "./snapshot"
import type { InputSource, OutputDestination } from "./values"

/**
 * Ceiling on any single JSON value written into the trace.
 *
 * A node that returns a megabyte of text should not write a megabyte to Postgres
 * on every run to record that it did. The untruncated payload stays on the child
 * Trigger.dev run (linked by `triggerRunId`) only for that plan's log retention —
 * one day on the free plan — so values over this size are not recoverable after
 * that. Measured in UTF-16 code units, which approximates bytes for this cap.
 */
const MAX_TRACE_VALUE_BYTES = 8 * 1024

/**
 * Replaces anything oversized with a marker the drawer can render as
 * "truncated, open the run to see it all".
 *
 * Applied per port rather than to the whole map, so one enormous output does not
 * cost the reader the ten small ones beside it.
 */
export function truncateForTrace(
  values: Record<PortId, PortValue> | undefined
): Record<PortId, unknown> | null {
  if (!values) return null

  const trimmed: Record<PortId, unknown> = {}
  for (const [portId, value] of Object.entries(values)) {
    const encoded = JSON.stringify(value) ?? "null"
    trimmed[portId] =
      encoded.length > MAX_TRACE_VALUE_BYTES
        ? { __truncated: true, bytes: encoded.length }
        : value
  }
  return trimmed
}

/**
 * USD to integer micro-USD.
 *
 * Rounded rather than truncated so a long tail of sub-micro charges does not
 * systematically under-report a tenant's bill. A tenth of a cent is 1,000 micros,
 * so nothing anyone charges for is lost in the conversion.
 */
function toMicros(usd: number | undefined): number | undefined {
  if (usd === undefined || !Number.isFinite(usd)) return undefined
  return Math.round(usd * 1_000_000)
}

/* -------------------------------------------------------------------------- */
/* Snapshots                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Stores the graph if this exact content has not been seen before.
 *
 * `onConflictDoNothing` rather than a read-then-write: the hash is the primary
 * key, the row is immutable, and two runs of the same workflow starting at once
 * would otherwise race on the read and have one of them fail the insert.
 */
export async function ensureGraphSnapshot(
  hash: string,
  graph: CanonicalGraph
): Promise<void> {
  await db
    .insert(workflowGraphSnapshots)
    .values({ hash, graph })
    .onConflictDoNothing({ target: workflowGraphSnapshots.hash })
}

export async function getGraphSnapshot(
  hash: string
): Promise<CanonicalGraph | null> {
  const [row] = await db
    .select({ graph: workflowGraphSnapshots.graph })
    .from(workflowGraphSnapshots)
    .where(eq(workflowGraphSnapshots.hash, hash))
    .limit(1)

  return (row?.graph as CanonicalGraph | undefined) ?? null
}

/* -------------------------------------------------------------------------- */
/* Runs                                                                       */
/* -------------------------------------------------------------------------- */

export async function createRun(input: {
  orgId: string
  workflowId: string
  userId?: string
  graphHash: string
  values?: Record<string, PortValue>
}): Promise<{ id: string; createdAt: Date }> {
  const [row] = await db
    .insert(workflowRuns)
    .values({
      orgId: input.orgId,
      workflowId: input.workflowId,
      userId: input.userId,
      graphHash: input.graphHash,
      input: truncateForTrace(input.values),
      status: "queued",
    })
    .returning({ id: workflowRuns.id, createdAt: workflowRuns.createdAt })

  return row
}

/** Records which Trigger.dev run is orchestrating, once it has been triggered. */
export async function attachTriggerRun(
  runId: string,
  triggerRunId: string
): Promise<void> {
  await db
    .update(workflowRuns)
    .set({ triggerRunId })
    .where(eq(workflowRuns.id, runId))
}

/**
 * A live run of one workflow, looked up by its orchestrator's Trigger.dev id.
 *
 * Scoped by org and workflow as well as the id, because the id arrives from the
 * browser: a run belonging to anyone else is simply not found.
 */
export async function findLiveRunByTriggerId(input: {
  triggerRunId: string
  orgId: string
  workflowId: string
}): Promise<{ id: string; createdAt: Date } | undefined> {
  const [row] = await db
    .select({ id: workflowRuns.id, createdAt: workflowRuns.createdAt })
    .from(workflowRuns)
    .where(
      and(
        eq(workflowRuns.triggerRunId, input.triggerRunId),
        eq(workflowRuns.orgId, input.orgId),
        eq(workflowRuns.workflowId, input.workflowId),
        isLive
      )
    )
  return row
}

/**
 * Statuses a run can still leave. Every lifecycle write is guarded by one of
 * these, so the orchestrator, its `onFailure` hook and the stale-run sweep can
 * race without a late writer overwriting an outcome another already recorded.
 */
const isLive = sql`${workflowRuns.status} in ('queued', 'running')`

export async function markRunStarted(runId: string): Promise<void> {
  await db
    .update(workflowRuns)
    .set({ status: "running", startedAt: new Date() })
    .where(and(eq(workflowRuns.id, runId), eq(workflowRuns.status, "queued")))
}

export async function finishRun(input: {
  runId: string
  status: "succeeded" | "failed" | "canceled"
  output?: Record<PortId, PortValue>
  error?: string
  /** The run row's `created_at`. Bounds the node-run rollup; see `nodeRunsSince`. */
  since: Date
}): Promise<void> {
  const finishedAt = new Date()

  await db
    .update(workflowRuns)
    .set({
      status: input.status,
      output: truncateForTrace(input.output),
      error: input.error?.slice(0, 4000),
      finishedAt,
      // Computed in SQL from the row's own `started_at` rather than in the
      // worker: the worker's clock is not the database's, and a run that
      // straddles a deploy may be finished by a different process than started
      // it.
      durationMs: sql`extract(epoch from (${finishedAt.toISOString()}::timestamptz - coalesce(${workflowRuns.startedAt}, ${workflowRuns.createdAt}))) * 1000`,
      // Rolled up from the children, so nothing has to keep a running total in
      // memory across a run that may last an hour. Integer micros, so this is an
      // integer sum rather than the `numeric` arithmetic it used to be.
      costUsdMicros: sql`(select sum(${workflowNodeRuns.costUsdMicros}) from ${workflowNodeRuns} where ${workflowNodeRuns.runId} = ${input.runId} and ${workflowNodeRuns.createdAt} >= ${input.since.toISOString()}::timestamptz)`,
    })
    .where(and(eq(workflowRuns.id, input.runId), isLive))
}

/**
 * An org's live runs and its runs in the last day, in one round trip.
 *
 * The time bound goes first so `workflow_runs_org_created_at_idx` serves both
 * counts; live runs older than a day are a subset the stale-run sweep closes.
 */
export async function countOrgRuns(
  orgId: string
): Promise<{ live: number; lastDay: number }> {
  const [row] = await db
    .select({
      live: sql<number>`count(*) filter (where ${isLive})::int`,
      lastDay: sql<number>`count(*)::int`,
    })
    .from(workflowRuns)
    .where(
      and(
        eq(workflowRuns.orgId, orgId),
        sql`${workflowRuns.createdAt} > now() - interval '1 day'`
      )
    )

  return { live: row?.live ?? 0, lastDay: row?.lastDay ?? 0 }
}

/** Trigger.dev ids of a workflow's queued or running runs. */
export async function listLiveTriggerRunIds(
  orgId: string,
  workflowId: string
): Promise<string[]> {
  // Both columns, in index order, so `workflow_runs_live_idx` serves it.
  const rows = await db
    .select({ triggerRunId: workflowRuns.triggerRunId })
    .from(workflowRuns)
    .where(
      and(
        eq(workflowRuns.orgId, orgId),
        eq(workflowRuns.workflowId, workflowId),
        isLive
      )
    )

  return rows.flatMap((row) => (row.triggerRunId ? [row.triggerRunId] : []))
}

export type StaleRun = {
  id: string
  triggerRunId: string | null
  createdAt: Date
}

/**
 * A random sample of runs still marked live that were created before
 * `createdBefore`. Served by the partial `workflow_runs_live_idx`, which holds
 * only live rows, so the cost tracks the handful in flight rather than the
 * table.
 *
 * Random rather than oldest-first: the sweep skips rows whose run is genuinely
 * still going, and with a fixed order enough long runs at the head would hide
 * every dead row behind them forever.
 */
export async function listStaleRuns(
  createdBefore: Date,
  limit: number
): Promise<StaleRun[]> {
  return db
    .select({
      id: workflowRuns.id,
      triggerRunId: workflowRuns.triggerRunId,
      createdAt: workflowRuns.createdAt,
    })
    .from(workflowRuns)
    .where(and(isLive, lt(workflowRuns.createdAt, createdBefore)))
    .orderBy(sql`random()`)
    .limit(limit)
}

/* -------------------------------------------------------------------------- */
/* Node runs                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Every read or write of `workflow_node_runs` below takes `since`: the owning
 * run row's `created_at`.
 *
 * The table is partitioned by day on `created_at`, and a filter on `id` or
 * `run_id` alone cannot tell Postgres which partition holds the row, so it
 * probes every one of them — fourteen or more index lookups where one would
 * do. A node row is always inserted after its run row, by the same database
 * clock, so `created_at >= since` is exact rather than a guess, and it is what
 * lets the planner skip every older partition.
 */
const nodeRunsSince = (since: Date) => gte(workflowNodeRuns.createdAt, since)

export type NodeRunSeed = {
  runId: string
  /** Denormalized onto every row so tenant-scoped queries need no join. */
  orgId: string
  nodeId: string
  nodeType: string
  variantId?: string
  level: number
  itemIndex?: number
  itemCount?: number
  state: NodeRunState
}

/**
 * Creates the trace rows for a whole level at once.
 *
 * Seeded before dispatch rather than after, so a run drawer opened while the
 * level is in flight shows every step it is waiting on instead of an empty list
 * that fills in as results arrive.
 */
/** Rows per insert statement. */
const INSERT_CHUNK = 1_000

/** Update statements per batched round trip. */
const UPDATE_CHUNK = 100

function chunk<T>(items: readonly T[], size: number): T[][] {
  const parts: T[][] = []
  for (let offset = 0; offset < items.length; offset += size) {
    parts.push(items.slice(offset, offset + size))
  }
  return parts
}

export async function insertNodeRuns(
  seeds: readonly NodeRunSeed[]
): Promise<Map<string, string>> {
  if (seeds.length === 0) return new Map()

  // Chunked into one batched round trip. Postgres caps a statement at 65,535
  // bind parameters, and nine columns a row reaches that near 7,000 rows.
  const statements = chunk(seeds, INSERT_CHUNK).map((part) =>
    db
      .insert(workflowNodeRuns)
      .values(
        part.map((seed) => ({
          runId: seed.runId,
          orgId: seed.orgId,
          nodeId: seed.nodeId,
          nodeType: seed.nodeType,
          variantId: seed.variantId,
          level: seed.level,
          itemIndex: seed.itemIndex,
          itemCount: seed.itemCount,
          state: seed.state,
        }))
      )
      .returning({
        id: workflowNodeRuns.id,
        nodeId: workflowNodeRuns.nodeId,
        itemIndex: workflowNodeRuns.itemIndex,
      })
  )
  const rows = (
    await db.batch(
      statements as [(typeof statements)[number], ...typeof statements]
    )
  ).flat()

  // Keyed by node and item, because a fan-out gives one node several rows and
  // the caller needs to address them individually to report each item's result.
  return new Map(
    rows.map((row) => [traceKey(row.nodeId, row.itemIndex), row.id])
  )
}

/** Addresses one trace row within a run: a node, and its item if it fanned out. */
export function traceKey(nodeId: string, itemIndex: number | null | undefined) {
  return itemIndex === null || itemIndex === undefined
    ? nodeId
    : `${nodeId}#${itemIndex}`
}

export type NodeRunUpdate = {
  id: string
  state: NodeRunState
  triggerRunId?: string
  attempt?: number
  inputs?: Record<PortId, PortValue>
  inputSources?: Record<PortId, InputSource>
  outputs?: Record<PortId, PortValue>
  outputDestinations?: Record<PortId, OutputDestination[]>
  error?: string
  /** In USD, as the provider reports it. Stored as integer micro-USD. */
  costUsd?: number
  startedAt?: Date
  finishedAt?: Date
  durationMs?: number
}

/**
 * Applies a level's outcomes in one round trip.
 *
 * One statement per row rather than a single `update ... from (values ...)`:
 * the rows genuinely differ field by field — some carry outputs, some an error,
 * some neither — and `batch` already collapses them into one trip, so the
 * hand-written form would trade readability for nothing.
 */
export async function updateNodeRuns(
  updates: readonly NodeRunUpdate[],
  since: Date
): Promise<void> {
  if (updates.length === 0) return

  const statements = updates.map((update) =>
    db
      .update(workflowNodeRuns)
      .set({
        state: update.state,
        triggerRunId: update.triggerRunId,
        attempt: update.attempt,
        inputs: truncateForTrace(update.inputs),
        inputSources: update.inputSources ?? null,
        outputs: truncateForTrace(update.outputs),
        outputDestinations: update.outputDestinations ?? null,
        error: update.error?.slice(0, 4000),
        costUsdMicros: toMicros(update.costUsd),
        startedAt: update.startedAt,
        finishedAt: update.finishedAt,
        durationMs: update.durationMs,
      })
      .where(and(eq(workflowNodeRuns.id, update.id), nodeRunsSince(since)))
  )

  // Sent in chunks: each row can carry several truncated JSON values, and one
  // HTTP request holding a whole 500-item level would be tens of megabytes.
  // `db.batch` is typed as a non-empty tuple, which `chunk` guarantees but the
  // compiler cannot see through an array `map`.
  for (const part of chunk(statements, UPDATE_CHUNK)) {
    await db.batch(part as [(typeof part)[number], ...typeof part])
  }
}

/**
 * Marks every still-unfinished row of a run as stopped.
 *
 * The tidy-up path for a cancelled or crashed run: without it, a run that dies
 * mid-level leaves rows sitting in `queued` forever, and a drawer showing a
 * permanent spinner is worse than one showing a stop.
 */
export async function stopPendingNodeRuns(
  runId: string,
  since: Date
): Promise<void> {
  await db
    .update(workflowNodeRuns)
    .set({ state: "stopped", finishedAt: new Date() })
    .where(
      and(
        eq(workflowNodeRuns.runId, runId),
        nodeRunsSince(since),
        sql`${workflowNodeRuns.state} in ('queued', 'running')`
      )
    )
}

/** The full trace for one run, in the order the drawer renders it. */
export async function getNodeRuns(runId: string, since: Date) {
  return db
    .select()
    .from(workflowNodeRuns)
    .where(and(eq(workflowNodeRuns.runId, runId), nodeRunsSince(since)))
    .orderBy(workflowNodeRuns.level, workflowNodeRuns.nodeId)
}

export async function getRunsByIds(runIds: readonly string[]) {
  if (runIds.length === 0) return []
  return db.select().from(workflowRuns).where(inArray(workflowRuns.id, runIds))
}

/** How far back a re-run looks for reusable outputs; also bounds the partitions scanned. */
const REUSE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000

export type ReusableOutputs = {
  nodeId: string
  outputs: Record<PortId, unknown> | null
  itemCount: number | null
}

export async function latestNodeOutputs(input: {
  orgId: string
  workflowId: string
  nodeIds: readonly string[]
}): Promise<ReusableOutputs[]> {
  if (input.nodeIds.length === 0) return []
  const since = new Date(Date.now() - REUSE_WINDOW_MS)

  return db
    .selectDistinctOn([workflowNodeRuns.nodeId], {
      nodeId: workflowNodeRuns.nodeId,
      outputs: sql<Record<PortId, unknown> | null>`${workflowNodeRuns.outputs}`,
      itemCount: workflowNodeRuns.itemCount,
    })
    .from(workflowNodeRuns)
    .innerJoin(workflowRuns, eq(workflowRuns.id, workflowNodeRuns.runId))
    .where(
      and(
        eq(workflowNodeRuns.orgId, input.orgId),
        eq(workflowRuns.workflowId, input.workflowId),
        inArray(workflowNodeRuns.nodeId, [...input.nodeIds]),
        eq(workflowNodeRuns.state, "succeeded"),
        nodeRunsSince(since)
      )
    )
    .orderBy(workflowNodeRuns.nodeId, desc(workflowNodeRuns.createdAt))
}
