-- Hand-edited after `drizzle-kit generate`:
--   * `workflow_node_runs` is range-partitioned on `created_at` (drizzle-kit
--     cannot express partitioning). pg_partman provisions the partitions in the
--     next migration; the column set and indexes match `lib/db/schema.ts`.
--   * The `workflows` column and indexes are IF NOT EXISTS because some
--     environments received them from an earlier `db:push`.
CREATE TYPE "public"."node_run_state" AS ENUM('idle', 'queued', 'running', 'succeeded', 'failed', 'stopped', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."workflow_run_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'canceled');--> statement-breakpoint
CREATE TABLE "workflow_graph_snapshots" (
	"hash" text PRIMARY KEY NOT NULL,
	"graph" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workflow_node_runs" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"run_id" uuid NOT NULL,
	"org_id" text NOT NULL,
	"node_id" text NOT NULL,
	"node_type" text NOT NULL,
	"variant_id" text,
	"level" smallint NOT NULL,
	"item_index" integer,
	"item_count" integer,
	"state" "node_run_state" DEFAULT 'queued' NOT NULL,
	"trigger_run_id" text,
	"attempt" smallint DEFAULT 1 NOT NULL,
	"inputs" jsonb,
	"input_sources" jsonb,
	"outputs" jsonb,
	"output_destinations" jsonb,
	"error" text,
	"cost_usd_micros" integer,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "workflow_node_runs_pkey" PRIMARY KEY("id","created_at")
) PARTITION BY RANGE ("created_at");
--> statement-breakpoint
CREATE TABLE "workflow_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" text NOT NULL,
	"workflow_id" uuid NOT NULL,
	"user_id" text,
	"status" "workflow_run_status" DEFAULT 'queued' NOT NULL,
	"graph_hash" text NOT NULL,
	"trigger_run_id" text,
	"input" jsonb,
	"output" jsonb,
	"error" text,
	"cost_usd_micros" bigint,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN IF NOT EXISTS "org_id" text;--> statement-breakpoint
ALTER TABLE "workflow_node_runs" ADD CONSTRAINT "workflow_node_runs_run_id_workflow_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."workflow_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_graph_hash_workflow_graph_snapshots_hash_fk" FOREIGN KEY ("graph_hash") REFERENCES "public"."workflow_graph_snapshots"("hash") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workflow_node_runs_run_level_idx" ON "workflow_node_runs" USING btree ("run_id","level","node_id");--> statement-breakpoint
CREATE INDEX "workflow_node_runs_run_node_idx" ON "workflow_node_runs" USING btree ("run_id","node_id","item_index");--> statement-breakpoint
CREATE INDEX "workflow_node_runs_trigger_run_id_idx" ON "workflow_node_runs" USING btree ("trigger_run_id") WHERE "workflow_node_runs"."trigger_run_id" is not null;--> statement-breakpoint
CREATE INDEX "workflow_node_runs_org_created_at_idx" ON "workflow_node_runs" USING btree ("org_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "workflow_node_runs_created_at_brin_idx" ON "workflow_node_runs" USING brin ("created_at") WITH (pages_per_range=128);--> statement-breakpoint
CREATE INDEX "workflow_node_runs_unfinished_idx" ON "workflow_node_runs" USING btree ("run_id") WHERE "workflow_node_runs"."state" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "workflow_runs_workflow_created_at_idx" ON "workflow_runs" USING btree ("workflow_id","created_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX "workflow_runs_graph_hash_idx" ON "workflow_runs" USING btree ("graph_hash");--> statement-breakpoint
CREATE INDEX "workflow_runs_org_created_at_idx" ON "workflow_runs" USING btree ("org_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "workflow_runs_live_idx" ON "workflow_runs" USING btree ("org_id","workflow_id") WHERE "workflow_runs"."status" in ('queued', 'running');--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_runs_trigger_run_id_idx" ON "workflow_runs" USING btree ("trigger_run_id") WHERE "workflow_runs"."trigger_run_id" is not null;--> statement-breakpoint
CREATE INDEX "workflow_runs_created_at_brin_idx" ON "workflow_runs" USING brin ("created_at") WITH (pages_per_range=128);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workflows_org_id_edited_at_idx" ON "workflows" USING btree ("org_id","edited_at" desc,"id" desc) WHERE "workflows"."is_system" = false;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workflows_is_system_edited_at_idx" ON "workflows" USING btree ("is_system","edited_at" desc);