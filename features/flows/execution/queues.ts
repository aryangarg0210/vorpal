/**
 * Turning a node's declared `ConcurrencySpec` into the queue a child run is
 * dispatched onto.
 *
 * Trigger.dev gives two knobs and they compose: a **queue** carries the limit,
 * and a **concurrencyKey** splits that queue into one independent queue per
 * distinct key value. So "fifty at a time, per organisation" is the queue
 * `org-llm-chat` with a limit of 50 and a key of the org id — every tenant gets
 * their own fifty, and no tenant can see another's.
 *
 * The scope on the spec decides which of those two the limit is attached to,
 * and that choice is the whole design:
 *
 *   `global` / `provider` — no key, so **one** ceiling shared by every tenant in
 *     the environment. Right when the limit is not ours to set: a provider's
 *     rate limit applies to our API key, so ten thousand organisations calling
 *     Gemini share the one budget the provider gave us.
 *   `org` / `flow` / `node` — keyed, so the limit is *per* org, per flow, or per
 *     node instance. Right when the resource being protected is our own.
 *
 * The trade is fairness against fidelity, and it is worth being explicit about:
 * an unkeyed provider queue models the upstream limit honestly but lets one
 * tenant's sixty-image fan-out sit in front of everyone else's work. A keyed
 * org queue guarantees fairness but no longer bounds total upstream load, so
 * provider 429s become the retry layer's problem instead of the queue's.
 */

import type { ConcurrencySpec } from "../nodes/registries"

export type QueueAssignment = {
  name: string
  concurrencyLimit: number
  /** Absent for an unkeyed queue, where the limit is shared by everyone. */
  concurrencyKey?: string
}

export type QueueContext = {
  orgId: string
  workflowId: string
  nodeId: string
  nodeType: string
  provider?: string
}

/**
 * The tenant-independent half: everything needed to *declare* the queue.
 *
 * Split out because the two halves are needed at different times. A queue's name
 * and limit are properties of the node type and are known at build time, so the
 * task declares them — which is the only place a limit can be declared, since
 * batch dispatch accepts a queue *name* and nothing else. The key is per
 * dispatch and supplied there.
 */
export type QueueDeclaration = {
  name: string
  concurrencyLimit: number
}

export function queueDeclarationFor(
  spec: ConcurrencySpec | undefined,
  node: { nodeType: string; provider?: string }
): QueueDeclaration | undefined {
  const assignment = queueFor(spec, {
    orgId: "",
    workflowId: "",
    nodeId: "",
    nodeType: node.nodeType,
    provider: node.provider,
  })
  if (!assignment) return undefined
  return {
    name: assignment.name,
    concurrencyLimit: assignment.concurrencyLimit,
  }
}

/**
 * Queue names are visible in the Trigger.dev dashboard and are matched exactly
 * by the queue management API, so they are normalized to a conservative charset
 * rather than passed through with whatever a node type or provider id contains.
 */
function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "default"
  )
}

/**
 * The queue for one node's child runs.
 *
 * `bucket` on the spec wins over the derived name, which is how two different
 * node types that hit one upstream — say a chat node and an embeddings node on
 * the same provider — are made to share a single ceiling instead of getting one
 * each and quietly doubling the load we promised that provider.
 */
export function queueFor(
  spec: ConcurrencySpec | undefined,
  context: QueueContext
): QueueAssignment | undefined {
  // No declared limit means the task's own queue applies. Returning undefined
  // rather than inventing a queue keeps the task definition authoritative.
  if (!spec) return undefined

  const bucket = spec.bucket ?? context.provider ?? context.nodeType

  switch (spec.scope) {
    case "global":
      return { name: `global-${slug(bucket)}`, concurrencyLimit: spec.limit }

    case "provider":
      return {
        name: `provider-${slug(context.provider ?? bucket)}`,
        concurrencyLimit: spec.limit,
      }

    case "org":
      return {
        name: `org-${slug(bucket)}`,
        concurrencyLimit: spec.limit,
        concurrencyKey: context.orgId,
      }

    case "flow":
      return {
        name: `flow-${slug(bucket)}`,
        concurrencyLimit: spec.limit,
        // Scoped by org as well as flow: workflow ids are unique already, but
        // including the org keeps every key in the system prefixed by its
        // tenant, which is what makes a stray key readable in a dashboard.
        concurrencyKey: `${context.orgId}:${context.workflowId}`,
      }

    case "node":
      return {
        name: `node-${slug(bucket)}`,
        concurrencyLimit: spec.limit,
        concurrencyKey: `${context.orgId}:${context.workflowId}:${context.nodeId}`,
      }
  }
}
