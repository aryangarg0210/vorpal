CREATE TYPE "public"."asset_source" AS ENUM('upload', 'derived', 'thumbnail');--> statement-breakpoint
CREATE TYPE "public"."asset_status" AS ENUM('pending', 'ready', 'deleted');--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"org_id" text NOT NULL,
	"user_id" text,
	"workflow_id" uuid,
	"bucket_key" text NOT NULL,
	"filename" text,
	"sha256" text,
	"mime_type" text NOT NULL,
	"bytes" bigint NOT NULL,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"thumbnail_asset_id" uuid,
	"source" "asset_source" DEFAULT 'upload' NOT NULL,
	"status" "asset_status" DEFAULT 'pending' NOT NULL,
	"provider" text DEFAULT 'r2' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "assets_bucket_key_unique" UNIQUE("bucket_key")
);
--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assets_org_status_created_idx" ON "assets" USING btree ("org_id","status","created_at" desc,"id" desc);--> statement-breakpoint
CREATE UNIQUE INDEX "assets_org_sha256_ready_uidx" ON "assets" USING btree ("org_id","sha256") WHERE "assets"."sha256" is not null and "assets"."status" = 'ready';--> statement-breakpoint
CREATE INDEX "assets_pending_created_idx" ON "assets" USING btree ("created_at") WHERE "assets"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "assets_expires_at_idx" ON "assets" USING btree ("expires_at") WHERE "assets"."expires_at" is not null and "assets"."status" = 'ready';--> statement-breakpoint
CREATE INDEX "assets_deleted_at_idx" ON "assets" USING btree ("deleted_at") WHERE "assets"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "assets_workflow_id_idx" ON "assets" USING btree ("workflow_id") WHERE "assets"."workflow_id" is not null;