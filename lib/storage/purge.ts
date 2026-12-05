import type { AssetRow } from "./asset-repository"
import type { ObjectStoragePort } from "./port"

const DEFAULT_BATCH_SIZE = 500
const DEFAULT_GRACE_MS = 24 * 60 * 60 * 1000

export type PurgeAssetsDeps = {
  storage?: ObjectStoragePort
  listAssetsForPurge?: (input: {
    pendingBefore: Date
    deletedBefore: Date
    expiredBefore: Date
    limit: number
  }) => Promise<Pick<AssetRow, "id" | "bucketKey">[]>
  hardDeleteAssetsByIds?: (ids: readonly string[]) => Promise<number>
  now?: () => Date
  batchSize?: number
  pendingGraceMs?: number
  deletedGraceMs?: number
}

export type PurgeAssetsResult = {
  scannedCount: number
  deletedCount: number
  failedCount: number
}

export async function purgeStaleAssets(
  deps: PurgeAssetsDeps = {}
): Promise<PurgeAssetsResult> {
  const nowDate = (deps.now ?? (() => new Date()))()
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE
  const pendingGraceMs = deps.pendingGraceMs ?? DEFAULT_GRACE_MS
  const deletedGraceMs = deps.deletedGraceMs ?? DEFAULT_GRACE_MS

  const repo =
    deps.listAssetsForPurge && deps.hardDeleteAssetsByIds
      ? null
      : await import("./asset-repository")
  const listAssetsForPurge =
    deps.listAssetsForPurge ?? repo!.listAssetsForPurge
  const hardDeleteAssetsByIds =
    deps.hardDeleteAssetsByIds ?? repo!.hardDeleteAssetsByIds

  const candidates = await listAssetsForPurge({
    pendingBefore: new Date(nowDate.getTime() - pendingGraceMs),
    deletedBefore: new Date(nowDate.getTime() - deletedGraceMs),
    expiredBefore: nowDate,
    limit: batchSize,
  })

  if (candidates.length === 0) {
    return { scannedCount: 0, deletedCount: 0, failedCount: 0 }
  }

  const storage =
    deps.storage ?? (await import("./index")).getObjectStorage()

  // Delete R2 objects before Postgres rows so failed object deletes leave rows intact for retry.
  let deletedIds: string[] = []
  let failedCount = 0

  try {
    await storage.deleteObjects(candidates.map((item) => item.bucketKey))
    deletedIds = candidates.map((item) => item.id)
  } catch {
    for (const item of candidates) {
      try {
        await storage.deleteObjects([item.bucketKey])
        deletedIds.push(item.id)
      } catch {
        failedCount += 1
      }
    }
  }

  const deletedCount =
    deletedIds.length > 0 ? await hardDeleteAssetsByIds(deletedIds) : 0

  return {
    scannedCount: candidates.length,
    deletedCount,
    failedCount,
  }
}
