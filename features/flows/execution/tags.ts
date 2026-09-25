/**
 * The tag vocabulary every run is filed under.
 *
 * Tags are the only index Trigger.dev gives us across runs, so they are how the
 * canvas subscribes ("every run of this workflow"), how support answers "what
 * did this org do today", and how a node's child run is found from its parent.
 * Choosing them once, here, is what keeps `flow:` from becoming `workflow:` in
 * the third place somebody writes a trigger call — a typo that does not fail,
 * it just makes the run invisible to the subscription that was looking for it.
 *
 * Two hard limits from the platform shape this module, and both fail *quietly*:
 * a run may carry at most **10 tags**, each **1–128 characters**, and tags past
 * the tenth are logged and dropped rather than rejected. So the builders below
 * stay well inside ten, and `buildTags` enforces the ceiling itself rather than
 * trusting a caller to have counted.
 */

/**
 * Prefixes, as literals so a subscriber and a publisher cannot disagree.
 *
 * `run` is *our* run id, not Trigger's. The two are different keys for the same
 * thing and both matter: Trigger's is how you open its dashboard, ours is how
 * you find the row that owns the trace.
 */
export const TAG_PREFIX = {
  org: "org",
  flow: "flow",
  run: "run",
  user: "user",
  node: "node",
  type: "type",
  variant: "variant",
  provider: "provider",
} as const

export type TagPrefix = (typeof TAG_PREFIX)[keyof typeof TAG_PREFIX]

/** Trigger.dev rejects a tag longer than this, so ids are clipped to fit. */
const MAX_TAG_LENGTH = 128

/** And ignores every tag past this one, without failing the trigger call. */
const MAX_TAGS = 10

export function tag(prefix: TagPrefix, value: string): string {
  return `${prefix}:${value}`.slice(0, MAX_TAG_LENGTH)
}

/**
 * Drops empties and duplicates, then clamps to the platform ceiling.
 *
 * Order is significance order: callers list the tags they most need to query by
 * first, because those are the ones that survive if a future caller adds an
 * eleventh.
 */
export function buildTags(
  candidates: readonly (string | undefined)[]
): string[] {
  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (!candidate) continue
    const [, value] = candidate.split(":", 2)
    // A prefix with nothing after it matches every run of that prefix in the
    // dashboard's filter, which is worse than not tagging at all.
    if (!value) continue
    seen.add(candidate.slice(0, MAX_TAG_LENGTH))
    if (seen.size === MAX_TAGS) break
  }
  return [...seen]
}

/** Tags for the orchestrating run — the one the canvas subscribes to. */
export function workflowRunTags(args: {
  orgId: string
  workflowId: string
  runId: string
  userId?: string
}): string[] {
  return buildTags([
    tag("flow", args.workflowId),
    tag("run", args.runId),
    tag("org", args.orgId),
    args.userId ? tag("user", args.userId) : undefined,
  ])
}

/**
 * Tags for one node's child run.
 *
 * It repeats the run tag on purpose. A child that only carried `node:` would be
 * unfindable from the run that owns it, and the run drawer needs exactly that
 * lookup to attach a child's logs to the step it belongs to.
 *
 * It must *not* carry `flow:`. That tag is the canvas subscription, and a child
 * filed under it streams every node run of a sixty-way fan-out to every open
 * canvas — and, being newer than its orchestrator, is what "the latest run"
 * would resolve to, painting no node states at all. The flow is one hop away
 * through the run.
 *
 * `itemIndex` is deliberately *not* a tag. A sixty-way fan-out would file sixty
 * distinct tags against one workflow, and the tag list is a query vocabulary,
 * not a place to record data — the index lives on the payload and in the trace
 * row, where it can be read without being enumerated.
 */
export function nodeRunTags(args: {
  orgId: string
  runId: string
  nodeId: string
  nodeType: string
  variantId?: string
  provider?: string
}): string[] {
  return buildTags([
    tag("run", args.runId),
    tag("node", args.nodeId),
    tag("org", args.orgId),
    tag("type", args.nodeType),
    args.variantId ? tag("variant", args.variantId) : undefined,
    args.provider ? tag("provider", args.provider) : undefined,
  ])
}

/** The tag the canvas subscribes to for every run of one workflow. */
export function workflowSubscriptionTag(workflowId: string): string {
  return tag("flow", workflowId)
}

/** The tag that gathers one run's orchestrator and all of its node children. */
export function runSubscriptionTag(runId: string): string {
  return tag("run", runId)
}
