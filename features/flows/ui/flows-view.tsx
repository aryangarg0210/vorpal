import { Suspense } from "react"
import { Upload } from "lucide-react"

import { Button } from "@/components/ui/button"
import { CreateWorkflowButton } from "@/features/flows/ui/components/create-workflow-button"
import { WorkflowSearchInput } from "@/features/flows/ui/components/workflow-search-input"

import { SystemWorkflowsGrid } from "./system-workflows-grid"
import { WorkflowsGridSkeleton } from "./workflows-grid-skeleton"
import { YourWorkflowsGrid } from "./your-workflows-grid"

export function FlowsView({ search }: { search: string | null }) {
  return (
    <div className="flex-1 space-y-8 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Flow</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Build workflows or run models directly
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline">
            <Upload data-icon="inline-start" />
            Import
          </Button>
          <CreateWorkflowButton />
        </div>
      </div>

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">System Workflows</h2>
          <p className="text-sm text-muted-foreground">
            Prebuilt workflow templates - click to open and start using.
          </p>
        </div>

        <Suspense fallback={<WorkflowsGridSkeleton />}>
          <SystemWorkflowsGrid />
        </Suspense>
      </section>

      <section className="space-y-4">
        {/*
          The header sits outside the Suspense boundary on purpose: it holds the
          search input, and re-suspending on every keystroke would unmount the
          field and take the caret with it.
        */}
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">Your Workflows</h2>
            <p className="text-sm text-muted-foreground">
              Open one to edit, run, and review history.
            </p>
          </div>
          <WorkflowSearchInput value={search ?? ""} />
        </div>

        {/* Keyed on the search term so a new query shows the skeleton rather
            than the previous result set. */}
        <Suspense key={search ?? ""} fallback={<WorkflowsGridSkeleton />}>
          <YourWorkflowsGrid search={search} />
        </Suspense>
      </section>
    </div>
  )
}
