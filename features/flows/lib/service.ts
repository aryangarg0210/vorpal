import { findAssetForOrg } from "@/lib/storage/asset-repository"
import { parseAssetContentPath } from "@/lib/storage/validation"

import { decodeWorkflowCursor, encodeWorkflowCursor } from "./cursor"
import { WorkflowError } from "./errors"
import * as repository from "./repository"
import type { WorkflowSummaryRow } from "./repository"
import type {
  WorkflowDetail,
  WorkflowGraph,
  WorkflowListOptions,
  WorkflowPage,
  WorkflowSummary,
} from "./types"
import {
  assertOrgId,
  assertWorkflowId,
  normalizeLimit,
  normalizeSearchTerm,
  normalizeWorkflowName,
  WORKFLOW_NAME_MAX_LENGTH,
} from "./validation"

/**
 * Business rules for workflows: validation, tenancy assertions, and the
 * mapping from database rows to the DTOs components consume. Throws
 * `WorkflowError` for anything a user should see; the action layer turns those
 * into results.
 */

const SYSTEM_WORKFLOW_LIMIT = 60

const notFound = () =>
  new WorkflowError("not_found", "That workflow no longer exists.")

const toSummary = (row: WorkflowSummaryRow): WorkflowSummary => ({
  id: row.id,
  name: row.name,
  editedAt: row.editedAt.toISOString(),
  isSystem: row.isSystem,
  thumbnailUrl: row.thumbnailUrl ?? undefined,
})

export async function getWorkflowById(
  workflowId: string,
  orgId: string
): Promise<WorkflowDetail> {
  const row = await repository.findWorkflowById(
    assertWorkflowId(workflowId),
    assertOrgId(orgId)
  )
  if (!row) throw notFound()

  return {
    ...toSummary(row),
    orgId: row.orgId,
    userId: row.userId,
    createdAt: row.createdAt.toISOString(),
    graph: row.graph as WorkflowGraph,
  }
}

/**
 * Throws unless the org owns the workflow.
 *
 * For anything that acts *as* the workflow — running it, reading its runs —
 * rather than merely viewing it. Templates are excluded: runs and their
 * subscription are keyed by workflow id, so a run of a shared template would
 * be readable by every org that can see the template.
 */
export async function assertWorkflowOwned(
  workflowId: string,
  orgId: string
): Promise<void> {
  const owned = await repository.isWorkflowOwnedByOrg(
    assertWorkflowId(workflowId),
    assertOrgId(orgId)
  )
  if (!owned) throw notFound()
}

export async function getAllWorkflows(
  orgId: string,
  options: WorkflowListOptions = {}
): Promise<WorkflowPage> {
  const limit = normalizeLimit(options.limit)

  const rows = await repository.listOrgWorkflows(assertOrgId(orgId), {
    search: normalizeSearchTerm(options.search),
    cursor: decodeWorkflowCursor(options.cursor),
    limit,
  })

  // The repository asks for limit + 1; the extra row only tells us more exist.
  const hasMore = rows.length > limit
  const items = hasMore ? rows.slice(0, limit) : rows
  const last = items[items.length - 1]

  return {
    items: items.map(toSummary),
    nextCursor:
      hasMore && last
        ? encodeWorkflowCursor({ editedAt: last.cursorKey, id: last.id })
        : null,
  }
}

export async function getSystemWorkflows(): Promise<WorkflowSummary[]> {
  const rows = await repository.listSystemWorkflows(SYSTEM_WORKFLOW_LIMIT)
  return rows.map(toSummary)
}

export async function createWorkflow(input: {
  orgId: string
  userId: string
  name?: string
  graph?: WorkflowGraph
}): Promise<WorkflowSummary> {
  const row = await repository.insertWorkflow({
    orgId: assertOrgId(input.orgId),
    userId: input.userId,
    name: normalizeWorkflowName(input.name),
    graph: input.graph,
  })

  return toSummary(row)
}

export async function renameWorkflow(
  workflowId: string,
  orgId: string,
  name: string
): Promise<WorkflowSummary> {
  const row = await repository.updateWorkflowName(
    assertWorkflowId(workflowId),
    assertOrgId(orgId),
    normalizeWorkflowName(name)
  )
  // A null row means no row matched id + org + not-a-template. We do not
  // distinguish "missing" from "someone else's" on purpose: telling a caller
  // that an id exists but belongs to another org is itself a leak.
  if (!row) throw notFound()

  return toSummary(row)
}

export async function duplicateWorkflow(
  workflowId: string,
  orgId: string,
  userId: string
): Promise<WorkflowSummary> {
  const row = await repository.copyWorkflow({
    sourceId: assertWorkflowId(workflowId),
    orgId: assertOrgId(orgId),
    userId,
    nameMaxLength: WORKFLOW_NAME_MAX_LENGTH,
  })
  if (!row) throw notFound()

  return toSummary(row)
}

/**
 * Deletes a workflow, if the caller may.
 *
 * Admins may delete any of the org's workflows; members only their own. A
 * delete that is not an edit can't be undone, so it is the one action a member
 * is not trusted with on someone else's work.
 */
export async function deleteWorkflow(
  workflowId: string,
  orgId: string,
  actor: { userId: string; isAdmin: boolean }
): Promise<{ id: string }> {
  const id = assertWorkflowId(workflowId)
  const org = assertOrgId(orgId)

  const row = await repository.deleteWorkflowById(
    id,
    org,
    actor.isAdmin ? undefined : actor.userId
  )
  if (row) return row

  // Only on the failure path, to tell "not yours" from "not there" without
  // spending a round trip on every successful delete.
  if (actor.isAdmin || !(await repository.isWorkflowOwnedByOrg(id, org))) {
    throw notFound()
  }
  throw new WorkflowError(
    "forbidden",
    "Only an admin or the person who created this workflow can delete it."
  )
}

export async function setWorkflowThumbnail(
  workflowId: string,
  orgId: string,
  thumbnailUrl: string | null
): Promise<WorkflowSummary> {
  const validOrgId = assertOrgId(orgId)

  if (thumbnailUrl !== null) {
    const assetId = parseAssetContentPath(thumbnailUrl)
    if (assetId) {
      const asset = await findAssetForOrg(assetId, validOrgId)
      if (
        !asset ||
        asset.status !== "ready" ||
        !asset.mimeType.startsWith("image/")
      ) {
        throw new WorkflowError("validation", "That image asset is unavailable.")
      }
    } else if (!isHttpsUrl(thumbnailUrl)) {
      throw new WorkflowError(
        "validation",
        "Enter a valid image URL starting with https://."
      )
    }
  }

  const row = await repository.updateWorkflowThumbnail(
    assertWorkflowId(workflowId),
    validOrgId,
    thumbnailUrl
  )
  if (!row) throw notFound()

  return toSummary(row)
}

export async function saveWorkflowGraph(
  workflowId: string,
  orgId: string,
  graph: WorkflowGraph
): Promise<WorkflowSummary> {
  if (!isWorkflowGraph(graph)) {
    throw new WorkflowError("validation", "That workflow graph is not valid.")
  }

  const row = await repository.updateWorkflowGraph(
    assertWorkflowId(workflowId),
    assertOrgId(orgId),
    graph
  )
  if (!row) throw notFound()

  return toSummary(row)
}

/**
 * https only. The thumbnail is rendered for every member of the org, and an
 * `http:` image is blocked as mixed content on an https page at best, and at
 * worst a request in the clear that any network hop can watch or replace.
 */
function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === "https:"
  } catch {
    return false
  }
}

function isWorkflowGraph(value: unknown): value is WorkflowGraph {
  if (typeof value !== "object" || value === null) return false
  const graph = value as Partial<WorkflowGraph>
  return Array.isArray(graph.nodes) && Array.isArray(graph.edges)
}
