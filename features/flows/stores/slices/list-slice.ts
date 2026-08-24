import type { StateCreator } from "zustand"

import type { WorkflowPage, WorkflowSummary } from "@/features/flows/lib/types"

import type { FlowsStore } from "../flows-store"

export interface ListSlice {
  /**
   * Identifies the server-rendered page these appended items extend. When a
   * mutation or a new search lands a different payload, the key stops matching
   * and the selectors fall back to the server page — so stale pages are never
   * mixed into a fresh result set.
   */
  listSeedKey: string | null
  appendedWorkflows: WorkflowSummary[]
  appendedCursor: string | null
  appendPage: (seedKey: string, page: WorkflowPage) => void
  resetList: () => void
}

export const listInitialState: Omit<ListSlice, "appendPage" | "resetList"> = {
  listSeedKey: null,
  appendedWorkflows: [],
  appendedCursor: null,
}

/**
 * Identifies a server page by its contents. Any change the server makes — a
 * rename bumping `editedAt`, a delete changing the set — produces a new key.
 */
export function workflowPageSeedKey(
  search: string | null,
  page: WorkflowPage
): string {
  const rows = page.items.map((item) => `${item.id}@${item.editedAt}`).join(",")
  return `${search ?? ""}|${page.nextCursor ?? "end"}|${rows}`
}

export const createListSlice: StateCreator<
  FlowsStore,
  [["zustand/devtools", never]],
  [],
  ListSlice
> = (set) => ({
  ...listInitialState,

  appendPage: (seedKey, page) =>
    set(
      (state) => ({
        listSeedKey: seedKey,
        appendedWorkflows:
          state.listSeedKey === seedKey
            ? [...state.appendedWorkflows, ...page.items]
            : page.items,
        appendedCursor: page.nextCursor,
      }),
      undefined,
      "list/appendPage"
    ),

  resetList: () => set(listInitialState, undefined, "list/reset"),
})
