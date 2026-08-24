import { desc } from "drizzle-orm"
import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

export const workflows = pgTable(
  "workflows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Tenant key. Clerk runs with force_organization_selection, so there is
    // always an active org — the column stays nullable only so the column can
    // be added without a backfill; WorkflowService rejects a missing orgId.
    orgId: text("org_id"),
    // Creator within the org.
    userId: text("user_id"),
    name: text("name").notNull(),
    isSystem: boolean("is_system").notNull().default(false),
    thumbnailUrl: text("thumbnail_url"),
    graph: jsonb("graph").notNull().default({ nodes: [], edges: [] }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    editedAt: timestamp("edited_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Covers the org list query, which always orders by edited_at desc.
    index("workflows_org_id_edited_at_idx").on(
      table.orgId,
      desc(table.editedAt)
    ),
    index("workflows_is_system_edited_at_idx").on(
      table.isSystem,
      desc(table.editedAt)
    ),
  ]
)
