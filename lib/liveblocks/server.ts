import { Liveblocks } from "@liveblocks/node"

/**
 * The server-side Liveblocks client. Only ever imported from route handlers and
 * Server Components — it carries the secret key, which must never reach a
 * client bundle.
 */

/**
 * Set by `liveblocks dev`, which injects it into the command it runs. Its
 * presence is what tells the app it is talking to the local dev server rather
 * than the hosted service, and it is the only switch that decides between the
 * two auth strategies below.
 */
export const LIVEBLOCKS_BASE_URL = process.env.LIVEBLOCKS_BASE_URL

/**
 * The local dev server does not implement ID token authentication yet, and it
 * ignores room permissions and metadata outright. So the auth endpoint issues
 * access tokens when pointed at it, and ID tokens everywhere else. Both are
 * signed with the secret key; neither path uses a public API key.
 *
 * https://liveblocks.io/docs/tools/dev-server
 */
export const isLiveblocksDevServer = Boolean(LIVEBLOCKS_BASE_URL)

let client: Liveblocks | undefined

export function getLiveblocks(): Liveblocks {
  if (client) return client

  const secret = process.env.LIVEBLOCKS_SECRET_KEY
  if (!secret) {
    throw new Error(
      "LIVEBLOCKS_SECRET_KEY is not set. Add it to .env.local from " +
        "https://liveblocks.io/dashboard/apikeys, or start the app with " +
        "`pnpm dev:liveblocks` to use the local dev server."
    )
  }

  client = new Liveblocks({
    secret,
    // Undefined against the hosted service, which is what the SDK expects.
    baseUrl: LIVEBLOCKS_BASE_URL,
  })

  return client
}
