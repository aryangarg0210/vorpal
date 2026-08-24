import { Building2, Workflow } from "lucide-react"

import { WorkflowGridEmpty } from "@/features/flows/ui/components/workflow-grid"
import { WorkflowList } from "@/features/flows/ui/components/workflow-list"
import { getActiveOrgId, getAllWorkflows } from "@/features/flows/lib/queries"

export async function YourWorkflowsGrid({ search }: { search: string | null }) {
  const orgId = await getActiveOrgId()

  if (!orgId) {
    return (
      <WorkflowGridEmpty
        icon={<Building2 />}
        title="No organization selected"
        description="Workflows belong to an organization. Pick one to see them."
      />
    )
  }

  const page = await getAllWorkflows(orgId, { search })

  return (
    <WorkflowList
      page={page}
      search={search}
      empty={
        <WorkflowGridEmpty
          icon={<Workflow />}
          title={search ? "No matching workflows" : "No workflows yet"}
          description={
            search
              ? `Nothing in this organization matches "${search}".`
              : "Create a workflow to see it listed here."
          }
        />
      }
    />
  )
}
