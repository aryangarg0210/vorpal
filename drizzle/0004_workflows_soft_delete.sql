DROP INDEX "workflows_org_id_edited_at_idx";--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "workflows_deleted_at_idx" ON "workflows" USING btree ("deleted_at") WHERE "workflows"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "workflows_org_id_edited_at_idx" ON "workflows" USING btree ("org_id","edited_at" desc,"id" desc) WHERE "workflows"."is_system" = false and "workflows"."deleted_at" is null;