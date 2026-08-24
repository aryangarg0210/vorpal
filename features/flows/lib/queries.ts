import { cache } from "react"
import { auth } from "@clerk/nextjs/server"
import { unstable_cache } from "next/cache"

import * as service from "./service"
import type { WorkflowListOptions } from "./types"
import { WORKFLOW_PAGE_SIZE } from "./validation"

/**
 * Read entrypoints for Server Components.
 *
 * Org-scoped reads are memoized per request only (`React.cache`), never in a
 * cross-request cache: a shared cache keyed on tenant data is one stale entry
 * away from showing one org another org's workflows. The one shared cache here
 * is for system templates, which are the same for everybody.
 */

export const SYSTEM_WORKFLOWS_TAG = "flows:system-workflows"

/** Null when the user is signed out or has no active organization. */
export async function getActiveOrgId(): Promise<string | null> {
  const { orgId } = await auth()
  return orgId ?? null
}

// `React.cache` keys on argument identity, so an options object would defeat
// the memo on every call. The cached function takes primitives only.
const listWorkflows = cache(
  async (
    orgId: string,
    search: string | null,
    cursor: string | null,
    limit: number
  ) => service.getAllWorkflows(orgId, { search, cursor, limit })
)

export function getAllWorkflows(
  orgId: string,
  options: WorkflowListOptions = {}
) {
  return listWorkflows(
    orgId,
    options.search ?? null,
    options.cursor ?? null,
    options.limit ?? WORKFLOW_PAGE_SIZE
  )
}

export const getWorkflowById = cache(service.getWorkflowById)

/**
 * System templates change only when we seed them, so they are worth a shared
 * cache. `unstable_cache` is the only cross-request cache available without
 * enabling `cacheComponents` app-wide; migrate to `use cache` + `cacheTag`
 * when that flag is turned on.
 */
export const getSystemWorkflows = unstable_cache(
  () => service.getSystemWorkflows(),
  ["flows:system-workflows"],
  { tags: [SYSTEM_WORKFLOWS_TAG], revalidate: 3600 }
)
