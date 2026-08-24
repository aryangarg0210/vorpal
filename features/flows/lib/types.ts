export type WorkflowGraph = {
  nodes: unknown[]
  edges: unknown[]
}

/**
 * What the grid renders. `graph` is deliberately absent — it is an unbounded
 * jsonb blob, and a list query that drags it along would be dominated by bytes
 * nobody paints. Only `getWorkflowById` reads it.
 */
export type WorkflowSummary = {
  id: string
  name: string
  editedAt: string
  /** Templates are read-only for tenants, so the card derives its affordances from this. */
  isSystem: boolean
  thumbnailUrl?: string
}

/** A single workflow with its graph, for the editor route. */
export type WorkflowDetail = WorkflowSummary & {
  orgId: string | null
  userId: string | null
  createdAt: string
  graph: WorkflowGraph
}

export type WorkflowPage = {
  items: WorkflowSummary[]
  /** Opaque keyset cursor for the next page, or null when the list is exhausted. */
  nextCursor: string | null
}

export type WorkflowListOptions = {
  search?: string | null
  cursor?: string | null
  limit?: number
}

/**
 * Server Actions return this instead of throwing. A thrown error in a Server
 * Action reaches the client as an opaque digest, which gives the UI nothing to
 * show; a discriminated result lets the card surface the real message.
 */
export type ActionResult<T = void> =
  { ok: true; data: T } | { ok: false; error: string }
