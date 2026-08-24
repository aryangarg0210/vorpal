import { auth } from "@clerk/nextjs/server"

import { resolveOrgUsers } from "@/lib/liveblocks/users"

/**
 * Backs `resolveUsers` on the client: turns the user ids Liveblocks reports in
 * a room into names, avatars and colors. Resolution is scoped to the caller's
 * own org, so this cannot be used to look up people outside it.
 */
export async function POST(request: Request) {
  const { userId, orgId } = await auth()

  if (!userId || !orgId) {
    return new Response("Unauthorized", { status: 403 })
  }

  const body: unknown = await request.json()
  const userIds = (body as { userIds?: unknown })?.userIds

  if (!Array.isArray(userIds) || userIds.some((id) => typeof id !== "string")) {
    return Response.json(
      { error: "Expected { userIds: string[] }" },
      { status: 400 }
    )
  }

  return Response.json({ users: await resolveOrgUsers(orgId, userIds) })
}
