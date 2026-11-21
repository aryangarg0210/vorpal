"use client"

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TooltipProvider } from "@/components/ui/tooltip"
import { LiveRunPanel } from "@/features/flows/execution/ui/run-panel/live-run-panel"
import { RunHistoryPanel } from "@/features/flows/execution/ui/run-panel/run-history-list"
import {
  useRunPanel,
  type OverviewTab,
} from "@/features/flows/execution/ui/run-panel/run-panel-context"
import { useLiveRun } from "@/features/flows/execution/ui/run-provider"
import { RightSidebarTrigger } from "@/features/flows/ui/right-sidebar"

/**
 * One list drives both the tab strip and its panels, so adding a tab later is a
 * single entry rather than two edits that can drift apart.
 */
const TABS: readonly {
  value: OverviewTab
  label: string
  Panel?: () => React.ReactNode
}[] = [
  { value: "nodes", label: "Nodes" },
  { value: "runs", label: "Runs", Panel: LiveRunPanel },
  { value: "history", label: "History", Panel: RunHistoryPanel },
]

/**
 * Contents of the workflow right sidebar: a header carrying the collapse
 * trigger, and the tab strip. The tab is controlled by `RunPanelProvider`, so
 * pressing Run can bring the live view forward from the toolbar.
 */
export function WorkflowOverview() {
  const { tab, setTab } = useRunPanel()
  const liveRun = useLiveRun()

  return (
    <TooltipProvider delay={300}>
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center justify-between gap-2 px-3 pt-4">
          <h2 className="truncate text-lg font-semibold">Workflow Overview</h2>
          <RightSidebarTrigger variant="outline" />
        </header>

        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value as OverviewTab)}
          className="min-h-0 flex-1 gap-0"
        >
          <div className="shrink-0 border-b px-2 pt-4 pb-2">
            {/* The strip hugs its labels rather than filling the sidebar: the
                panel is resizable, and stretched tabs would grow with it. */}
            <TabsList className="w-fit bg-transparent">
              {TABS.map((entry) => (
                <TabsTrigger
                  key={entry.value}
                  value={entry.value}
                  className="flex-none gap-1.5 px-2"
                >
                  {entry.label}
                  {entry.value === "runs" && liveRun ? (
                    // A run is in flight: say so even from another tab.
                    <span
                      className="size-1.5 animate-pulse rounded-full bg-blue-500"
                      aria-label="A run is in progress"
                    />
                  ) : null}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

          {TABS.map(({ value, Panel }) => (
            <TabsContent
              key={value}
              value={value}
              className="min-h-0 flex-1 overflow-y-auto p-3"
            >
              {Panel ? <Panel /> : null}
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </TooltipProvider>
  )
}
