import { LayoutTemplate } from "lucide-react"

import {
  WorkflowGrid,
  WorkflowGridEmpty,
} from "@/features/flows/ui/components/workflow-grid"
import { getSystemWorkflows } from "@/features/flows/lib/queries"

export async function SystemWorkflowsGrid() {
  const workflows = await getSystemWorkflows()

  return (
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
  )
}
