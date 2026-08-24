"use server"

/**
 * Placeholder mutations for workflow cards.
 *
 * Every card affordance is already wired to one of these, so shipping a real
 * CRUD operation means filling in the body here — no component changes needed.
 */

const notImplemented = (action: string, payload: Record<string, unknown>) => {
  console.warn(`[flows] "${action}" is not implemented yet`, payload)
}

export async function openWorkflow(workflowId: string) {
  // TODO: replace with navigation to the workflow editor route.
  notImplemented("openWorkflow", { workflowId })
}

export async function renameWorkflow(workflowId: string) {
  notImplemented("renameWorkflow", { workflowId })
}

export async function duplicateWorkflow(workflowId: string) {
  notImplemented("duplicateWorkflow", { workflowId })
}

export async function exportWorkflowJson(workflowId: string) {
  notImplemented("exportWorkflowJson", { workflowId })
}

export async function deleteWorkflow(workflowId: string) {
  notImplemented("deleteWorkflow", { workflowId })
}

export async function uploadWorkflowThumbnail(workflowId: string) {
  // TODO: open a file picker here and stream the file to blob storage.
  notImplemented("uploadWorkflowThumbnail", { workflowId })
}

export async function selectWorkflowThumbnailAsset(workflowId: string) {
  notImplemented("selectWorkflowThumbnailAsset", { workflowId })
}
