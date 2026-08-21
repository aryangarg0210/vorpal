import { LayoutTemplate } from "lucide-react"

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { getSystemWorkflows } from "@/features/flows/lib/queries"

export async function SystemWorkflowsSection() {
  const workflows = await getSystemWorkflows()

  return (
    <section>
      <h2 className="text-lg font-semibold">System Workflows</h2>
      <p className="text-muted-foreground text-sm">
        Prebuilt workflow templates - click to open and start using.
      </p>

      <div className="mt-4">
        {workflows.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <LayoutTemplate />
              </EmptyMedia>
              <EmptyTitle>No system workflows yet</EmptyTitle>
              <EmptyDescription>
                Prebuilt templates will show up here once available.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {/* WorkflowCard renders here once built */}
          </div>
        )}
      </div>
    </section>
  )
}
