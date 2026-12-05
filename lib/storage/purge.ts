import type { AssetRow } from "./asset-repository"
import type { ObjectStoragePort } from "./port"

const DEFAULT_BATCH_SIZE = 500
const DEFAULT_MAX_BATCHES = 100
const DEFAULT_GRACE_MS = 24 * 60 * 60 * 1000
const DELETE_CHUNK_SIZE = 1_000

export type PurgeAssetsDeps = {
  storage?: ObjectStoragePort
  listAssetsForPurge?: (input: {
    pendingBefore: Date
    deletedBefore: Date
    expiredBefore: Date
    limit: number
    excludeIds?: readonly string[]
  }) => Promise<Pick<AssetRow, "id" | "bucketKey">[]>
  hardDeleteAssetsByIds?: (ids: readonly string[]) => Promise<number>
  now?: () => Date
  batchSize?: number
  maxBatches?: number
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
  const maxBatches = deps.maxBatches ?? DEFAULT_MAX_BATCHES
  const pendingGraceMs = deps.pendingGraceMs ?? DEFAULT_GRACE_MS
  const deletedGraceMs = deps.deletedGraceMs ?? DEFAULT_GRACE_MS

  if (batchSize <= 0 || maxBatches <= 0) {
    return { scannedCount: 0, deletedCount: 0, failedCount: 0 }
  }

  const repo =
    deps.listAssetsForPurge && deps.hardDeleteAssetsByIds
      ? null
      : await import("./asset-repository")
  const listAssetsForPurge =
    deps.listAssetsForPurge ?? repo!.listAssetsForPurge
  const hardDeleteAssetsByIds =
    deps.hardDeleteAssetsByIds ?? repo!.hardDeleteAssetsByIds

  const pendingBefore = new Date(nowDate.getTime() - pendingGraceMs)
  const deletedBefore = new Date(nowDate.getTime() - deletedGraceMs)
  const expiredBefore = nowDate

  let storage: ObjectStoragePort | null = deps.storage ?? null
  const failedIds = new Set<string>()
  let scannedCount = 0
  let deletedCount = 0
  let failedCount = 0

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const candidates = await listAssetsForPurge({
      pendingBefore,
      deletedBefore,
      expiredBefore,
      limit: batchSize,
      ...(failedIds.size > 0 ? { excludeIds: [...failedIds] } : {}),
    })

    const activeCandidates = candidates.filter((item) => !failedIds.has(item.id))
    if (activeCandidates.length === 0) break

    storage ??= (await import("./index")).getObjectStorage()
    scannedCount += activeCandidates.length

    // Delete R2 objects before Postgres rows so failed object deletes leave rows intact for retry.
    const deletedIds: string[] = []
    for (let i = 0; i < activeCandidates.length; i += DELETE_CHUNK_SIZE) {
      const chunk = activeCandidates.slice(i, i + DELETE_CHUNK_SIZE)
      try {
        await storage.deleteObjects(chunk.map((item) => item.bucketKey))
        for (const item of chunk) {
          deletedIds.push(item.id)
        }
      } catch {
        for (const item of chunk) {
          try {
            await storage.deleteObjects([item.bucketKey])
            deletedIds.push(item.id)
          } catch {
            failedIds.add(item.id)
            failedCount += 1
          }
        }
      }
    }

    if (deletedIds.length > 0) {
      deletedCount += await hardDeleteAssetsByIds(deletedIds)
    }

    if (candidates.length < batchSize) break
  }

  return {
    scannedCount,
    deletedCount,
    failedCount,
  }
}
