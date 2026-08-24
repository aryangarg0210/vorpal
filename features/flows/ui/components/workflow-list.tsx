"use client"

import { useMemo, useTransition, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { loadMoreWorkflowsAction } from "@/features/flows/lib/actions"
import type { WorkflowPage } from "@/features/flows/lib/types"
import {
  useAppendedWorkflows,
  useListActions,
  useWorkflowCursor,
  workflowPageSeedKey,
} from "@/features/flows/stores"

import { WorkflowGrid } from "./workflow-grid"

/**
 * Renders the org's workflows, seeded with a server-rendered first page and
 * extended by keyset pagination. The first page still comes from the RSC tree,
 * so nothing waits on the client to paint.
 *
 * The Server Action is called here rather than inside a store action: fetching
 * belongs to React (so `useTransition` owns the pending state), and the store
 * only holds the pages that came back.
 */
export function WorkflowList({
  page,
  search,
  empty,
}: {
  page: WorkflowPage
  search: string | null
  empty: ReactNode
}) {
  const [isPending, startTransition] = useTransition()

  // Identifies this exact server payload. When a mutation or a new search
  // replaces it, the key changes and the selectors below stop returning the
  // pages appended to the old one — no render-phase writes needed to reset.
  const seedKey = useMemo(
    () => workflowPageSeedKey(search, page),
    [search, page]
  )

  const appended = useAppendedWorkflows(seedKey)
  const cursor = useWorkflowCursor(seedKey, page.nextCursor)
  const { appendPage } = useListActions()

  const loadMore = () => {
    startTransition(async () => {
      const result = await loadMoreWorkflowsAction(cursor, search)
      if (!result.ok) {
        toast.add({
          title: "Couldn't load more workflows",
          description: result.error,
          type: "error",
        })
        return
      }
      appendPage(seedKey, result.data)
    })
  }

  return (
    <div className="space-y-4">
      <WorkflowGrid workflows={[...page.items, ...appended]} empty={empty} />

      {cursor ? (
        <div className="flex justify-center">
          <Button variant="outline" onClick={loadMore} disabled={isPending}>
            {isPending ? "Loading..." : "Load more"}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
