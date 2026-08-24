import { create } from "zustand"
import { devtools } from "zustand/middleware"

import {
  createListSlice,
  listInitialState,
  type ListSlice,
} from "./slices/list-slice"
import {
  createRenameSlice,
  renameInitialState,
  type RenameSlice,
} from "./slices/rename-slice"

export type FlowsStore = RenameSlice & ListSlice

/**
 * Client-only UI state for the flows surface. Server data is not kept here —
 * workflows come from RSC and Server Actions, and duplicating them into a
 * store would create a second source of truth to keep in sync.
 *
 * The store is module-level, which is safe under SSR only because nothing
 * seeds it from request data: every field starts empty and is written solely
 * by browser events. If a slice ever needs per-request initial state, it must
 * move to a store factory behind a provider instead.
 */
export const useFlowsStore = create<FlowsStore>()(
  devtools(
    (...args) => ({
      ...createRenameSlice(...args),
      ...createListSlice(...args),
    }),
    {
      name: "vorpal/flows",
      enabled: process.env.NODE_ENV === "development",
    }
  )
)

const flowsInitialState = { ...renameInitialState, ...listInitialState }

/** Restores the store to its initial state — for tests and hard resets. */
export const resetFlowsStore = () =>
  useFlowsStore.setState(flowsInitialState, false, "flows/reset")
