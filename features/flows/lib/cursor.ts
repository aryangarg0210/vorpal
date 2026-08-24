import { assertWorkflowId } from "./validation"

export type WorkflowCursor = {
  /**
   * The raw Postgres text form of `edited_at`, kept as a string on purpose. A
   * JS `Date` truncates to milliseconds, and comparing a truncated bound
   * against microsecond-precision rows silently skips them at page boundaries.
   */
  editedAt: string
  id: string
}

export function encodeWorkflowCursor(cursor: WorkflowCursor): string {
  return Buffer.from(`${cursor.editedAt}|${cursor.id}`, "utf8").toString(
    "base64url"
  )
}

/**
 * Cursors arrive from the URL and from the client, so a malformed one is
 * ordinary traffic rather than an exception: fall back to the first page.
 */
export function decodeWorkflowCursor(
  raw: string | null | undefined
): WorkflowCursor | null {
  if (!raw) return null

  try {
    const [editedAt, id] = Buffer.from(raw, "base64url")
      .toString("utf8")
      .split("|")

    if (!editedAt || !id) return null
    if (Number.isNaN(Date.parse(editedAt))) return null
    assertWorkflowId(id)

    return { editedAt, id }
  } catch {
    return null
  }
}
