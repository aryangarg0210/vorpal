/**
 * Starting a run, and everything that has to be true before one starts.
 *
 * The order matters and is not arbitrary:
 *
 *   1. **Snapshot first.** The canvas keeps moving; the run must not. Freezing
 *      the graph before anything else is what makes the trace mean something.
 *   2. **Plan before charging.** The user gets an immediate, specific verdict on
 *      an unrunnable graph instead of watching a run start and fail. The task
 *      plans again from the frozen snapshot, because this verdict was computed
 *      from a graph the client sent.
 *   3. **Row before trigger.** The `workflow_runs` row exists before the task is
 *      dispatched, so a trigger that fails leaves a visible failed run rather
 *      than nothing at all, and the task is handed a row id it can rely on.
 */

import { auth, runs, tasks } from "@trigger.dev/sdk"

// Type-only. Importing the task instance would pull the orchestrator, every
// executor and every provider SDK into the Next.js server bundle.
import type { workflowRunTask } from "@/trigger/workflow-run"

import { WorkflowError } from "../lib/errors"
// Registers every node type. The planner reads the registry and nothing else,
// so without this side-effect import each node is "unknown" and every graph
// is refused before it can run.
import "../nodes/definitions"
import type { PortValue } from "../nodes/registries"
import { MAX_DAILY_RUNS_PER_ORG, MAX_LIVE_RUNS_PER_ORG } from "./limits"
import { planExecution, type PlanIssue } from "./plan"
import { snapshotGraph } from "./snapshot"
import { workflowRunTags, workflowSubscriptionTag } from "./tags"
import {
  attachTriggerRun,
  createRun,
  countOrgRuns,
  ensureGraphSnapshot,
  findLiveRunByTriggerId,
  finishRun,
  stopPendingNodeRuns,
} from "./trace-repository"

export type StartRunInput = {
  orgId: string
  userId: string
  workflowId: string
  /** The live graph, straight from the canvas. Treated as untrusted. */
  graph: { nodes: unknown[]; edges: unknown[] }
  /** Values for the Request node's fields, keyed by their public labels. */
  input?: Record<string, PortValue>
}

export type StartRunResult =
  | {
      ok: true
      runId: string
      triggerRunId: string
      /** Scoped read token so the canvas can subscribe to this run's progress. */
      publicAccessToken: string
    }
  | { ok: false; issues: PlanIssue[] }

/** How long the canvas can watch a run before it needs a fresh token. */
const SUBSCRIPTION_TTL = "1h"

/**
 * How long a run may wait in the queue before Trigger.dev expires it.
 *
 * On the free plan's ten concurrent runs a backlog is realistic, and a run
 * that starts an hour after the user pressed Run is one nobody is watching.
 * Expired runs are reconciled by the `maintenance.stale-runs` sweep.
 */
const QUEUE_TTL = "1h"

export async function startWorkflowRun(
  input: StartRunInput
): Promise<StartRunResult> {
  const { orgId, userId, workflowId } = input

  const plan = planExecution(input.graph)
  if (!plan.runnable) {
    // Nothing is written and nothing is charged. The issues carry node and port
    // ids, so the canvas can mark the offending nodes rather than just toasting.
    return { ok: false, issues: plan.issues }
  }

  await assertOrgQuota(orgId)

  const snapshot = snapshotGraph(input.graph)
  await ensureGraphSnapshot(snapshot.hash, snapshot.graph)

  const { id: runId, createdAt } = await createRun({
    orgId,
    workflowId,
    userId,
    graphHash: snapshot.hash,
    values: input.input,
  })

  const handle = await tasks
    .trigger<typeof workflowRunTask>(
      "workflow.run",
      {
        runId,
        orgId,
        workflowId,
        userId,
        graphHash: snapshot.hash,
        runCreatedAt: createdAt.toISOString(),
        input: input.input,
      },
      {
        tags: workflowRunTags({ orgId, workflowId, runId, userId }),
        // Our run id, so a retrigger of the same row can never produce two runs.
        // Scoped to the run rather than globally: pressing Run again is a new
        // run, and should be.
        idempotencyKey: runId,
        ttl: QUEUE_TTL,
      }
    )
    .catch(async (error: unknown) => {
      // The row already exists, so a dispatch that fails must close it:
      // otherwise it sits in `queued` forever, counted as live by anything
      // that asks.
      await finishRun({
        runId,
        status: "failed",
        error: "The run could not be started. Please try again.",
        since: createdAt,
      })
      throw error
    })

  await attachTriggerRun(runId, handle.id)

  return {
    ok: true,
    runId,
    triggerRunId: handle.id,
    publicAccessToken: await createRunsToken(workflowId),
  }
}

/**
 * Refuses a run the org has no room for.
 *
 * A soft limit: two presses racing past the count can both start, which costs
 * one run over the ceiling rather than the lock that would prevent it.
 */
async function assertOrgQuota(orgId: string): Promise<void> {
  const { live, lastDay } = await countOrgRuns(orgId)

  if (live >= MAX_LIVE_RUNS_PER_ORG) {
    throw new WorkflowError(
      "rate_limited",
      `Your organization already has ${live} runs in progress. Wait for one to finish and try again.`
    )
  }
  if (lastDay >= MAX_DAILY_RUNS_PER_ORG) {
    throw new WorkflowError(
      "rate_limited",
      `Your organization has reached its limit of ${MAX_DAILY_RUNS_PER_ORG} runs a day.`
    )
  }
}

/**
 * A read-only token scoped to one workflow's runs.
 *
 * Scoped by *tag* rather than by run id so one token covers every run of the
 * workflow, including ones started later in the same session and ones started by
 * a collaborator — which is what lets the canvas hold a single subscription
 * instead of minting a token per press of Run.
 */
export async function createRunsToken(workflowId: string): Promise<string> {
  return auth.createPublicToken({
    scopes: { read: { tags: [workflowSubscriptionTag(workflowId)] } },
    expirationTime: SUBSCRIPTION_TTL,
  })
}

/**
 * Stops a live run of one workflow.
 *
 * The run is found by org and workflow before anything is cancelled, so an id
 * from the browser can only ever stop this tenant's run. The row is closed
 * here rather than left to the stale-run sweep: a cancellation does not reach
 * the orchestrator's `onFailure`, and the sweep would otherwise leave the run
 * counted against the org's live-run limit for up to half an hour.
 */
export async function cancelWorkflowRun(input: {
  orgId: string
  workflowId: string
  triggerRunId: string
}): Promise<void> {
  const run = await findLiveRunByTriggerId(input)
  if (!run) {
    throw new WorkflowError("not_found", "This run has already finished.")
  }

  await runs.cancel(input.triggerRunId)
  await stopPendingNodeRuns(run.id, run.createdAt)
  await finishRun({
    runId: run.id,
    status: "canceled",
    error: "The run was canceled.",
    since: run.createdAt,
  })
}
