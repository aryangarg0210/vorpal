"use client"

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react"

/**
 * Which sidebar tab is showing, and which stored run History has open.
 *
 * Lives above both the toolbar and the sidebar because both drive it: pressing
 * Run jumps to the live view, and a run picked in History opens in place. Kept
 * in React state rather than the URL: it is navigation inside one panel, and a
 * back button that walked through every run someone glanced at would be worse.
 */

export type OverviewTab = "nodes" | "runs" | "history"

type RunPanelValue = {
  tab: OverviewTab
  setTab: (tab: OverviewTab) => void
  /** The `workflow_runs.id` History has drilled into, if any. */
  openRunId: string | null
  openRun: (runId: string) => void
  closeRun: () => void
}

const RunPanelContext = createContext<RunPanelValue | null>(null)

export function RunPanelProvider({ children }: { children: ReactNode }) {
  // Opens on Runs: it is the tab with something to show from the first visit.
  const [tab, setTab] = useState<OverviewTab>("runs")
  const [openRunId, setOpenRunId] = useState<string | null>(null)

  const openRun = useCallback((runId: string) => {
    setOpenRunId(runId)
    setTab("history")
  }, [])
  const closeRun = useCallback(() => setOpenRunId(null), [])

  const value = useMemo<RunPanelValue>(
    () => ({ tab, setTab, openRunId, openRun, closeRun }),
    [tab, openRunId, openRun, closeRun]
  )

  return (
    <RunPanelContext.Provider value={value}>
      {children}
    </RunPanelContext.Provider>
  )
}

export function useRunPanel(): RunPanelValue {
  const context = useContext(RunPanelContext)
  if (!context) {
    throw new Error("useRunPanel must be used within a RunPanelProvider")
  }
  return context
}
