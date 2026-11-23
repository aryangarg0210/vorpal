import type { PlanOptions } from "./plan"

/**
 * `path` runs a node and everything feeding it; `node` re-runs only that node,
 * reusing its task-backed ancestors' outputs from their last successful run.
 */
export type RunScope =
  | { kind: "all" }
  | { kind: "path"; nodeId: string }
  | { kind: "node"; nodeId: string }

export const FULL_RUN: RunScope = { kind: "all" }

/** The run-metadata key the scope is stamped under, read by the canvas. */
export const RUN_SCOPE_METADATA_KEY = "scope"

export function parseRunScope(value: unknown): RunScope {
  if (typeof value !== "object" || value === null) return FULL_RUN
  const { kind, nodeId } = value as { kind?: unknown; nodeId?: unknown }
  if ((kind === "path" || kind === "node") && typeof nodeId === "string") {
    return { kind, nodeId }
  }
  return FULL_RUN
}

export function planOptionsFor(scope: RunScope): PlanOptions {
  return scope.kind === "all" ? {} : { target: scope.nodeId }
}
