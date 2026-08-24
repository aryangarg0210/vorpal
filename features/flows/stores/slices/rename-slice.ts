import type { StateCreator } from "zustand"

import type { FlowsStore } from "../flows-store"

export interface RenameSlice {
  /**
   * The one card currently in inline-rename mode. Global rather than per-card
   * so opening a second rename closes the first — two cards editing at once
   * has no meaning.
   */
  renamingWorkflowId: string | null
  startRename: (workflowId: string) => void
  stopRename: () => void
}

export const renameInitialState: Pick<RenameSlice, "renamingWorkflowId"> = {
  renamingWorkflowId: null,
}

export const createRenameSlice: StateCreator<
  FlowsStore,
  [["zustand/devtools", never]],
  [],
  RenameSlice
> = (set) => ({
  ...renameInitialState,

  startRename: (workflowId) =>
    set({ renamingWorkflowId: workflowId }, undefined, "rename/start"),

  stopRename: () => set({ renamingWorkflowId: null }, undefined, "rename/stop"),
})
