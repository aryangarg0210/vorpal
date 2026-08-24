import { auth } from "@clerk/nextjs/server"

import { orgRoomPattern } from "@/lib/liveblocks/rooms"
import { getLiveblocks, isLiveblocksDevServer } from "@/lib/liveblocks/server"
import { getLiveblocksUserInfo } from "@/lib/liveblocks/users"

/**
 * Liveblocks auth endpoint.
 *
 * Clerk is the only source of identity here: the client sends nothing that is
 * trusted, and both the user id and the org come from the session cookie. A
 * signed-in user with no active org is refused, because every room in this app
 * is org-scoped and there is nothing they could be authorized for.
 */
export async function POST() {
  const { userId, orgId } = await auth()

  if (!userId || !orgId) {
    return new Response("Unauthorized", { status: 403 })
  }

  const liveblocks = getLiveblocks()
  const userInfo = await getLiveblocksUserInfo(userId)

  // Access tokens: the local dev server has no ID token support yet, and it
  // ignores the room permissions ID tokens rely on. The grant is named here
  // instead — every workflow room under the caller's org and no other.
  if (isLiveblocksDevServer) {
    const session = liveblocks.prepareSession(userId, {
      userInfo,
      organizationId: orgId,
    })
    session.allow(orgRoomPattern(orgId), ["*:write"])

    const { status, body } = await session.authorize()
    return new Response(body, { status })
  }

  // ID tokens: the token asserts who the user is, and the room decides what
  // that identity may do. `groupIds` carries the Clerk org id, which is the
  // group `getOrCreateWorkflowRoom` grants write access to.
  const { status, body } = await liveblocks.identifyUser(
    { userId, groupIds: [orgId], organizationId: orgId },
    { userInfo }
  )

  return new Response(body, { status })
}
