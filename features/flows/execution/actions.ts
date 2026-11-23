"use server"

import { auth as clerkAuth } from "@clerk/nextjs/server"

import { WorkflowError } from "../lib/errors"
import { assertWorkflowOwned } from "../lib/service"
import type { ActionResult } from "../lib/types"
import type { PortValue } from "../nodes/registries"
import { getNodeRunValue, getRunTrace, listRunHistory } from "./history/service"
import type { RunHistoryPage, RunTrace } from "./history/types"
import { parseRunScope } from "./run-scope"
import {
  cancelWorkflowRun,
  createRunsToken,
  startWorkflowRun,
  type StartRunResult,
} from "./run-service"

/**
 * Server Actions for running a workflow.
 *
 * Same rule as the CRUD actions: a Server Action is reachable by direct POST,
 * so the tenant comes from the session and is never an argument. The graph *is*
 * an argument — it has to be, the live one lives in Liveblocks rather than in
 * Postgres — which is exactly why `planExecution` runs over it in the run
 * service and again inside the task.
 *
 * There is deliberately no "validate" action. The planner is pure — no
 * database, no network, no secrets — so the canvas imports `planExecution`
 * and runs it in the browser as the graph changes. A server round trip per
 * edit would add latency and function invocations to learn nothing new.
 *
 * `workflowId` is an argument too, so both actions that act on a workflow check
 * the session's org owns it before planning, charging or minting a token.
 * Without that, any signed-in user could run another tenant's workflow or read
 * its runs by guessing an id.
 */

type Actor = { orgId: string; userId: string }

async function requireActor(): Promise<Actor> {
  const { userId, orgId } = await clerkAuth()

  if (!userId) {
    throw new WorkflowError("unauthenticated", "Sign in to continue.")
  }
  if (!orgId) {
    throw new WorkflowError(
      "unauthenticated",
      "Select an organization to continue."
    )
  }

  return { orgId, userId }
}

function failure(error: unknown): ActionResult<never> {
  if (error instanceof WorkflowError) {
    return { ok: false, error: error.message }
  }
  console.error("[flows] run action failed", error)
  return { ok: false, error: "Something went wrong. Please try again." }
}

export async function runWorkflowAction(args: {
  workflowId: string
  graph: { nodes: unknown[]; edges: unknown[] }
  input?: Record<string, PortValue>
  scope?: unknown
}): Promise<ActionResult<StartRunResult>> {
  try {
    const { orgId, userId } = await requireActor()
    await assertWorkflowOwned(args.workflowId, orgId)

    const result = await startWorkflowRun({
      orgId,
      userId,
      workflowId: args.workflowId,
      graph: args.graph,
      input: args.input,
      scope: parseRunScope(args.scope),
    })

    // An unrunnable graph is a successful action with a failed result, not an
    // action error: the caller wants the issue list to paint onto nodes, and a
    // thrown Server Action reaches the client as an opaque digest carrying none
    // of it.
    return { ok: true, data: result }
  } catch (error) {
    return failure(error)
  }
}

/**
 * A fresh subscription token.
 *
 * Tokens expire while a canvas stays open, so the client refreshes rather than
 * reloading the page to get a new one.
 */
export async function refreshRunsTokenAction(
  workflowId: string
): Promise<ActionResult<string>> {
  try {
    const { orgId } = await requireActor()
    await assertWorkflowOwned(workflowId, orgId)
    return { ok: true, data: await createRunsToken(workflowId) }
  } catch (error) {
    return failure(error)
  }
}

/**
 * One page of the workflow's run history, newest first.
 *
 * Read from Postgres rather than Trigger.dev: the realtime subscription only
 * reaches back a day, and the trace tables keep every run.
 */
export async function listRunHistoryAction(args: {
  workflowId: string
  cursor?: string | null
}): Promise<ActionResult<RunHistoryPage>> {
  try {
    const { orgId } = await requireActor()
    await assertWorkflowOwned(args.workflowId, orgId)
    return { ok: true, data: await listRunHistory({ orgId, ...args }) }
  } catch (error) {
    return failure(error)
  }
}

/** Everything one run did: the run, and each node's inputs, outputs and errors. */
export async function getRunTraceAction(args: {
  workflowId: string
  runId: string
}): Promise<ActionResult<RunTrace>> {
  try {
    const { orgId } = await requireActor()
    await assertWorkflowOwned(args.workflowId, orgId)
    return { ok: true, data: await getRunTrace({ orgId, ...args }) }
  } catch (error) {
    return failure(error)
  }
}

/**
 * One port's full value from one node execution, for a value the trace
 * truncated. The node row is looked up inside the run, which is looked up
 * inside the session's org — the browser never names a Trigger.dev run.
 */
export async function getNodeRunValueAction(args: {
  workflowId: string
  runId: string
  nodeRunId: string
  side: "inputs" | "outputs"
  portId: string
}): Promise<ActionResult<unknown>> {
  try {
    const { orgId } = await requireActor()
    await assertWorkflowOwned(args.workflowId, orgId)
    if (args.side !== "inputs" && args.side !== "outputs") {
      throw new WorkflowError("validation", "Unknown value side.")
    }
    return { ok: true, data: await getNodeRunValue({ orgId, ...args }) }
  } catch (error) {
    return failure(error)
  }
}

/** Stops a run in flight. The run id is checked against the session's org. */
export async function cancelWorkflowRunAction(args: {
  workflowId: string
  triggerRunId: string
}): Promise<ActionResult> {
  try {
    const { orgId } = await requireActor()
    await assertWorkflowOwned(args.workflowId, orgId)
    await cancelWorkflowRun({ orgId, ...args })
    return { ok: true, data: undefined }
  } catch (error) {
    return failure(error)
  }
}
