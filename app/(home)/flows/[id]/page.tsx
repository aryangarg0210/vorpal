import { notFound } from "next/navigation"
import { auth } from "@clerk/nextjs/server"
import type { Metadata } from "next"
import { Play } from "lucide-react"

import { Button } from "@/components/ui/button"
import { WorkflowError } from "@/features/flows/lib/errors"
import { getActiveOrgId, getWorkflowById } from "@/features/flows/lib/queries"
import { WorkflowCanvas } from "@/features/flows/ui/canvas/workflow-canvas"
import { WorkflowOverview } from "@/features/flows/ui/components/workflow-overview"
import {
  RightSidebar,
  RightSidebarInset,
  RightSidebarProvider,
} from "@/features/flows/ui/right-sidebar"

type WorkflowPageProps = {
  params: Promise<{ id: string }>
}

/**
 * Loads a workflow for the active org, or `null` when it does not exist there.
 * `getWorkflowById` is memoized per request, so `generateMetadata` and the page
 * share one database round trip rather than each paying for their own.
 */
async function loadWorkflow(id: string) {
  const orgId = await getActiveOrgId()
  if (!orgId) return null

  try {
    return await getWorkflowById(id, orgId)
  } catch (error) {
    // A workflow that belongs to another org is indistinguishable from one that
    // never existed — that is the point. Anything else is a real fault.
    if (error instanceof WorkflowError && error.code !== "validation") {
      if (error.code === "not_found") return null
    }
    if (error instanceof WorkflowError && error.code === "validation") {
      return null
    }
    throw error
  }
}

export async function generateMetadata({
  params,
}: WorkflowPageProps): Promise<Metadata> {
  const { id } = await params
  const workflow = await loadWorkflow(id)

  return { title: workflow ? workflow.name : "Workflow not found" }
}

export default async function WorkflowPage({ params }: WorkflowPageProps) {
  await auth.protect()

  const { id } = await params
  const workflow = await loadWorkflow(id)

  if (!workflow) notFound()

  // The canvas is a client component; the graph is handed to it as the initial
  // value only. Persisting edits back is a later change — this route still owns
  // loading and tenancy, and nothing below it talks to the database.
  return (
    <RightSidebarProvider>
      <RightSidebarInset
        toolbar={
          <Button size="sm">
            <Play data-icon="inline-start" />
            Run
          </Button>
        }
      >
        <WorkflowCanvas graph={workflow.graph} />
      </RightSidebarInset>
      <RightSidebar>
        <WorkflowOverview />
      </RightSidebar>
    </RightSidebarProvider>
  )
}
