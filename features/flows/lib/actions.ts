"use server"

import { auth } from "@clerk/nextjs/server"
import { refresh } from "next/cache"

import { WorkflowError } from "./errors"
import * as service from "./service"
import type {
  ActionResult,
  WorkflowDetail,
  WorkflowGraph,
  WorkflowPage,
  WorkflowSummary,
} from "./types"
import { WORKFLOW_PAGE_SIZE } from "./validation"

/**
 * Server Actions for workflow CRUD.
 *
 * Server Actions are reachable by direct POST, not only through our UI, so the
 * tenant is resolved from the session inside every action and is never accepted
 * as an argument. `orgId` appears in the repository and service signatures; it
 * does not appear in any signature a client can call.
 */

type Actor = { orgId: string; userId: string; isAdmin: boolean }

async function requireActor(): Promise<Actor> {
  const { userId, orgId, orgRole } = await auth()

  if (!userId) {
    throw new WorkflowError("unauthenticated", "Sign in to continue.")
  }
  // Clerk runs with force_organization_selection, so this should hold — but an
  // action can be invoked before that redirect settles.
  if (!orgId) {
    throw new WorkflowError(
      "unauthenticated",
      "Select an organization to continue."
    )
  }

  // Clerk's built-in roles, which every plan includes. Custom roles and
  // permissions are a paid feature, so authorization stays on these two.
  return { orgId, userId, isAdmin: orgRole === "org:admin" }
}

function failure(error: unknown): ActionResult<never> {
  if (error instanceof WorkflowError) {
    return { ok: false, error: error.message }
  }
  // Anything else is ours, not the user's. Log it, show a generic message.
  console.error("[flows] action failed", error)
  return { ok: false, error: "Something went wrong. Please try again." }
}

export async function createWorkflowAction(
  name?: string
): Promise<ActionResult<WorkflowSummary>> {
  try {
    const { orgId, userId } = await requireActor()
    const workflow = await service.createWorkflow({ orgId, userId, name })

    // Org lists are uncached, so there is no cache entry to invalidate — the
    // client router just needs to re-render the tree.
    refresh()
    return { ok: true, data: workflow }
  } catch (error) {
    return failure(error)
  }
}

export async function renameWorkflowAction(
  workflowId: string,
  name: string
): Promise<ActionResult<WorkflowSummary>> {
  try {
    const { orgId } = await requireActor()
    const workflow = await service.renameWorkflow(workflowId, orgId, name)

    refresh()
    return { ok: true, data: workflow }
  } catch (error) {
    return failure(error)
  }
}

export async function duplicateWorkflowAction(
  workflowId: string
): Promise<ActionResult<WorkflowSummary>> {
  try {
    const { orgId, userId } = await requireActor()
    const workflow = await service.duplicateWorkflow(workflowId, orgId, userId)

    refresh()
    return { ok: true, data: workflow }
  } catch (error) {
    return failure(error)
  }
}

export async function deleteWorkflowAction(
  workflowId: string
): Promise<ActionResult<{ id: string }>> {
  try {
    const { orgId, userId, isAdmin } = await requireActor()
    const deleted = await service.deleteWorkflow(workflowId, orgId, {
      userId,
      isAdmin,
    })

    refresh()
    return { ok: true, data: deleted }
  } catch (error) {
    return failure(error)
  }
}

export async function setWorkflowThumbnailAction(
  workflowId: string,
  thumbnailUrl: string | null
): Promise<ActionResult<WorkflowSummary>> {
  try {
    const { orgId } = await requireActor()
    const workflow = await service.setWorkflowThumbnail(
      workflowId,
      orgId,
      thumbnailUrl
    )

    refresh()
    return { ok: true, data: workflow }
  } catch (error) {
    return failure(error)
  }
}

export async function saveWorkflowGraphAction(
  workflowId: string,
  graph: WorkflowGraph
): Promise<ActionResult<WorkflowSummary>> {
  try {
    const { orgId } = await requireActor()
    const workflow = await service.saveWorkflowGraph(workflowId, orgId, graph)

    // Deliberately no refresh(): the editor already holds the graph it just
    // saved, and refreshing on every autosave would round-trip the whole tree.
    return { ok: true, data: workflow }
  } catch (error) {
    return failure(error)
  }
}

/**
 * Reads the next keyset page. A read, so no `refresh()` — the client appends
 * the page to the list it already has.
 */
export async function loadMoreWorkflowsAction(
  cursor: string | null,
  search: string | null
): Promise<ActionResult<WorkflowPage>> {
  try {
    const { orgId } = await requireActor()
    const page = await service.getAllWorkflows(orgId, {
      cursor,
      search,
      limit: WORKFLOW_PAGE_SIZE,
    })

    return { ok: true, data: page }
  } catch (error) {
    return failure(error)
  }
}

/**
 * Returns the export payload rather than a file. A Server Action cannot hand
 * the browser a download, so the client turns this into a Blob.
 */
export async function exportWorkflowAction(
  workflowId: string
): Promise<ActionResult<{ fileName: string; json: string }>> {
  try {
    const { orgId } = await requireActor()
    const workflow = await service.getWorkflowById(workflowId, orgId)

    return {
      ok: true,
      data: {
        fileName: `${toFileSlug(workflow.name)}.json`,
        json: JSON.stringify(toExportShape(workflow), null, 2),
      },
    }
  } catch (error) {
    return failure(error)
  }
}

function toExportShape(workflow: WorkflowDetail) {
  // Tenant identifiers stay out of the file — an export is meant to be shared.
  return {
    name: workflow.name,
    graph: workflow.graph,
    exportedAt: new Date().toISOString(),
  }
}

function toFileSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")

  return slug || "workflow"
}
