import { WorkflowError } from "../../lib/errors"

/**
 * Keyset cursor for a workflow's run history: the last row's position in
 * `workflow_runs_workflow_created_at_idx`, which orders by
 * `(created_at desc, id desc)`.
 *
 * `createdAt` is the raw Postgres text form, never a JS `Date`. A `Date` drops
 * the microseconds, and a millisecond bound compared against microsecond rows
 * silently skips runs at page boundaries. Same reasoning as the workflow list
 * cursor in `lib/cursor.ts`.
 */
export type RunCursor = { createdAt: string; id: string }

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function encodeRunCursor(cursor: RunCursor): string {
  return Buffer.from(`${cursor.createdAt}|${cursor.id}`, "utf8").toString(
    "base64url"
  )
}

/**
 * A cursor comes back from the browser, so a malformed one is ordinary traffic:
 * it reads as "first page", not as an error.
 */
export function decodeRunCursor(
  raw: string | null | undefined
): RunCursor | null {
  if (!raw) return null

  try {
    const [createdAt, id] = Buffer.from(raw, "base64url")
      .toString("utf8")
      .split("|")

    if (!createdAt || !id) return null
    if (Number.isNaN(Date.parse(createdAt))) return null
    if (!UUID_PATTERN.test(id)) return null

    return { createdAt, id }
  } catch {
    return null
  }
}

/** Guards a run id before it reaches a `uuid` cast, which would raise 22P02. */
export function assertRunId(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new WorkflowError("not_found", "That run could not be found.")
  }
  return value
}
