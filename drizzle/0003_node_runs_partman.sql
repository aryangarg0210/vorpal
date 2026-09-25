-- Partition management for `workflow_node_runs`, delegated to pg_partman.
--
-- The table is the largest in the system (one row per node per run, per item on
-- a fan-out), and retention must be a partition DROP rather than a DELETE: a
-- bulk delete runs for hours, writes its own weight in WAL and leaves bloat.
-- pg_partman creates partitions ahead of time and drops expired ones; the daily
-- `maintenance.partitions` Trigger.dev schedule calls `run_maintenance`.
--
-- Daily partitions with 14-day retention fit Neon's free-plan storage. Both are
-- runtime settings in `partman.part_config` and can be changed without a
-- migration.

CREATE SCHEMA IF NOT EXISTS partman;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_partman SCHEMA partman;--> statement-breakpoint

-- Creates today's partition, `p_premake` days ahead, and a DEFAULT partition so
-- a missed maintenance run degrades to "rows land in default" rather than
-- failed inserts.
SELECT partman.create_parent(
  p_parent_table => 'public.workflow_node_runs',
  p_control => 'created_at',
  p_interval => '1 day',
  p_premake => 7
);--> statement-breakpoint

UPDATE partman.part_config
SET retention = '14 days',
    retention_keep_table = false,
    infinite_time_partitions = true
WHERE parent_table = 'public.workflow_node_runs';
