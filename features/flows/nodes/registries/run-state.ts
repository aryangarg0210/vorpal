/**
 * The lifecycle a node instance moves through during a run, and the glow the
 * canvas paints for each state.
 *
 * Shared rather than UI-local because the executor is the authority on it: a
 * Trigger.dev task reports a transition, the canvas receives it over Liveblocks
 * and paints. Both sides agreeing on the same closed set is what keeps a state
 * the worker can emit from being one the canvas cannot render.
 */

export const NODE_RUN_STATES = [
  "idle",
  "queued",
  "running",
  "succeeded",
  "failed",
  "stopped",
  "skipped",
] as const

export type NodeRunState = (typeof NODE_RUN_STATES)[number]

export type NodeRunStateSpec = {
  id: NodeRunState
  label: string
  /**
   * Border and glow token. Same literal-value reasoning as port colours: the
   * canvas needs it as a CSS value, and the run log wants the same one.
   */
  color: string
  /** Whether the canvas animates the glow — reserved for in-flight work. */
  pulse: boolean
  /** No further transition without a new run. Drives cache and retry decisions. */
  terminal: boolean
}

export const NODE_RUN_STATE_SPECS: Readonly<
  Record<NodeRunState, NodeRunStateSpec>
> = {
  /** Never run, or reset by an upstream edit. No glow at all. */
  idle: {
    id: "idle",
    label: "Idle",
    color: "transparent",
    pulse: false,
    terminal: true,
  },
  /** Accepted by the executor, waiting on a concurrency slot. */
  queued: {
    id: "queued",
    label: "Queued",
    color: "#a1a1aa",
    pulse: true,
    terminal: false,
  },
  running: {
    id: "running",
    label: "Running",
    color: "#3b82f6",
    pulse: true,
    terminal: false,
  },
  succeeded: {
    id: "succeeded",
    label: "Executed",
    color: "#22c55e",
    pulse: false,
    terminal: true,
  },
  failed: {
    id: "failed",
    label: "Error",
    color: "#ef4444",
    pulse: false,
    terminal: true,
  },
  /** Cancelled by a person, or by the run being aborted around it. */
  stopped: {
    id: "stopped",
    label: "Stopped",
    color: "#f59e0b",
    pulse: false,
    terminal: true,
  },
  /**
   * Not reached: an upstream branch did not select it, or its inputs were
   * identical to a cached run. Distinct from `idle` so the canvas can grey the
   * node during a run rather than leaving it looking un-started.
   */
  skipped: {
    id: "skipped",
    label: "Skipped",
    color: "#71717a",
    pulse: false,
    terminal: true,
  },
}

/**
 * Legal transitions. Enforced where run events are applied, so an out-of-order
 * event — and with a distributed executor there will be out-of-order events —
 * is dropped rather than dragging a finished node back to "running".
 */
const TRANSITIONS: Readonly<Record<NodeRunState, readonly NodeRunState[]>> = {
  idle: ["queued", "running", "skipped"],
  queued: ["running", "stopped", "skipped", "failed"],
  running: ["succeeded", "failed", "stopped"],
  succeeded: ["idle", "queued"],
  failed: ["idle", "queued"],
  stopped: ["idle", "queued"],
  skipped: ["idle", "queued"],
}

export function canTransition(from: NodeRunState, to: NodeRunState): boolean {
  return from === to || TRANSITIONS[from].includes(to)
}

export function isRunning(state: NodeRunState): boolean {
  return state === "queued" || state === "running"
}

/**
 * Per-node run telemetry. Lives on the node instance and is written only by the
 * executor; the canvas treats it as read-only.
 */
export type NodeRunStatus = {
  state: NodeRunState
  /** The Trigger.dev run backing this node, for deep-linking and cancellation. */
  runId?: string
  startedAt?: string
  finishedAt?: string
  /** Human-readable failure, already scrubbed of anything provider-internal. */
  error?: string
  /**
   * Progress through a `map` fan-out — "3 of 12 images done" — so a long
   * parallel node shows movement rather than sitting on "running".
   */
  progress?: { completed: number; total: number }
  /** Actual cost of the last run, once the provider reports it. */
  costUsd?: number
}

export const IDLE_RUN_STATUS: NodeRunStatus = { state: "idle" }
