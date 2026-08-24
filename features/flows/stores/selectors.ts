import { useShallow } from "zustand/shallow"

import type { WorkflowSummary } from "@/features/flows/lib/types"

import { useFlowsStore } from "./flows-store"

// Module-level so the fallback keeps a stable identity across renders; a fresh
// [] each time would make every selector look changed.
const NO_APPENDED_WORKFLOWS: WorkflowSummary[] = []

export const useIsRenaming = (workflowId: string) =>
  useFlowsStore((state) => state.renamingWorkflowId === workflowId)

export const useAppendedWorkflows = (seedKey: string) =>
  useFlowsStore((state) =>
    state.listSeedKey === seedKey
      ? state.appendedWorkflows
      : NO_APPENDED_WORKFLOWS
  )

/** The live cursor for this seed, falling back to the server page's own. */
export const useWorkflowCursor = (seedKey: string, fallback: string | null) =>
  useFlowsStore((state) =>
    state.listSeedKey === seedKey ? state.appendedCursor : fallback
  )

export const useRenameActions = () =>
  useFlowsStore(
    useShallow((state) => ({
      startRename: state.startRename,
      stopRename: state.stopRename,
    }))
  )

export const useListActions = () =>
  useFlowsStore(
    useShallow((state) => ({
      appendPage: state.appendPage,
      resetList: state.resetList,
    }))
  )
