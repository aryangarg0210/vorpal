import { LiveblocksError } from "@liveblocks/node"
import { unstable_cache } from "next/cache"

import { getLiveblocks, isLiveblocksDevServer } from "./server"

/**
 * Room identity and permissions for workflow canvases.
 *
 * ID token auth means the room — not the client — is the authority on who may
 * join, so every room has to exist before anyone opens it. Rooms are created
 * lazily on first open rather than at workflow-create time, which keeps rooms
 * out of the create path and heals workflows that predate Liveblocks.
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
 * Ensures the room for a workflow exists, and returns its id.
 *
 * The room is private by default (`defaultAccesses: []`) and opened up to a
 * single group whose id is the Clerk org id — so membership of the Clerk org
 * is exactly what grants write access, with no per-user grants to keep in sync
 * as people join and leave.
 */
export async function getOrCreateWorkflowRoom(
  workflowId: string,
  orgId: string
): Promise<string> {
  const roomId = workflowRoomId(workflowId, orgId)

  // The dev server ignores permissions and metadata, and its access tokens
  // already carry the grant, so creating the room there buys nothing.
  if (isLiveblocksDevServer) return roomId

  await ensureRoom(roomId, workflowId, orgId)
  return roomId
}

/**
 * The Liveblocks call, cached per room.
 *
 * A room's settings never change after creation, so once one exists every
 * later page open would be an API round trip that learns nothing. The cache
 * holds only success — a throw is not cached — so a failed create is retried
 * on the next open.
 */
const ensureRoom = unstable_cache(
  async (roomId: string, workflowId: string, orgId: string) => {
    await createRoom(roomId, workflowId, orgId)
    return true
  },
  ["liveblocks-room"],
  { revalidate: 86_400 }
)

async function createRoom(
  roomId: string,
  workflowId: string,
  orgId: string
): Promise<void> {
  try {
    await getLiveblocks().getOrCreateRoom(roomId, {
      defaultAccesses: [],
      groupsAccesses: { [orgId]: ["*:write"] },
      organizationId: orgId,
      metadata: { workflowId, orgId },
    })
  } catch (error) {
    if (error instanceof LiveblocksError) {
      throw new Error(
        `Could not open the collaborative room for this workflow (${error.status}): ${error.message}`,
        { cause: error }
      )
    }
    throw error
  }
}
