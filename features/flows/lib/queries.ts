import { eq } from "drizzle-orm"
import { unstable_cache } from "next/cache"

import { db } from "@/lib/db"
import { workflows } from "@/lib/db/schema"

import type { Workflow } from "./types"

const getSystemWorkflowsUncached = async (): Promise<Workflow[]> => {
  const rows = await db.select().from(workflows).where(eq(workflows.isSystem, true))
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    editedAt: row.editedAt.toISOString(),
    thumbnailUrl: row.thumbnailUrl ?? undefined,
  }))
}

export const getSystemWorkflows = unstable_cache(
  getSystemWorkflowsUncached,
  ["system-workflows"],
  { tags: ["system-workflows"], revalidate: 3600 }
)

const getYourWorkflowsUncached = async (userId: string): Promise<Workflow[]> => {
  const rows = await db.select().from(workflows).where(eq(workflows.userId, userId))
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    editedAt: row.editedAt.toISOString(),
    thumbnailUrl: row.thumbnailUrl ?? undefined,
  }))
}

export const getYourWorkflows = unstable_cache(
  getYourWorkflowsUncached,
  ["your-workflows"],
  { tags: ["your-workflows"], revalidate: 60 }
)
