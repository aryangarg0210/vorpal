/**
 * Removes workflows a day after they were deleted.
 *
 * A delete only sets `deleted_at`, so it is instant and every query stops
 * seeing the workflow at once. This does the expensive part off the request
 * path, in dependency order: stop its live runs so nothing writes into rows
 * about to disappear, delete its Liveblocks room, then delete the row — which
 * cascades through every run and node run it had.
 *
 * Each workflow is handled on its own, so one failure is logged and retried
 * tomorrow rather than blocking the rest of the batch.
 */

import { logger, runs, schedules } from "@trigger.dev/sdk"

import { listLiveTriggerRunIds } from "@/features/flows/execution/trace-repository"
import {
  listWorkflowsToPurge,
  purgeWorkflow,
} from "@/features/flows/lib/repository"
import { deleteWorkflowRoom } from "@/lib/liveblocks/room-admin"
import { markWorkflowAssetsDeleted } from "@/lib/storage/asset-repository"

/** Grace period before a deleted workflow is purged. */
const PURGE_AFTER_MS = 24 * 60 * 60 * 1000

/** Workflows per run. The backlog drains over successive days if larger. */
const BATCH = 100

export const purgeWorkflowsTask = schedules.task({
  id: "maintenance.purge-workflows",
  // 03:45 UTC, clear of the partition maintenance at 03:15.
  cron: { pattern: "45 3 * * *" },
  machine: "micro",
  maxDuration: 600,

  run: async () => {
    const due = await listWorkflowsToPurge(
      new Date(Date.now() - PURGE_AFTER_MS),
      BATCH
    )
    let purged = 0

    for (const workflow of due) {
      try {
        if (workflow.orgId) {
          for (const runId of await listLiveTriggerRunIds(
            workflow.orgId,
            workflow.id
          )) {
            // Non-fatal: a run that finished since the lookup cannot be
            // cancelled, and one that somehow survives fails on its first
            // write once the rows are gone.
            await runs.cancel(runId).catch((error: unknown) =>
              logger.warn("Could not cancel run", {
                runId,
                error: error instanceof Error ? error.message : String(error),
              })
            )
          }
          await deleteWorkflowRoom(workflow.id, workflow.orgId)
          await markWorkflowAssetsDeleted(workflow.id, workflow.orgId)
        }
        await purgeWorkflow(workflow.id)
        purged += 1
      } catch (error) {
        logger.error("Could not purge workflow", {
          workflowId: workflow.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    logger.log("Workflow purge complete", { due: due.length, purged })
    return { due: due.length, purged }
  },
})
