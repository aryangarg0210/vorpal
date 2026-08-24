import { WorkflowError } from "./errors"

export const WORKFLOW_NAME_MAX_LENGTH = 120
export const WORKFLOW_PAGE_SIZE = 24
const WORKFLOW_MAX_PAGE_SIZE = 100
const DEFAULT_WORKFLOW_NAME = "Untitled workflow"

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Guards the id before it reaches Postgres. Without this a junk id makes the
 * `uuid` cast raise 22P02 — a wasted round trip that surfaces as a 500 rather
 * than a "not found".
 */
export function assertWorkflowId(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new WorkflowError("validation", "That workflow could not be found.")
  }
  return value
}

export function assertOrgId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new WorkflowError(
      "unauthenticated",
      "Select an organization to continue."
    )
  }
  return value
}

export function normalizeWorkflowName(value: unknown): string {
  if (value === undefined || value === null || value === "") {
    return DEFAULT_WORKFLOW_NAME
  }
  if (typeof value !== "string") {
    throw new WorkflowError("validation", "Enter a workflow name.")
  }

  const name = value.trim().replace(/\s+/g, " ")
  if (name.length === 0) {
    throw new WorkflowError("validation", "Enter a workflow name.")
  }
  if (name.length > WORKFLOW_NAME_MAX_LENGTH) {
    throw new WorkflowError(
      "validation",
      `Keep the name under ${WORKFLOW_NAME_MAX_LENGTH} characters.`
    )
  }
  return name
}

/**
 * Escapes the LIKE metacharacters. A user typing "%" would otherwise widen the
 * pattern to match every row in the org instead of narrowing it.
 */
export function normalizeSearchTerm(value: unknown): string | null {
  if (typeof value !== "string") return null

  const term = value.trim().slice(0, WORKFLOW_NAME_MAX_LENGTH)
  if (term.length === 0) return null

  return term.replace(/[\\%_]/g, "\\$&")
}

/** Caps how much one caller can ask for, however the request was crafted. */
export function normalizeLimit(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return WORKFLOW_PAGE_SIZE
  }
  return Math.min(Math.max(Math.trunc(value), 1), WORKFLOW_MAX_PAGE_SIZE)
}
