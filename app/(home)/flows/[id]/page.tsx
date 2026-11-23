import { notFound } from "next/navigation"
import { auth } from "@clerk/nextjs/server"
import type { Metadata } from "next"
import { getOrCreateWorkflowRoom } from "@/lib/liveblocks/rooms"
import { createRunsToken } from "@/features/flows/execution/run-service"
import { WorkflowValidationProvider } from "@/features/flows/execution/ui/graph-validation"
import { WorkflowRunButton } from "@/features/flows/execution/ui/run-button"
import { RunPanelProvider } from "@/features/flows/execution/ui/run-panel/run-panel-context"
import { WorkflowValidationStatus } from "@/features/flows/execution/ui/validation-status"
import { WorkflowRunsProvider } from "@/features/flows/execution/ui/run-provider"
import { WorkflowError } from "@/features/flows/lib/errors"
import { getActiveOrgId, getWorkflowById } from "@/features/flows/lib/queries"
import { WorkflowAvatarStack } from "@/features/flows/ui/canvas/workflow-avatar-stack"
import { WorkflowCanvas } from "@/features/flows/ui/canvas/workflow-canvas"
import { WorkflowCanvasProvider } from "@/features/flows/ui/canvas/workflow-canvas-provider"
import { UseTemplateButton } from "@/features/flows/ui/canvas/use-template-button"
import { WorkflowRoom } from "@/features/flows/ui/canvas/workflow-room"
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

  // `auth()` is memoized per request, so this is the same call `loadWorkflow`
  // already made rather than a second round trip.
  const orgId = await getActiveOrgId()
  if (!orgId) notFound()

  // The room has to exist before the browser tries to join it: under ID token
  // auth the room's own permissions decide who gets in, and a room that does
  // not exist admits nobody. Creating it here — rather than at workflow-create
  // time — also covers workflows that predate Liveblocks.
  // Both prepared before render and independent of each other. The token is
  // read-only and scoped to this workflow's runs; the canvas holds one
  // subscription on it for as long as it is open.
  const [roomId, runsToken] = await Promise.all([
    getOrCreateWorkflowRoom(workflow.id, orgId),
    createRunsToken(workflow.id),
  ])

  // The stored `graph` is handed down as a seed only. Once the room's storage
  // has been written to, Liveblocks is the source of truth for the canvas and
  // the jsonb column stops tracking it; syncing it back is a later change.
  // The room wraps the whole route, not just the canvas: the toolbar floats
  // over the canvas but is rendered by `RightSidebarInset` as its sibling, so
  // the avatar stack can only read presence from up here.
  return (
    <WorkflowRoom roomId={roomId}>
      <WorkflowRunsProvider workflowId={workflow.id} accessToken={runsToken}>
        <WorkflowCanvasProvider>
          <WorkflowValidationProvider>
            <RunPanelProvider>
              <RightSidebarProvider>
                <RightSidebarInset
                  // Presence sits outside the toolbar's box — it says who is
                  // here, it is not something to click.
                  toolbarLeading={<WorkflowAvatarStack />}
                  toolbar={
                    // A template is copied, not run: it belongs to no org, so
                    // Run would be refused. See `UseTemplateButton`.
                    workflow.isSystem ? (
                      <UseTemplateButton workflowId={workflow.id} />
                    ) : (
                      <>
                        <WorkflowValidationStatus />
                        <WorkflowRunButton />
                      </>
                    )
                  }
                >
                  <WorkflowCanvas
                    graph={workflow.graph}
                    workflowId={workflow.id}
                    name={workflow.name}
                    editable={!workflow.isSystem}
                  />
                </RightSidebarInset>
                <RightSidebar>
                  <WorkflowOverview />
                </RightSidebar>
              </RightSidebarProvider>
            </RunPanelProvider>
          </WorkflowValidationProvider>
        </WorkflowCanvasProvider>
      </WorkflowRunsProvider>
    </WorkflowRoom>
  )
}
