import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RightSidebarTrigger } from "@/features/flows/ui/right-sidebar"

/**
 * One list drives both the tab strip and its panels, so adding a tab later is a
 * single entry rather than two edits that can drift apart.
 */
const TABS = [
  { value: "nodes", label: "Nodes" },
  { value: "runs", label: "Runs" },
  { value: "history", label: "History" },
] as const

/**
 * Contents of the workflow right sidebar: a header carrying the collapse
 * trigger, and the tab strip. The panels are deliberately empty for now.
 */
export function WorkflowOverview() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 px-3 pt-4">
        <h2 className="truncate text-lg font-semibold">Workflow Overview</h2>
        <RightSidebarTrigger variant="outline" />
      </header>

      <Tabs defaultValue={TABS[0].value} className="min-h-0 flex-1 gap-0">
        <div className="shrink-0 border-b px-2 pt-4 pb-2">
          {/* The strip hugs its labels rather than filling the sidebar: the
              panel is resizable, and stretched tabs would grow with it. */}
          <TabsList className="w-fit bg-transparent">
            {TABS.map((tab) => (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                className="flex-none px-2"
              >
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        {TABS.map((tab) => (
          <TabsContent
            key={tab.value}
            value={tab.value}
            className="min-h-0 flex-1 overflow-y-auto p-3"
          />
        ))}
      </Tabs>
    </div>
  )
}
