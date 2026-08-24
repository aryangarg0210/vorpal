import { formatDistanceToNowStrict } from "date-fns"

const JUST_NOW_MS = 60_000

/** Renders the card subtitle, e.g. "Edited just now" / "Edited 3 hours ago". */
export function formatEditedAt(editedAt: string) {
  const date = new Date(editedAt)
  if (Number.isNaN(date.getTime())) return "Edited recently"

  if (Date.now() - date.getTime() < JUST_NOW_MS) return "Edited just now"
  return `Edited ${formatDistanceToNowStrict(date, { addSuffix: true })}`
}
