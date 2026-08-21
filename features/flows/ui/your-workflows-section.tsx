import { Search, Workflow } from "lucide-react"
import { auth } from "@clerk/nextjs/server"

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { getYourWorkflows } from "@/features/flows/lib/queries"

export async function YourWorkflowsSection() {
  const { userId } = await auth()
  const workflows = userId ? await getYourWorkflows(userId) : []

  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Your Workflows</h2>
          <p className="text-muted-foreground text-sm">
            Open one to edit, run, and review history.
          </p>
        </div>
        <div className="relative w-full max-w-xs">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input placeholder="Search workflows..." className="pl-8" />
        </div>
      </div>

      {workflows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Workflow />
            </EmptyMedia>
            <EmptyTitle>No workflows yet</EmptyTitle>
            <EmptyDescription>
              Create a workflow to see it listed here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {/* WorkflowCard renders here once built */}
        </div>
      )}
    </section>
  )
}
