/**
 * What a node declares about *running*, and the seams the executor plugs into.
 *
 * The definition says which task to trigger, how much of it may run at once and
 * what it costs. It does not say how to do the work: implementations live in a
 * separate registry that only server code imports. That inversion is the whole
 * point — the canvas can resolve, validate and price every node in the
 * catalogue without a single provider SDK reaching the browser bundle, and a
 * Trigger.dev worker can load the same definitions without React.
 */

import type { PortId, PortIssue, PortValue } from "./ports"

/**
 * Where the work happens.
 *
 * `task`   — triggers a Trigger.dev task. Everything that calls a provider,
 *   costs money, or can take longer than a request.
 * `inline` — pure, fast and dependency-free; the orchestrator evaluates it in
 *   place rather than paying for a run. Utility nodes only.
 * `passthrough` — moves values without computing: the Request node handing over
 *   its fields, the Response node collecting them.
 */
export type ExecutionRuntime = "task" | "inline" | "passthrough"

/**
 * The key a node's concurrency limit is bucketed by. Picking the right one is
 * what stops one tenant's sixty-image fan-out from consuming the provider quota
 * every other tenant is sharing.
 *
 * `provider` is usually right for an API node — the ceiling belongs to the
 * upstream rate limit, not to us — while `org` suits work that is expensive on
 * our own infrastructure.
 */
export type ConcurrencyScope = "global" | "provider" | "org" | "flow" | "node"

export type ConcurrencySpec = {
  scope: ConcurrencyScope
  limit: number
  /**
   * Extra discriminator folded into the queue key, typically the provider id,
   * so two nodes hitting the same upstream share one ceiling.
   */
  bucket?: string
}

export type RetrySpec = {
  maxAttempts: number
  minTimeoutMs?: number
  maxTimeoutMs?: number
  factor?: number
  /**
   * Error codes worth another attempt. An empty list means "retry anything the
   * task did not mark permanent"; listing codes keeps us from burning three
   * attempts and three charges on a prompt the provider will always refuse.
   */
  retryableCodes?: readonly string[]
}

/**
 * A cost estimate the canvas can compute without calling anything — the
 * "+0.005/M" badge in the node footer.
 *
 * Declarative rather than a callback, for the same reason validation is: a
 * definition that holds functions cannot be cached as JSON or read by anything
 * that is not this TypeScript program. `perUnit` against a unit the port values
 * imply covers every pricing model we have; anything genuinely bespoke belongs
 * in the task's own reporting, after the fact.
 */
export type PricingSpec = {
  currency: "USD"
  unit: "token" | "image" | "second" | "character" | "request" | "megapixel"
  /** Cost of one unit. Sub-cent values are expected; keep full precision. */
  perUnit: number
  /** Units per displayed quantity, e.g. 1_000_000 for a per-million-token badge. */
  displayPer?: number
  /** Charged even when the unit count is zero. */
  baseCost?: number
  /**
   * Input ports whose values change the estimate. The badge recomputes when one
   * of these changes and only then, so typing in a prompt does not re-price a
   * node priced per image.
   */
  dependsOn?: readonly PortId[]
}

export type ExecutionContract = {
  runtime: ExecutionRuntime
  /**
   * The Trigger.dev task id. Required for `runtime: "task"`, meaningless
   * otherwise. Kept as a plain string so this module never imports the SDK.
   */
  taskId?: string
  /** Groups nodes that share an upstream rate limit and a set of credentials. */
  provider?: string
  concurrency?: ConcurrencySpec
  retry?: RetrySpec
  /** Hard ceiling on one attempt. The executor cancels past it. */
  timeoutMs?: number
  /**
   * Whether identical inputs always produce identical outputs. False for
   * anything sampling from a model, which is what stops us serving a cached
   * completion to someone who pressed Run expecting a different one.
   */
  deterministic: boolean
  /**
   * Whether a successful result may be reused when the resolved inputs are
   * unchanged. Independent of `deterministic`: a non-deterministic node can
   * still be cacheable within a single run so a diamond in the graph does not
   * pay twice.
   */
  cacheable: boolean
  pricing?: PricingSpec
  /**
   * Credentials the node needs, by id. Resolved per organisation at run time;
   * the canvas uses the list to tell someone *before* they run that a key is
   * missing rather than after they have waited in a queue.
   */
  requiredCredentials?: readonly string[]
}

/* -------------------------------------------------------------------------- */
/* The executor seam                                                          */
/* -------------------------------------------------------------------------- */

/** Everything a node's implementation is handed. Serializable end to end. */
export type NodeExecutionInput = {
  nodeId: string
  nodeType: string
  variantId?: string
  /** Resolved port values: wired ones from upstream, the rest from the node. */
  values: Readonly<Record<PortId, PortValue>>
  /** Tenant and run context, for credential lookup and attribution. */
  context: {
    orgId: string
    userId: string
    workflowId: string
    runId: string
    /** Set on each branch of a `map` fan-out so a task can log its position. */
    itemIndex?: number
    itemCount?: number
  }
}

export type NodeExecutionOutput = {
  outputs: Record<PortId, PortValue>
  /** Reported by the task once the provider bills it, replacing the estimate. */
  costUsd?: number
  costUsdMicros?: number
  /** Surfaced in the run drawer; never shown on the node itself. */
  logs?: readonly string[]
}

/**
 * The contract an implementation satisfies. Implementations are registered by
 * node type in a server-only registry — importing this type costs the browser
 * nothing, importing an implementation would cost it a provider SDK.
 */
export type NodeExecutor = {
  type: string
  execute(input: NodeExecutionInput): Promise<NodeExecutionOutput>
}

/* -------------------------------------------------------------------------- */
/* Fan-out planning                                                           */
/* -------------------------------------------------------------------------- */

/**
 * How one node instance expands into runs.
 *
 * `single` — one run with the values as they are.
 * `map`    — one run per item of the mapped port, dispatched in parallel, with
 *   every output collected back into an array in input order. `port` names
 *   which input drove the split; `count` is how many runs that means, and may
 *   be 0 — an empty list is a legitimate result upstream, and the node's
 *   outputs are then empty arrays rather than the node being skipped.
 *
 * Produced by `planFanOut` and consumed by the orchestrator, so the decision is
 * made once, from the declaration, rather than re-derived at each dispatch.
 */
export type FanOutPlan =
  { kind: "single" } | { kind: "map"; port: PortId; count: number }

/**
 * Reads the resolved values against the ports' declared `fanOut` and decides
 * how many runs this node becomes.
 *
 * Exactly one port may drive a map. Two mapped ports arriving with lists is a
 * cartesian product nobody asked for and a bill nobody expects, so it is a
 * validation error rather than a silent zip.
 */
export function planFanOut(
  ports: readonly { id: PortId; fanOut: "broadcast" | "map" }[],
  values: Readonly<Record<PortId, PortValue>>
): { plan: FanOutPlan; issues: PortIssue[] } {
  // An empty array still counts as mapped. Treating it as unmapped would fall
  // through to `single` and run the node once holding `[]` — a model call on
  // zero images, billed, whose output nothing downstream can line up against.
  // `count: 0` says the honest thing: no runs, and every output an empty array.
  const mapped = ports.filter((port) => {
    if (port.fanOut !== "map") return false
    return Array.isArray(values[port.id])
  })

  if (mapped.length === 0) return { plan: { kind: "single" }, issues: [] }

  if (mapped.length > 1) {
    return {
      plan: { kind: "single" },
      issues: mapped.map((port) => ({
        portId: port.id,
        code: "items" as const,
        message:
          "Only one input can fan out at a time. Split this into separate nodes.",
      })),
    }
  }

  const port = mapped[0]
  const value = values[port.id] as unknown[]
  return {
    plan: { kind: "map", port: port.id, count: value.length },
    issues: [],
  }
}
