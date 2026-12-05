import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  like,
  lt,
  notInArray,
  sql,
} from "drizzle-orm"

import { db } from "@/lib/db"
import { assets } from "@/lib/db/schema"

import { DEFAULT_DERIVED_ASSET_TTL_MS } from "./validation"

export type AssetRow = typeof assets.$inferSelect
export type AssetSource = AssetRow["source"]
export type AssetStatus = AssetRow["status"]

export async function getOrgUsedBytes(orgId: string): Promise<number> {
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${assets.bytes}), 0)::bigint`,
    })
    .from(assets)
    .where(
      and(
        eq(assets.orgId, orgId),
        inArray(assets.status, ["pending", "ready"])
      )
    )

  return Number(row?.total ?? 0)
}

export async function findReadyAssetBySha256(
  orgId: string,
  sha256: string
): Promise<AssetRow | null> {
  const [row] = await db
    .select()
    .from(assets)
    .where(
      and(
        eq(assets.orgId, orgId),
        eq(assets.sha256, sha256),
        eq(assets.status, "ready")
      )
    )
    .limit(1)

  return row ?? null
}

export async function insertPendingAsset(input: {
  id: string
  orgId: string
  userId?: string
  workflowId?: string
  bucketKey: string
  filename: string
  sha256?: string
  mimeType: string
  bytes: number
  source: AssetSource
}): Promise<AssetRow> {
  const [row] = await db
    .insert(assets)
    .values({
      id: input.id,
      orgId: input.orgId,
      userId: input.userId,
      workflowId: input.workflowId,
      bucketKey: input.bucketKey,
      filename: input.filename,
      sha256: input.sha256,
      mimeType: input.mimeType,
      bytes: input.bytes,
      source: input.source,
      status: "pending",
      provider: "r2",
    })
    .returning()

  return row
}

export type InsertDerivedAssetInput = {
  id: string
  orgId: string
  userId?: string
  workflowId?: string
  bucketKey: string
  filename?: string
  mimeType: string
  bytes: number
  width?: number
  height?: number
  durationMs?: number
  provider?: string
  expiresAt?: Date
}

export async function insertDerivedAsset(
  input: InsertDerivedAssetInput
): Promise<AssetRow> {
  const expiresAt =
    input.expiresAt ?? new Date(Date.now() + DEFAULT_DERIVED_ASSET_TTL_MS)
  const [row] = await db
    .insert(assets)
    .values({
      id: input.id,
      orgId: input.orgId,
      userId: input.userId,
      workflowId: input.workflowId,
      bucketKey: input.bucketKey,
      filename: input.filename,
      mimeType: input.mimeType,
      bytes: input.bytes,
      width: input.width,
      height: input.height,
      durationMs: input.durationMs,
      source: "derived",
      status: "ready",
      provider: input.provider ?? "r2",
      expiresAt,
    })
    .returning()

  return row
}

export async function findAssetForOrg(
  assetId: string,
  orgId: string
): Promise<AssetRow | null> {
  const [row] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.orgId, orgId)))
    .limit(1)

  return row ?? null
}

export async function findReadyAssetsByIds(
  orgId: string,
  assetIds: readonly string[]
): Promise<AssetRow[]> {
  if (assetIds.length === 0) return []

  return db
    .select()
    .from(assets)
    .where(
      and(
        eq(assets.orgId, orgId),
        eq(assets.status, "ready"),
        inArray(assets.id, [...assetIds])
      )
    )
}

export async function markAssetReady(input: {
  id: string
  orgId: string
  bytes: number
  mimeType?: string
  width?: number
  height?: number
  durationMs?: number
}): Promise<AssetRow | null> {
  const [row] = await db
    .update(assets)
    .set({
      status: "ready",
      bytes: input.bytes,
      ...(input.mimeType ? { mimeType: input.mimeType } : {}),
      ...(input.width !== undefined ? { width: input.width } : {}),
      ...(input.height !== undefined ? { height: input.height } : {}),
      ...(input.durationMs !== undefined
        ? { durationMs: input.durationMs }
        : {}),
    })
    .where(
      and(
        eq(assets.id, input.id),
        eq(assets.orgId, input.orgId),
        eq(assets.status, "pending")
      )
    )
    .returning()

  return row ?? null
}

export async function markAssetDeleted(
  id: string,
  orgId: string
): Promise<void> {
  await db
    .update(assets)
    .set({ status: "deleted", deletedAt: new Date() })
    .where(and(eq(assets.id, id), eq(assets.orgId, orgId)))
}

export async function markWorkflowAssetsDeleted(
  workflowId: string,
  orgId: string
): Promise<number> {
  const updated = await db
    .update(assets)
    .set({ status: "deleted", deletedAt: new Date() })
    .where(
      and(
        eq(assets.workflowId, workflowId),
        eq(assets.orgId, orgId),
        inArray(assets.status, ["pending", "ready"])
      )
    )
    .returning({ id: assets.id })

  return updated.length
}

export async function listReadyOrgAssets(
  orgId: string,
  options: { limit?: number; mimePrefix?: string } = {}
): Promise<AssetRow[]> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100)
  const escapedPrefix = options.mimePrefix
    ? `${options.mimePrefix.replace(/[\\%_]/g, "\\$&")}%`
    : undefined

  return db
    .select()
    .from(assets)
    .where(
      and(
        eq(assets.orgId, orgId),
        eq(assets.status, "ready"),
        escapedPrefix ? like(assets.mimeType, escapedPrefix) : undefined
      )
    )
    .orderBy(desc(assets.createdAt), desc(assets.id))
    .limit(limit)
}

export async function listAssetsForPurge(input: {
  pendingBefore: Date
  deletedBefore: Date
  expiredBefore: Date
  limit?: number
  excludeIds?: readonly string[]
}): Promise<Pick<AssetRow, "id" | "bucketKey">[]> {
  const limit = input.limit ?? 500
  if (limit <= 0) return []

  const excludeFilter =
    input.excludeIds && input.excludeIds.length > 0
      ? notInArray(assets.id, [...input.excludeIds])
      : undefined

  const collected = new Map<string, Pick<AssetRow, "id" | "bucketKey">>()
  const branches = [
    {
      where: and(
        eq(assets.status, "pending"),
        lt(assets.createdAt, input.pendingBefore),
        excludeFilter
      ),
      orderBy: [asc(assets.createdAt), asc(assets.id)],
    },
    {
      where: and(
        eq(assets.status, "deleted"),
        isNotNull(assets.deletedAt),
        lt(assets.deletedAt, input.deletedBefore),
        excludeFilter
      ),
      orderBy: [asc(assets.deletedAt), asc(assets.id)],
    },
    {
      where: and(
        eq(assets.status, "ready"),
        isNotNull(assets.expiresAt),
        lt(assets.expiresAt, input.expiredBefore),
        excludeFilter
      ),
      orderBy: [asc(assets.expiresAt), asc(assets.id)],
    },
  ] as const

  for (const branch of branches) {
    if (collected.size >= limit) break
    const rows = await db
      .select({
        id: assets.id,
        bucketKey: assets.bucketKey,
      })
      .from(assets)
      .where(branch.where)
      .orderBy(...branch.orderBy)
      .limit(limit - collected.size)

    for (const row of rows) {
      if (!collected.has(row.id)) {
        collected.set(row.id, row)
      }
      if (collected.size >= limit) break
    }
  }

  return [...collected.values()]
}

export async function hardDeleteAssetsByIds(
  ids: readonly string[]
): Promise<number> {
  if (ids.length === 0) return 0

  const deleted = await db
    .delete(assets)
    .where(inArray(assets.id, [...ids]))
    .returning({ id: assets.id })

  return deleted.length
}
