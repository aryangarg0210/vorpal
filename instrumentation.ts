/**
 * Runs once when a server instance starts, before it takes requests.
 *
 * Only the Node.js runtime validates: it is the one that reads the secrets,
 * and the edge bundle cannot import zod's full build cheaply.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return

  const { assertServerEnv } = await import("./configs/env")
  assertServerEnv()
}
