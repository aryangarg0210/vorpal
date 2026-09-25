/**
 * Keeps `workflow_node_runs` partitions provisioned ahead and pruned behind.
 *
 * pg_partman does the work — premaking daily partitions and dropping those past
 * `retention` (see the `node_runs_partman` migration). It only acts when asked,
 * and on Neon a pg_cron job would stop firing whenever the compute scales to
 * zero, so this schedule is what asks. Idempotent: a duplicate or catch-up run
 * converges on the same set of partitions.
 */

import { logger, schedules } from "@trigger.dev/sdk"
import { sql } from "drizzle-orm"

import { db } from "@/lib/db"

export const partitionMaintenanceTask = schedules.task({
  id: "maintenance.partitions",
  // 03:15 UTC — off the hour, when everyone else's cron fires.
  cron: { pattern: "15 3 * * *" },
  machine: "micro",
  maxDuration: 300,

  run: async () => {
    await db.execute(
      sql`select partman.run_maintenance(p_parent_table => 'public.workflow_node_runs')`
    )

    // neon-http returns `{ rows }` rather than a bare array.
    const { rows } = await db.execute<{ partitions: number }>(
      sql`select count(*)::int as partitions
          from pg_inherits i
          join pg_class p on p.oid = i.inhparent
          where p.relname = 'workflow_node_runs'`
    )

    logger.log("Partition maintenance complete", {
      partitions: rows[0]?.partitions,
    })
    return { partitions: rows[0]?.partitions ?? 0 }
  },
})
