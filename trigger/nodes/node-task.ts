/**
 * The shared body every node task runs.
 *
 * There is one Trigger.dev task per `taskId` a node definition declares, not one
 * task for all nodes. The task is what carries machine size, retry policy and
 * timeout, and those genuinely differ by the kind of work — a model call and a
 * video transcode should not share a retry budget or a memory ceiling. What they
 * *do* share is everything in this file, so a task file is a few lines of
 * configuration plus a call to `defineNodeTask`.
 *
 * The task deliberately does not touch Postgres. The orchestrator holds each
 * level's whole outcome and writes the trace in one batched statement per level,
 * so a child that also wrote would be duplicating that at N times the cost — and
 * would need a database connection in a worker whose only job is to call a
 * provider.
 */

import { AbortTaskRunError, logger, metadata, task } from "@trigger.dev/sdk"

import {
  PermanentExecutorError,
  requireExecutor,
} from "@/features/flows/execution/executors"
import type {
  NodeExecutionInput,
  NodeExecutionOutput,
} from "@/features/flows/nodes/registries"

/**
 * What a node task is handed.
 *
 * `NodeExecutionInput` is the registry's own contract — the same shape an
 * executor receives — plus the id of the trace row this run reports into, so a
 * result can be matched back to its row without the orchestrator having to
 * reconstruct the mapping from node and item indices.
 */
export type NodeRunPayload = NodeExecutionInput & {
  /** The `workflow_node_runs` row this run belongs to. */
  nodeRunId: string
}

export type NodeTaskOptions = {
  machine?: "micro" | "small-1x" | "small-2x" | "medium-1x" | "medium-2x"
  /**
   * The queue this task's runs sit in, and how many may run at once.
   *
   * Declared here rather than at dispatch because batch triggering accepts a
   * queue *name* and nothing else — the limit has to already exist on the queue
   * the name refers to. The orchestrator supplies only `concurrencyKey`, which
   * splits this one limit into an independent limit per key value.
   */
  queue?: { name: string; concurrencyLimit: number }
  /** Hard ceiling in seconds. Distinct from the retry budget. */
  maxDuration?: number
  retry?: {
    maxAttempts: number
    minTimeoutInMs?: number
    maxTimeoutInMs?: number
    factor?: number
    randomize?: boolean
  }
}

/**
 * Builds a task for one declared `taskId`.
 *
 * The returned task must be exported from a module under `trigger/` for the
 * build to find it — a task created here but not exported is invisible to the
 * platform and every trigger against its id fails at dispatch.
 */
export function defineNodeTask(id: string, options: NodeTaskOptions = {}) {
  return task({
    id,
    machine: options.machine ?? "small-1x",
    ...(options.queue ? { queue: options.queue } : {}),
    maxDuration: options.maxDuration ?? 600,
    retry: options.retry ?? {
      maxAttempts: 3,
      minTimeoutInMs: 1_000,
      maxTimeoutInMs: 30_000,
      factor: 2,
      randomize: true,
    },

    run: async (
      payload: NodeRunPayload,
      { ctx }
    ): Promise<NodeExecutionOutput> => {
      const { nodeId, nodeType, variantId, context } = payload
      const position =
        context.itemIndex === undefined
          ? ""
          : ` (${context.itemIndex + 1} of ${context.itemCount})`

      logger.log(`Running ${nodeType}${position}`, {
        nodeId,
        variantId,
        runId: context.runId,
        attempt: ctx.attempt.number,
      })

      // Readable on the child's own run in the dashboard, which is where someone
      // debugging a single failed item of a sixty-way fan-out ends up.
      metadata.set("nodeId", nodeId).set("nodeType", nodeType)
      if (context.itemIndex !== undefined) {
        metadata.set("itemIndex", context.itemIndex)
      }

      const executor = requireExecutor(nodeType)

      try {
        const output = await executor.execute(payload)

        // Pushed to the parent so a fan-out shows movement rather than sitting
        // on "running" until all sixty items land. The key is per node because
        // several nodes in one level may be fanning out at the same time.
        metadata.parent.increment(`progress:${nodeId}`, 1)

        return output
      } catch (error) {
        // Logged here as well as reported upward: the child's own run is where
        // the stack trace and the provider's response body are retained, and
        // the trace row only carries the message.
        logger.error(`${nodeType} failed`, {
          nodeId,
          attempt: ctx.attempt.number,
          error: error instanceof Error ? error.message : String(error),
        })

        // A refusal, a cap that cannot fit the answer, a bad credential: the
        // next attempt fails identically and bills for it. `AbortTaskRunError`
        // is how the platform is told to stop rather than spend the budget.
        if (error instanceof PermanentExecutorError) {
          throw new AbortTaskRunError(error.message)
        }
        throw error
      }
    },
  })
}
