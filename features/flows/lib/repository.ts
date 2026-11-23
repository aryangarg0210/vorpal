import { and, asc, desc, eq, ilike, isNull, lt, or, sql } from "drizzle-orm"

import { db } from "@/lib/db"
import { workflows } from "@/lib/db/schema"

import type { WorkflowCursor } from "./cursor"
import type { WorkflowGraph } from "./types"

/**
 * Data access for `workflows`. Every function takes `orgId` explicitly and
 * knows nothing about the session — resolving the tenant is the action layer's
 * job (see `actions.ts`).
 *
 * Two rules hold throughout, because `neon-http` costs one HTTP round trip per
 * statement:
 *
 * 1. Tenancy lives in the WHERE clause, never in a separate SELECT-then-check.
 *    That halves the round trips and closes the window where a row changes
 *    hands between the check and the write.
 * 2. List queries project explicit columns. `graph` is only ever read by id.
 *
 * A deleted workflow keeps its row, with `deleted_at` set, until the purge
 * schedule removes it. Every tenant-facing query below excludes those rows;
 * only the purge helpers at the end of the file can see them.
 */

const EMPTY_GRAPH: WorkflowGraph = { nodes: [], edges: [] }

const summaryColumns = {
  id: workflows.id,
  name: workflows.name,
  editedAt: workflows.editedAt,
  isSystem: workflows.isSystem,
  thumbnailUrl: workflows.thumbnailUrl,
}

const detailColumns = {
  ...summaryColumns,
  orgId: workflows.orgId,
  userId: workflows.userId,
  createdAt: workflows.createdAt,
  graph: workflows.graph,
}

export type WorkflowSummaryRow = {
  id: string
  name: string
  editedAt: Date
  isSystem: boolean
  thumbnailUrl: string | null
}

export type WorkflowSummaryRowWithCursor = WorkflowSummaryRow & {
  cursorKey: string
}

/** A workflow is visible to an org if the org owns it, or it is a template. */
const visibleToOrg = (orgId: string) =>
  and(
    isNull(workflows.deletedAt),
    or(eq(workflows.orgId, orgId), eq(workflows.isSystem, true))
  )

/** Templates are read-only for tenants; only org-owned rows can be written. */
const ownedByOrg = (workflowId: string, orgId: string) =>
  and(
    eq(workflows.id, workflowId),
    eq(workflows.orgId, orgId),
    eq(workflows.isSystem, false),
    isNull(workflows.deletedAt)
  )

export async function findWorkflowById(workflowId: string, orgId: string) {
  const [row] = await db
    .select(detailColumns)
    .from(workflows)
    .where(and(eq(workflows.id, workflowId), visibleToOrg(orgId)))
    .limit(1)

  return row ?? null
}

/** Whether the org owns this workflow outright. Templates never qualify. */
export async function isWorkflowOwnedByOrg(
  workflowId: string,
  orgId: string
): Promise<boolean> {
  const [row] = await db
    .select({ id: workflows.id })
    .from(workflows)
    .where(ownedByOrg(workflowId, orgId))
    .limit(1)

  return row !== undefined
}

export async function listOrgWorkflows(
  orgId: string,
  params: {
    search: string | null
    cursor: WorkflowCursor | null
    limit: number
  }
): Promise<WorkflowSummaryRowWithCursor[]> {
  return (
    db
      .select({
        ...summaryColumns,
        // Microsecond-exact, unlike the JS Date above — this is what the keyset
        // cursor is built from.
        cursorKey: sql<string>`${workflows.editedAt}::text`,
      })
      .from(workflows)
      .where(
        and(
          eq(workflows.orgId, orgId),
          eq(workflows.isSystem, false),
          isNull(workflows.deletedAt),
          params.search
            ? ilike(workflows.name, `%${params.search}%`)
            : undefined,
          // Row-wise comparison rather than the equivalent OR of two predicates:
          // Postgres turns this into a single range scan over
          // (org_id, edited_at desc, id desc), which the OR form does not get.
          params.cursor
            ? sql`(${workflows.editedAt}, ${workflows.id}) < (${params.cursor.editedAt}::timestamptz, ${params.cursor.id}::uuid)`
            : undefined
        )
      )
      .orderBy(desc(workflows.editedAt), desc(workflows.id))
      // One extra row is the has-more probe; no COUNT(*) over the org needed.
      .limit(params.limit + 1)
  )
}

export async function listSystemWorkflows(
  limit: number
): Promise<WorkflowSummaryRow[]> {
  return db
    .select(summaryColumns)
    .from(workflows)
    .where(and(eq(workflows.isSystem, true), isNull(workflows.deletedAt)))
    .orderBy(desc(workflows.editedAt), desc(workflows.id))
    .limit(limit)
}

export async function insertWorkflow(input: {
  orgId: string
  userId: string
  name: string
  graph?: WorkflowGraph
}): Promise<WorkflowSummaryRow> {
  const [row] = await db
    .insert(workflows)
    .values({
      orgId: input.orgId,
      userId: input.userId,
      name: input.name,
      graph: input.graph ?? EMPTY_GRAPH,
    })
    .returning(summaryColumns)

  return row
}

export async function updateWorkflowName(
  workflowId: string,
  orgId: string,
  name: string
): Promise<WorkflowSummaryRow | null> {
  const [row] = await db
    .update(workflows)
    .set({ name, editedAt: new Date() })
    .where(ownedByOrg(workflowId, orgId))
    .returning(summaryColumns)

  return row ?? null
}

export async function updateWorkflowThumbnail(
  workflowId: string,
  orgId: string,
  thumbnailUrl: string | null
): Promise<WorkflowSummaryRow | null> {
  const [row] = await db
    .update(workflows)
    .set({ thumbnailUrl, editedAt: new Date() })
    .where(ownedByOrg(workflowId, orgId))
    .returning(summaryColumns)

  return row ?? null
}

export async function updateWorkflowGraph(
  workflowId: string,
  orgId: string,
  graph: WorkflowGraph
): Promise<WorkflowSummaryRow | null> {
  const [row] = await db
    .update(workflows)
    .set({ graph, editedAt: new Date() })
    .where(ownedByOrg(workflowId, orgId))
    .returning(summaryColumns)

  return row ?? null
}

/**
 * Soft-deletes a workflow; the purge schedule removes it later.
 *
 * `createdBy`, when given, restricts the delete to that user's workflows.
 */
export async function deleteWorkflowById(
  workflowId: string,
  orgId: string,
  createdBy?: string
): Promise<{ id: string } | null> {
  const [row] = await db
    .update(workflows)
    .set({ deletedAt: new Date() })
    .where(
      and(
        ownedByOrg(workflowId, orgId),
        createdBy === undefined ? undefined : eq(workflows.userId, createdBy)
      )
    )
    .returning({ id: workflows.id })

  return row ?? null
}

type CopiedWorkflowRow = {
  id: string
  name: string
  edited_at: string
  is_system: boolean
  thumbnail_url: string | null
}

/**
 * INSERT ... SELECT, so the copy happens inside Postgres: the graph never
 * crosses the wire in either direction, and the whole duplicate is one round
 * trip. Reading the row into JS and writing it back would move an unbounded
 * jsonb blob twice and leave a window for the source to change underneath.
 *
 * Column names are spelled out because an INSERT column list cannot use
 * Drizzle's qualified column references — keep them in sync with
 * `lib/db/schema.ts`.
 */
export async function copyWorkflow(params: {
  sourceId: string
  orgId: string
  userId: string
  nameMaxLength: number
}): Promise<WorkflowSummaryRow | null> {
  const result = await db.execute<CopiedWorkflowRow>(sql`
    insert into "workflows" ("org_id", "user_id", "name", "is_system", "thumbnail_url", "graph")
    select
      ${params.orgId}::text,
      ${params.userId}::text,
      -- A workflow made from a template is the org's own, not a copy of one
      -- of its workflows, so it keeps the template's name.
      left(case when "is_system" then "name" else 'Copy of ' || "name" end, ${params.nameMaxLength}),
      false,
      "thumbnail_url",
      "graph"
    from "workflows"
    where "id" = ${params.sourceId}::uuid
      and ("org_id" = ${params.orgId}::text or "is_system" = true)
      and "deleted_at" is null
    returning "id", "name", "edited_at"::text as "edited_at", "is_system", "thumbnail_url"
  `)

  const row = result.rows[0]
  if (!row) return null

  return {
    id: row.id,
    name: row.name,
    editedAt: new Date(row.edited_at),
    isSystem: row.is_system,
    thumbnailUrl: row.thumbnail_url,
  }
}

/* -------------------------------------------------------------------------- */
/* Purge — the only queries that see deleted rows                             */
/* -------------------------------------------------------------------------- */

export type DeletedWorkflowRow = { id: string; orgId: string | null }

/** Soft-deleted before `deletedBefore`, oldest first. */
export async function listWorkflowsToPurge(
  deletedBefore: Date,
  limit: number
): Promise<DeletedWorkflowRow[]> {
  return db
    .select({ id: workflows.id, orgId: workflows.orgId })
    .from(workflows)
    .where(lt(workflows.deletedAt, deletedBefore))
    .orderBy(asc(workflows.deletedAt))
    .limit(limit)
}

/**
 * Removes a soft-deleted workflow for good. Its runs and their node runs go
 * with it through `on delete cascade`. Guarded on `deleted_at` so a row that
 * was somehow restored in between is left alone.
 */
export async function purgeWorkflow(workflowId: string): Promise<void> {
  await db
    .delete(workflows)
    .where(
      and(eq(workflows.id, workflowId), sql`${workflows.deletedAt} is not null`)
    )
}
