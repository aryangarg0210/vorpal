import { notFound } from "next/navigation"
import { auth } from "@clerk/nextjs/server"
import type { Metadata } from "next"

import { WorkflowError } from "@/features/flows/lib/errors"
import { getActiveOrgId, getWorkflowById } from "@/features/flows/lib/queries"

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

  // Intentionally blank: the editor canvas mounts here once it exists. The
  // workflow (including its graph) is already loaded and tenancy is enforced,
  // so building on top of this is a rendering change, not a data change.
  return <div className="flex-1" />
}
