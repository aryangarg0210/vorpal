import { LiveblocksError } from "@liveblocks/node"

import { getLiveblocks, isLiveblocksDevServer } from "./server"

/**
 * Room ids, and room operations that must run outside Next.js.
 *
 * Kept free of `next/*` imports: the Trigger.dev workers that purge deleted
 * workflows import this, and they have no Next.js runtime or cache behind
 * them. `rooms.ts` re-exports the id helpers for app code.
 */

/**
 * The Clerk org id is baked into the room id even though the room also carries
 * `organizationId`. It makes tenancy readable in the dashboard, and it is what
 * lets the dev server's access tokens grant a whole org with one pattern.
 */
export function workflowRoomId(workflowId: string, orgId: string): string {
  return `${orgId}:flow:${workflowId}`
}

/** Matches every workflow room belonging to one org. Access tokens only. */
export function orgRoomPattern(orgId: string): string {
  return `${orgId}:flow:*`
}

/**
 * Deletes a workflow's room, if it has one. A room that never existed — the
 * workflow was never opened, or this is the dev server — is not an error.
 */
export async function deleteWorkflowRoom(
  workflowId: string,
  orgId: string
): Promise<void> {
  if (isLiveblocksDevServer) return

  try {
    await getLiveblocks().deleteRoom(workflowRoomId(workflowId, orgId))
  } catch (error) {
    if (error instanceof LiveblocksError && error.status === 404) return
    throw error
  }
}
