export type WorkflowErrorCode =
  | "validation"
  | "unauthenticated"
  | "not_found"
  | "rate_limited"
  | "forbidden"

/**
 * Errors that are safe to show a user verbatim. Anything else that escapes the
 * repository is logged server-side and replaced with a generic message, so we
 * never leak a Postgres error string to the browser.
 */
export class WorkflowError extends Error {
  constructor(
    readonly code: WorkflowErrorCode,
    message: string
  ) {
    super(message)
    this.name = "WorkflowError"
  }
}
