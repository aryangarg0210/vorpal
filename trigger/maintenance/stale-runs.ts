/**
 * Closes `workflow_runs` rows whose orchestrator ended without saying so.
 *
 * The orchestrator and its `onFailure` hook cover every ending they can see.
 * They cannot see a crash, a system failure, a cancellation or a TTL expiry,
 * and each of those leaves the row `queued` or `running` for good — shown as a
 * spinner, and counted as live by anything that limits concurrent runs.
 *
 * Age alone cannot decide this. `maxDuration` counts compute time, not wall
 * time, and an orchestrator checkpointed on a slow batch can be alive for
 * hours. So the sweep asks Trigger.dev, and only closes a row once the platform
 * reports the run finished. The one exception is a row that never received a
 * Trigger id: its dispatch failed between insert and attach.
 */

import { logger, runs, schedules } from "@trigger.dev/sdk"

import {
  finishRun,
  listStaleRuns,
  stopPendingNodeRuns,
} from "@/features/flows/execution/trace-repository"

/** Younger than this, a live row is simply in flight. */
const MIN_AGE_MS = 15 * 60 * 1000

/**
 * Retrieves per sweep. Each is one API request, and the free plan allows
 * 1,500 a minute across the whole project; a backlog drains over a few sweeps.
 */
const BATCH = 50

export const staleRunsTask = schedules.task({
  id: "maintenance.stale-runs",
  cron: { pattern: "*/15 * * * *" },
  machine: "micro",
  maxDuration: 300,

  run: async () => {
    const stale = await listStaleRuns(new Date(Date.now() - MIN_AGE_MS), BATCH)
    let closed = 0

    for (const row of stale) {
      let status: "failed" | "canceled" | undefined
      let error: string | undefined

      if (!row.triggerRunId) {
        status = "failed"
        error = "The run could not be started. Please try again."
      } else {
        const run = await runs.retrieve(row.triggerRunId)
        // `isCompleted` covers success and every failure status but not
        // CANCELED, which has its own flag — both mean the run has ended.
        if (!run.isCompleted && !run.isCancelled) continue

        // A run that succeeded writes its own row before returning, so a
        // success here means that write was lost — still not a usable result.
        status = run.isCancelled ? "canceled" : "failed"
        error = run.isCancelled
          ? "The run was canceled."
          : `The run ended unexpectedly (${run.status.toLowerCase()}).`
      }

      await stopPendingNodeRuns(row.id, row.createdAt)
      await finishRun({ runId: row.id, status, error, since: row.createdAt })
      closed += 1
    }

    logger.log("Stale run sweep complete", { checked: stale.length, closed })
    return { checked: stale.length, closed }
  },
})
