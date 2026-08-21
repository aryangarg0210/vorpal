import { Suspense } from "react"
import { Plus, Upload } from "lucide-react"

import { Button } from "@/components/ui/button"

import { SystemWorkflowsSection } from "./system-workflows-section"
import { WorkflowsGridSkeleton } from "./workflows-grid-skeleton"
import { YourWorkflowsSection } from "./your-workflows-section"

export function FlowsView() {
  return (
    <div className="flex-1 space-y-8 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Flow</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Build workflows or run models directly
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline">
            <Upload data-icon="inline-start" />
            Import
          </Button>
          <Button size="icon">
            <Plus />
          </Button>
        </div>
      </div>

      <Suspense fallback={<WorkflowsGridSkeleton />}>
        <SystemWorkflowsSection />
      </Suspense>

      <Suspense fallback={<WorkflowsGridSkeleton />}>
        <YourWorkflowsSection />
      </Suspense>
    </div>
  )
}
