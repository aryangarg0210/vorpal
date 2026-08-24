import { LayoutTemplate } from "lucide-react"

import {
  WorkflowGrid,
  WorkflowGridEmpty,
} from "@/features/flows/ui/components/workflow-grid"
import { getSystemWorkflows } from "@/features/flows/lib/queries"

export async function SystemWorkflowsSection() {
  const workflows = await getSystemWorkflows()

  return (
    <section>
      <h2 className="text-lg font-semibold">System Workflows</h2>
      <p className="text-sm text-muted-foreground">
        Prebuilt workflow templates - click to open and start using.
      </p>

      <div className="mt-4">
        <WorkflowGrid
          workflows={workflows}
          empty={
            <WorkflowGridEmpty
              icon={<LayoutTemplate />}
              title="No system workflows yet"
              description="Prebuilt templates will show up here once available."
            />
          }
        />
      </div>
    </section>
  )
}
