"use server"

import { auth as clerkAuth } from "@clerk/nextjs/server"

import { WorkflowError } from "../lib/errors"
import { assertWorkflowOwned } from "../lib/service"
import type { ActionResult } from "../lib/types"
import type { PortValue } from "../nodes/registries"
import { planExecution, type PlanIssue } from "./plan"
import {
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
 * Postgres — which is exactly why `planExecution` runs over it here and again
 * inside the task.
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
 * Whether the graph as it stands could run, without starting anything.
 *
 * Backs the Run button's disabled state and the problem list beside it. Cheap
 * enough to call on a debounce as the canvas changes — it is the same pure
 * planner, with no database or network in it.
 */
export async function validateWorkflowAction(graph: {
  nodes: unknown[]
  edges: unknown[]
}): Promise<ActionResult<{ runnable: boolean; issues: PlanIssue[] }>> {
  try {
    await requireActor()
    const plan = planExecution(graph)
    return { ok: true, data: { runnable: plan.runnable, issues: plan.issues } }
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
