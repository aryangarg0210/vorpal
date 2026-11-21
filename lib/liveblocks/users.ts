import { clerkClient } from "@clerk/nextjs/server"
import { unstable_cache } from "next/cache"

/**
 * Maps Clerk identities onto the `UserMeta["info"]` shape declared in
 * `liveblocks.config.ts`. Every Liveblocks surface that shows a person — the
 * canvas cursors today, avatar stacks and comments later — reads from here.
 */

export type LiveblocksUserInfo = Liveblocks["UserMeta"]["info"]

// Spread far enough apart on the wheel to stay distinguishable at cursor size,
// and fixed rather than random so a person keeps one color across sessions.
const CURSOR_HUES = [210, 340, 25, 265, 150, 45, 300, 190]

/**
 * Deterministic per-user color. A hash rather than an index into the room's
 * connection list: connection order differs for every peer, so an index would
 * paint the same person a different color in each browser.
 */
function colorForUser(userId: string): string {
  let hash = 0
  for (let i = 0; i < userId.length; i++) {
    hash = (hash * 31 + userId.charCodeAt(i)) | 0
  }

  const hue = CURSOR_HUES[Math.abs(hash) % CURSOR_HUES.length]
  return `hsl(${hue}, 72%, 52%)`
}

function toUserInfo(
  userId: string,
  user: {
    firstName?: string | null
    lastName?: string | null
    imageUrl?: string | null
    identifier?: string | null
  }
): LiveblocksUserInfo {
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ")

  return {
    // Falls back through email to the raw id, because a nameless cursor label
    // is worse than an ugly one.
    name: fullName || user.identifier || userId,
    avatar: user.imageUrl ?? undefined,
    color: colorForUser(userId),
  }
}

/**
 * The signed-in user's info, for the auth endpoint.
 *
 * Cached because the endpoint runs on every token refresh of every open
 * canvas, and Clerk's Backend API is rate limited per instance. A renamed
 * user's cursor label catching up within minutes is an acceptable trade.
 */
export async function getLiveblocksUserInfo(
  userId: string
): Promise<LiveblocksUserInfo> {
  // Resolved here, outside the cache scope: `clerkClient()` reads request
  // headers for the keys the middleware forwarded, and Clerk throws a
  // `ClerkUseCacheError` when that happens inside `unstable_cache`. The cached
  // function closes over the client instead; the id in the key keeps entries
  // per user.
  const clerk = await clerkClient()

  return unstable_cache(
    async (): Promise<LiveblocksUserInfo> => {
      const user = await clerk.users.getUser(userId)

      return toUserInfo(userId, {
        firstName: user.firstName,
        lastName: user.lastName,
        imageUrl: user.imageUrl,
        identifier: user.primaryEmailAddress?.emailAddress,
      })
    },
    ["liveblocks-user-info", userId],
    { revalidate: 600 }
  )()
}

/**
 * Every member of an org as user info, keyed by user id.
 *
 * Cached per org: `resolveUsers` fires whenever someone new appears in a room,
 * and without this each call re-lists up to 500 memberships from Clerk. Entries
 * rather than a Map, because the cache stores JSON.
 */
async function getOrgUserInfo(
  orgId: string
): Promise<[string, LiveblocksUserInfo][]> {
  // Outside the cache scope for the same reason as `getLiveblocksUserInfo`.
  const clerk = await clerkClient()

  return unstable_cache(
    async (): Promise<[string, LiveblocksUserInfo][]> => {
      const memberships =
        await clerk.organizations.getOrganizationMembershipList({
          organizationId: orgId,
          limit: 500,
        })

      const entries: [string, LiveblocksUserInfo][] = []
      for (const membership of memberships.data) {
        const publicUserData = membership.publicUserData
        if (!publicUserData?.userId) continue
        entries.push([
          publicUserData.userId,
          toUserInfo(publicUserData.userId, publicUserData),
        ])
      }
      return entries
    },
    ["liveblocks-org-users", orgId],
    { revalidate: 300 }
  )()
}

/**
 * Resolves a batch of user ids for `resolveUsers`, scoped to one org.
 *
 * The lookup runs over the org's membership list instead of `users.getUserList`
 * so that an id from outside the org resolves to `null` rather than leaking a
 * name — the endpoint takes ids straight from the client, and Clerk ids are
 * guessable enough that this endpoint would otherwise be a directory of every
 * user in the instance.
 */
export async function resolveOrgUsers(
  orgId: string,
  userIds: string[]
): Promise<(LiveblocksUserInfo | null)[]> {
  const byUserId = new Map(await getOrgUserInfo(orgId))

  // Order matters: Liveblocks matches the result back to `userIds` by index.
  return userIds.map((userId) => byUserId.get(userId) ?? null)
}
