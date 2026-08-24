import { desc, sql } from "drizzle-orm"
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
    // The org list query in full: filter on org_id, exclude templates, order by
    // (edited_at desc, id desc). `id` is the keyset tiebreaker, and the partial
    // predicate keeps template rows out of the index entirely so the row-wise
    // cursor comparison resolves to one range scan.
    index("workflows_org_id_edited_at_idx")
      .on(table.orgId, desc(table.editedAt), desc(table.id))
      .where(sql`${table.isSystem} = false`),
    index("workflows_is_system_edited_at_idx").on(
      table.isSystem,
      desc(table.editedAt)
    ),
  ]
)
