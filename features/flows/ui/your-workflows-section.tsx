import { Search, Workflow } from "lucide-react"
import { auth } from "@clerk/nextjs/server"

import { Input } from "@/components/ui/input"
import {
  WorkflowGrid,
  WorkflowGridEmpty,
} from "@/features/flows/ui/components/workflow-grid"
import { getYourWorkflows } from "@/features/flows/lib/queries"

export async function YourWorkflowsSection() {
  const { userId } = await auth()
  const workflows = userId ? await getYourWorkflows(userId) : []

  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Your Workflows</h2>
          <p className="text-sm text-muted-foreground">
            Open one to edit, run, and review history.
          </p>
        </div>
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search workflows..." className="pl-8" />
        </div>
      </div>

      <WorkflowGrid
        workflows={workflows}
        empty={
          <WorkflowGridEmpty
            icon={<Workflow />}
            title="No workflows yet"
            description="Create a workflow to see it listed here."
          />
        }
      />
    </section>
  )
}
