import { desc, relations, sql } from "drizzle-orm"
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  primaryKey,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { NODE_RUN_STATES } from "@/features/flows/nodes/registries"

export const workflows = pgTable(
  "workflows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id"),
    userId: text("user_id"),
    name: text("name").notNull(),
    isSystem: boolean("is_system").notNull().default(false),
    thumbnailUrl: text("thumbnail_url"),
    graph: jsonb("graph").notNull().default({ nodes: [], edges: [] }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    editedAt: timestamp("edited_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * Set by a delete; the row and everything hanging off it are removed later
     * by the `maintenance.purge-workflows` schedule. A hard delete cascades
     * through every run and node run the workflow ever had, which does not
     * belong inside a request.
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    // The org list query in full: filter on org_id, exclude templates, order by
    // (edited_at desc, id desc). `id` is the keyset tiebreaker, and the partial
    // predicate keeps template rows out of the index entirely so the row-wise
    // cursor comparison resolves to one range scan.
    index("workflows_org_id_edited_at_idx")
      .on(table.orgId, desc(table.editedAt), desc(table.id))
      .where(sql`${table.isSystem} = false and ${table.deletedAt} is null`),
    // What the purge schedule scans. Partial, so it holds only the handful of
    // rows waiting to be purged rather than every workflow.
    index("workflows_deleted_at_idx")
      .on(table.deletedAt)
      .where(sql`${table.deletedAt} is not null`),
    index("workflows_is_system_edited_at_idx").on(
      table.isSystem,
      desc(table.editedAt)
    ),
  ]
)

/* -------------------------------------------------------------------------- */
/* Runs                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * These three tables are the high-volume ones, and they are shaped for it.
 *
 * The arithmetic that drives every decision below: a million registered users at
 * a ten-percent daily-active rate, ten runs each, ten nodes a run, is on the
 * order of a million runs and ten million node rows *per day* — billions of rows
 * a year. Three consequences, each of which is expensive to retrofit and cheap
 * to get right now:
 *
 *   **Time-ordered primary keys.** `uuidv7()` rather than `gen_random_uuid()`.
 *   A v4 key lands on a random leaf of the B-tree, so at ten million inserts a
 *   day the index's hot set is the entire index and almost every insert dirties
 *   a cold page. v7 embeds a timestamp in its high bits, so inserts land at the
 *   right-hand edge: a fraction of the WAL, and a cache that actually works.
 *   Postgres 18 has it built in.
 *
 *   **Money as integers.** Micro-USD in an `integer`/`bigint`, not `numeric`.
 *   Cost is summed across millions of rows for per-tenant billing; `numeric` is
 *   variable-length and arithmetic on it is several times slower. Micro-USD is
 *   exact, and an `integer` still reaches ~$2,147 for a single node run.
 *
 *   **Retention has to be a drop, not a delete.** Deleting a month of node rows
 *   is a multi-hour statement that leaves the table bloated. `workflow_node_runs`
 *   is range-partitioned by day on `created_at` from its first migration, and
 *   pg_partman creates partitions ahead and drops expired ones — see the
 *   `node_runs_partman` migration and `trigger/maintenance/partitions.ts`.
 */

/**
 * The graph a run executed, stored once per distinct graph rather than once per
 * run.
 *
 * A trace is only trustworthy if it says what actually ran, and the canvas keeps
 * moving while runs are in flight — so a run cannot just point at
 * `workflows.graph`. Copying the graph onto every run row is the obvious fix and
 * the wrong one: a twenty-node graph is tens of kilobytes, and a workflow run
 * repeatedly between edits would store the same bytes hundreds of times.
 *
 * Keying by content hash collapses all of those onto one row. Runs of an
 * unedited workflow share a snapshot; an edit makes a new one; nothing is ever
 * updated in place, so a hash always means exactly one graph.
 *
 * Rows are immutable and shared, so nothing cascades into them. They outlive the
 * runs that reference them and are reclaimed by a sweep, not by a delete.
 */
export const workflowGraphSnapshots = pgTable("workflow_graph_snapshots", {
  /** Lowercase hex SHA-256 over the canonicalized graph. */
  hash: text("hash").primaryKey(),
  graph: jsonb("graph").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
})

export const workflowRunStatusEnum = pgEnum("workflow_run_status", [
  "queued",
  "running",
  "succeeded",
  "failed",
  "canceled",
])

/**
 * Mirrors `NODE_RUN_STATES` from the node registry rather than restating it.
 *
 * The canvas paints from that list and the executor reports into it; a second,
 * hand-kept copy here is how the database ends up able to hold a state the UI
 * cannot render. Adding a state there is a migration here, which is correct —
 * the column genuinely has to change.
 */
export const nodeRunStateEnum = pgEnum("node_run_state", NODE_RUN_STATES)

export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: text("org_id").notNull(),
    workflowId: uuid("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    /** Who pressed Run. Null for a run started by a schedule or the API. */
    userId: text("user_id"),
    status: workflowRunStatusEnum("status").notNull().default("queued"),
    /** The exact graph this run executed. See the snapshot table above. */
    graphHash: text("graph_hash")
      .notNull()
      .references(() => workflowGraphSnapshots.hash),
    /**
     * The orchestrating Trigger.dev run, for deep-linking into its dashboard and
     * for cancelling. Unique so a webhook can find its row by run id alone.
     */
    triggerRunId: text("trigger_run_id"),
    /** Values supplied to the Request node's fields. */
    input: jsonb("input"),
    /** Values collected by the Response node, once the run succeeds. */
    output: jsonb("output"),
    /** Already scrubbed of anything provider-internal before it lands here. */
    error: text("error"),
    /**
     * Micro-USD, summed from the node runs. `bigint` rather than `integer`
     * because this is a total over a whole graph, and a long video pipeline can
     * outrun the ~$2,147 an `integer` of micros reaches.
     */
    costUsdMicros: bigint("cost_usd_micros", { mode: "number" }),
    /** Denormalized from the timestamps so a list query does not compute it. */
    durationMs: integer("duration_ms"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    // The run-history panel under one workflow's canvas: newest first, with `id`
    // as the keyset tiebreaker so paging is one range scan rather than an offset.
    //
    // `workflow_id` leads rather than `org_id`, which also makes this the index
    // the `on delete cascade` from `workflows` uses. Postgres does not index a
    // referencing column for you, and without one a deleted workflow means a
    // sequential scan of every run in the table. A uuid is selective enough on
    // its own that putting `org_id` first bought nothing but that hazard; the
    // tenant predicate is applied to the handful of rows this already narrows to.
    index("workflow_runs_workflow_created_at_idx").on(
      table.workflowId,
      desc(table.createdAt),
      desc(table.id)
    ),
    // The other referencing column. Needed to answer "is this snapshot still in
    // use", which is the question the snapshot sweep asks, and to keep the
    // foreign key's own existence check off a sequential scan.
    index("workflow_runs_graph_hash_idx").on(table.graphHash),
    // Org-wide activity, and the query behind any per-tenant usage rollup.
    index("workflow_runs_org_created_at_idx").on(
      table.orgId,
      desc(table.createdAt)
    ),
    // Partial: the "is anything still running for this workflow" check, and the
    // set a reaper sweeps. Live runs are a vanishing fraction of the table, so
    // keeping finished ones out of the index is most of the point.
    index("workflow_runs_live_idx")
      .on(table.orgId, table.workflowId)
      .where(sql`${table.status} in ('queued', 'running')`),
    // Partial so the billions of rows that never carried a Trigger id — and the
    // window between insert and dispatch on the ones that will — stay out of the
    // index entirely. Postgres indexes NULLs in a B-tree otherwise.
    uniqueIndex("workflow_runs_trigger_run_id_idx")
      .on(table.triggerRunId)
      .where(sql`${table.triggerRunId} is not null`),
    // BRIN, not B-tree. Rows arrive in `created_at` order and are never updated
    // out of order, so a summary of a few hundred kilobytes prunes the whole
    // table by time — which is what a retention sweep and every "runs this week"
    // query need. A B-tree over the same column would be gigabytes.
    index("workflow_runs_created_at_brin_idx")
      .using("brin", table.createdAt)
      .with({ pages_per_range: 128 }),
  ]
)

/**
 * One row per node per run — and per item, when a node fans out.
 *
 * This is the trace. Everything the run drawer shows about a step is a column
 * here, including the two provenance maps, which is what lets the drawer answer
 * "where did this input come from" and "who consumed this output" without
 * re-deriving anything from the graph.
 *
 * `inputs` and `outputs` are truncated before they are written (see
 * `MAX_TRACE_VALUE_BYTES`). The child Trigger.dev run keeps the untruncated
 * payload only for the plan's log retention, so the trace is the durable record.
 */
export const workflowNodeRuns = pgTable(
  "workflow_node_runs",
  {
    id: uuid("id")
      .notNull()
      .default(sql`uuidv7()`),
    runId: uuid("run_id")
      .notNull()
      .references(() => workflowRuns.id, { onDelete: "cascade" }),
    /**
     * Denormalized from the run.
     *
     * Worth its width on the largest table in the system because it turns every
     * tenant-scoped question into a single-table one: usage rollups, "delete
     * everything for this organisation", per-tenant export. Each of those would
     * otherwise join a billion-row table to a hundred-million-row one, and this
     * is a column that is essentially impossible to backfill once the table is
     * that size.
     */
    orgId: text("org_id").notNull(),
    /** The node's id within the graph, not a foreign key. */
    nodeId: text("node_id").notNull(),
    nodeType: text("node_type").notNull(),
    variantId: text("variant_id"),
    /** Denormalized from the plan so the drawer can group without the graph. */
    level: smallint("level").notNull(),
    /**
     * Position within a `map` fan-out. Null for a node that ran once, which is
     * what distinguishes "the only run" from "the first of one".
     */
    itemIndex: integer("item_index"),
    itemCount: integer("item_count"),
    state: nodeRunStateEnum("state").notNull().default("queued"),
    /** The child Trigger.dev run, for the untruncated payload and its logs. */
    triggerRunId: text("trigger_run_id"),
    /** Which attempt produced this row's outcome. */
    attempt: smallint("attempt").notNull().default(1),
    inputs: jsonb("inputs"),
    /** Per input port: the upstream node and port, or that it was set locally. */
    inputSources: jsonb("input_sources"),
    outputs: jsonb("outputs"),
    /** Per output port: the downstream ports that consumed it. */
    outputDestinations: jsonb("output_destinations"),
    error: text("error"),
    /** Micro-USD for this one node run, as reported by the provider. */
    costUsdMicros: integer("cost_usd_micros"),
    durationMs: integer("duration_ms"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    // Composite with `created_at` because Postgres requires the partition key
    // in every unique constraint on a partitioned table. `id` still leads, so a
    // lookup by id alone uses this index; passing `created_at` as well lets the
    // planner prune to one partition.
    primaryKey({
      name: "workflow_node_runs_pkey",
      columns: [table.id, table.createdAt],
    }),
    // How the drawer reads a run: every step, grouped by level, in graph order.
    index("workflow_node_runs_run_level_idx").on(
      table.runId,
      table.level,
      table.nodeId
    ),
    // One node instance may produce several rows through a fan-out, so this is
    // a lookup index rather than a unique constraint. `item_index` is what makes
    // a row within a fan-out identifiable.
    index("workflow_node_runs_run_node_idx").on(
      table.runId,
      table.nodeId,
      table.itemIndex
    ),
    // A lookup index, not a unique one: uniqueness on a partitioned table would
    // have to include `created_at`, and Trigger.dev already guarantees run ids
    // are unique.
    index("workflow_node_runs_trigger_run_id_idx")
      .on(table.triggerRunId)
      .where(sql`${table.triggerRunId} is not null`),
    // Per-tenant usage and cost rollups, without joining to `workflow_runs`.
    index("workflow_node_runs_org_created_at_idx").on(
      table.orgId,
      desc(table.createdAt)
    ),
    // The time dimension, for a few hundred kilobytes. See the note on the same
    // index over `workflow_runs`.
    index("workflow_node_runs_created_at_brin_idx")
      .using("brin", table.createdAt)
      .with({ pages_per_range: 128 }),
    // Partial: the set a reaper sweeps after an orchestrator dies mid-level.
    // Unfinished rows are a vanishing fraction of the table, and keeping the
    // finished ones out is the whole point of the index existing.
    index("workflow_node_runs_unfinished_idx")
      .on(table.runId)
      .where(sql`${table.state} in ('queued', 'running')`),
  ]
)

/* -------------------------------------------------------------------------- */
/* Relations                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Declared so the run drawer can read a run and its steps in one relational
 * query rather than two round trips and a manual join:
 *
 *     db.query.workflowRuns.findFirst({
 *       where: eq(workflowRuns.id, runId),
 *       with: { nodeRuns: true },
 *     })
 *
 * These generate no SQL and add no constraints — the foreign keys above already
 * did that. They exist purely so `db.query` knows how the tables join.
 */
export const workflowsRelations = relations(workflows, ({ many }) => ({
  runs: many(workflowRuns),
  assets: many(assets),
}))

export const assetSourceEnum = pgEnum("asset_source", [
  "upload",
  "derived",
  "thumbnail",
])

export const assetStatusEnum = pgEnum("asset_status", [
  "pending",
  "ready",
  "deleted",
])

export const assets = pgTable(
  "assets",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: text("org_id").notNull(),
    userId: text("user_id"),
    workflowId: uuid("workflow_id").references(() => workflows.id, {
      onDelete: "set null",
    }),
    bucketKey: text("bucket_key").notNull().unique(),
    filename: text("filename"),
    sha256: text("sha256"),
    mimeType: text("mime_type").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    width: integer("width"),
    height: integer("height"),
    durationMs: integer("duration_ms"),
    thumbnailAssetId: uuid("thumbnail_asset_id"),
    source: assetSourceEnum("source").notNull().default("upload"),
    status: assetStatusEnum("status").notNull().default("pending"),
    provider: text("provider").notNull().default("r2"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("assets_org_status_created_idx").on(
      table.orgId,
      table.status,
      desc(table.createdAt),
      desc(table.id)
    ),
    uniqueIndex("assets_org_sha256_ready_uidx")
      .on(table.orgId, table.sha256)
      .where(sql`${table.sha256} is not null and ${table.status} = 'ready'`),
    index("assets_pending_created_idx")
      .on(table.createdAt)
      .where(sql`${table.status} = 'pending'`),
    index("assets_expires_at_idx")
      .on(table.expiresAt)
      .where(sql`${table.expiresAt} is not null and ${table.status} = 'ready'`),
    index("assets_deleted_at_idx")
      .on(table.deletedAt)
      .where(sql`${table.deletedAt} is not null`),
    index("assets_workflow_id_idx")
      .on(table.workflowId)
      .where(sql`${table.workflowId} is not null`),
  ]
)

export const assetsRelations = relations(assets, ({ one }) => ({
  workflow: one(workflows, {
    fields: [assets.workflowId],
    references: [workflows.id],
  }),
}))

export const workflowRunsRelations = relations(
  workflowRuns,
  ({ one, many }) => ({
    workflow: one(workflows, {
      fields: [workflowRuns.workflowId],
      references: [workflows.id],
    }),
    snapshot: one(workflowGraphSnapshots, {
      fields: [workflowRuns.graphHash],
      references: [workflowGraphSnapshots.hash],
    }),
    nodeRuns: many(workflowNodeRuns),
  })
)

export const workflowNodeRunsRelations = relations(
  workflowNodeRuns,
  ({ one }) => ({
    run: one(workflowRuns, {
      fields: [workflowNodeRuns.runId],
      references: [workflowRuns.id],
    }),
  })
)
