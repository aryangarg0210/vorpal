import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("./asset-repository", () => ({
  getOrgUsedBytes: vi.fn(),
  findReadyAssetBySha256: vi.fn(),
  insertPendingAsset: vi.fn(),
  findAssetForOrg: vi.fn(),
  findReadyAssetsByIds: vi.fn(),
  markAssetReady: vi.fn(),
  markAssetDeleted: vi.fn(),
  listReadyOrgAssets: vi.fn(),
}))

vi.mock("@/features/flows/lib/repository", () => ({
  isWorkflowOwnedByOrg: vi.fn(),
}))

import { isWorkflowOwnedByOrg } from "@/features/flows/lib/repository"
import * as repo from "./asset-repository"
import {
  AssetError,
  assertOrgAssetsReady,
  completeAssetUpload,
  hydrateAssetRefsInRecord,
  presignAssetUpload,
  refreshAssetRefsForOrg,
} from "./asset-service"
import {
  buildDerivedKey,
  buildThumbnailKey,
  buildUploadKey,
  sanitizeFilename,
} from "./keys"
import type { ObjectStoragePort } from "./port"
import { purgeStaleAssets } from "./purge"
import { S3CompatibleStorageAdapter } from "./s3-adapter"
import {
  assetContentPath,
  DEFAULT_ORG_STORAGE_QUOTA_BYTES,
  extensionForMimeType,
  isAcceptedMimeType,
  isSha256Hex,
  isUuid,
  MAX_UPLOAD_BYTES,
  normalizeMimeType,
  parseAssetContentPath,
} from "./validation"

const ORG_ID = "org_123"
const USER_ID = "user_456"
const ASSET_UUID = "0194b1a0-0000-7000-8000-000000000001"
const WORKFLOW_UUID = "0194b1a0-0000-7000-8000-000000000002"
const SHA256_A = "a".repeat(64)

function createMockStorage(): ObjectStoragePort {
  return {
    createPresignedUpload: vi.fn(async (input) => ({
      url: `https://r2.example.test/${input.key}?sig=put`,
      headers: { "Content-Type": input.contentType },
      expiresInSec: input.expiresInSec,
    })),
    createPresignedReadUrl: vi.fn(
      async (input) => `https://r2.example.test/${input.key}?sig=get`
    ),
    putStream: vi.fn(async () => ({ etag: '"etag"' })),
    headObject: vi.fn(async () => ({ bytes: 2048, contentType: "image/png" })),
    deleteObjects: vi.fn(async () => {}),
  }
}

describe("storage keys", () => {
  it("sanitizes path traversal and long filenames while keeping extension", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd")
    expect(sanitizeFilename("...hidden.png")).toBe("hidden.png")
    const longName = `${"a".repeat(150)}.png`
    const cleaned = sanitizeFilename(longName)
    expect(cleaned.length).toBeLessThanOrEqual(120)
    expect(cleaned.endsWith(".png")).toBe(true)
  })

  it("builds deterministic tenant-scoped keys", () => {
    const date = new Date(Date.UTC(2026, 11, 5))
    expect(
      buildUploadKey({
        orgId: "org/1",
        assetId: ASSET_UUID,
        filename: "hero image.png",
        now: date,
      })
    ).toBe(`orgs/org_1/uploads/2026-12/${ASSET_UUID}/hero_image.png`)

    expect(
      buildDerivedKey({
        orgId: "org_1",
        workflowId: "wf_1",
        runId: "run_1",
        nodeRunId: "nr_1",
        assetId: ASSET_UUID,
        extension: ".webp",
      })
    ).toBe(`orgs/org_1/derived/wf_1/run_1/nr_1/${ASSET_UUID}.webp`)

    expect(
      buildThumbnailKey({
        orgId: "org_1",
        workflowId: "wf_1",
        assetId: ASSET_UUID,
        extension: "png",
      })
    ).toBe(`orgs/org_1/thumbnails/wf_1/${ASSET_UUID}.png`)
  })
})

describe("storage validation", () => {
  it("normalizes and blocks active web MIME types", () => {
    expect(normalizeMimeType("IMAGE/PNG; charset=utf-8")).toBe("image/png")
    expect(normalizeMimeType("image/svg+xml")).toBeNull()
    expect(normalizeMimeType("text/html")).toBeNull()
    expect(normalizeMimeType("not-a-mime")).toBeNull()
  })

  it("validates MIME prefixes, UUIDs, SHA-256, and content paths", () => {
    expect(isAcceptedMimeType("image/webp", ["image/"])).toBe(true)
    expect(isAcceptedMimeType("video/mp4", ["image/"])).toBe(false)
    expect(isUuid(ASSET_UUID)).toBe(true)
    expect(isUuid("not-a-uuid")).toBe(false)
    expect(isSha256Hex(SHA256_A)).toBe(true)
    expect(isSha256Hex("xyz")).toBe(false)
    expect(extensionForMimeType("image/jpeg")).toBe("jpg")

    const path = assetContentPath(ASSET_UUID)
    expect(parseAssetContentPath(path)).toBe(ASSET_UUID)
    expect(parseAssetContentPath("/api/assets/bad/content")).toBeNull()
  })
})

describe("S3CompatibleStorageAdapter", () => {
  it("generates R2 presigned PUT and GET URLs without auto-checksum params", async () => {
    const adapter = new S3CompatibleStorageAdapter({
      endpoint: "https://acct123.r2.cloudflarestorage.com",
      bucket: "vorpal-assets",
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key",
    })

    const put = await adapter.createPresignedUpload({
      key: "orgs/org_1/uploads/2026-12/a/photo.png",
      contentType: "image/png",
      contentLength: 1024,
      expiresInSec: 900,
    })

    const putUrl = new URL(put.url)
    expect(putUrl.hostname).toBe("vorpal-assets.acct123.r2.cloudflarestorage.com")
    expect(putUrl.searchParams.get("X-Amz-SignedHeaders")).toContain("content-type")
    expect(putUrl.searchParams.has("x-amz-checksum-crc32")).toBe(false)
    expect(put.headers).toEqual({ "Content-Type": "image/png" })

    const getUrl = new URL(
      await adapter.createPresignedReadUrl({
        key: "orgs/org_1/uploads/2026-12/a/photo.png",
        expiresInSec: 3600,
      })
    )
    expect(getUrl.searchParams.get("X-Amz-Signature")).toBeTruthy()
  })
})

describe("asset-service", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(repo.getOrgUsedBytes).mockResolvedValue(0)
    vi.mocked(repo.findReadyAssetBySha256).mockResolvedValue(null)
    vi.mocked(repo.insertPendingAsset).mockImplementation(async (input) => ({
      id: input.id,
      orgId: input.orgId,
      userId: input.userId ?? null,
      workflowId: input.workflowId ?? null,
      bucketKey: input.bucketKey,
      filename: input.filename,
      sha256: input.sha256 ?? null,
      mimeType: input.mimeType,
      bytes: input.bytes,
      width: null,
      height: null,
      durationMs: null,
      thumbnailAssetId: null,
      source: input.source,
      status: "pending",
      provider: "r2",
      expiresAt: null,
      createdAt: new Date(),
      deletedAt: null,
    }))
  })

  it("deduplicates uploads with matching SHA-256 within the same org", async () => {
    vi.mocked(repo.findReadyAssetBySha256).mockResolvedValue({
      id: ASSET_UUID,
      orgId: ORG_ID,
      userId: USER_ID,
      workflowId: null,
      bucketKey: "orgs/org_123/uploads/2026-12/existing/photo.png",
      filename: "photo.png",
      sha256: SHA256_A,
      mimeType: "image/png",
      bytes: 2048,
      width: 100,
      height: 100,
      durationMs: null,
      thumbnailAssetId: null,
      source: "upload",
      status: "ready",
      provider: "r2",
      expiresAt: null,
      createdAt: new Date(),
      deletedAt: null,
    })

    const storage = createMockStorage()
    const result = await presignAssetUpload(
      {
        orgId: ORG_ID,
        userId: USER_ID,
        filename: "photo.png",
        mimeType: "image/png",
        bytes: 2048,
        sha256: SHA256_A,
      },
      storage
    )

    expect(result.deduplicated).toBe(true)
    expect(storage.createPresignedUpload).not.toHaveBeenCalled()
  })

  it("creates a pending asset with a valid UUIDv7 and returns a presigned upload", async () => {
    const storage = createMockStorage()
    const result = await presignAssetUpload(
      {
        orgId: ORG_ID,
        userId: USER_ID,
        filename: "photo.png",
        mimeType: "image/png",
        bytes: 2048,
      },
      storage
    )

    expect(result.deduplicated).toBe(false)
    if (!result.deduplicated) {
      expect(isUuid(result.assetId)).toBe(true)
      expect(result.assetId[14]).toBe("7")
      expect(result.headers).toEqual({ "Content-Type": "image/png" })
    }
    expect(repo.insertPendingAsset).toHaveBeenCalledOnce()
    expect(storage.createPresignedUpload).toHaveBeenCalledOnce()
  })

  it("rejects unowned workflowId and oversized uploads", async () => {
    const storage = createMockStorage()
    vi.mocked(isWorkflowOwnedByOrg).mockResolvedValue(false)

    await expect(
      presignAssetUpload(
        {
          orgId: ORG_ID,
          userId: USER_ID,
          filename: "thumb.png",
          mimeType: "image/png",
          bytes: 1024,
          source: "thumbnail",
          workflowId: WORKFLOW_UUID,
        },
        storage
      )
    ).rejects.toMatchObject({ code: "not_found" })

    await expect(
      presignAssetUpload(
        {
          orgId: ORG_ID,
          userId: USER_ID,
          filename: "huge.mp4",
          mimeType: "video/mp4",
          bytes: MAX_UPLOAD_BYTES + 1,
        },
        storage
      )
    ).rejects.toMatchObject({ code: "validation" })
  })

  it("verifies object size via headObject on complete and cleans up invalid uploads", async () => {
    const storage = createMockStorage()
    vi.mocked(storage.headObject).mockResolvedValue({
      bytes: MAX_UPLOAD_BYTES + 10,
      contentType: "video/mp4",
    })
    vi.mocked(repo.findAssetForOrg).mockResolvedValue({
      id: ASSET_UUID,
      orgId: ORG_ID,
      userId: USER_ID,
      workflowId: null,
      bucketKey: "orgs/org_123/uploads/2026-12/id/video.mp4",
      filename: "video.mp4",
      sha256: null,
      mimeType: "video/mp4",
      bytes: 1000,
      width: null,
      height: null,
      durationMs: null,
      thumbnailAssetId: null,
      source: "upload",
      status: "pending",
      provider: "r2",
      expiresAt: null,
      createdAt: new Date(),
      deletedAt: null,
    })

    await expect(
      completeAssetUpload({ orgId: ORG_ID, assetId: ASSET_UUID }, storage)
    ).rejects.toBeInstanceOf(AssetError)

    expect(storage.deleteObjects).toHaveBeenCalledWith([
      "orgs/org_123/uploads/2026-12/id/video.mp4",
    ])
    expect(repo.markAssetDeleted).toHaveBeenCalledWith(ASSET_UUID, ORG_ID)
  })

  it("rejects uploads larger than declared bytes or exceeding org quota in completeAssetUpload", async () => {
    const storage = createMockStorage()
    vi.mocked(storage.headObject).mockResolvedValue({
      bytes: 2048,
      contentType: "image/png",
    })
    vi.mocked(repo.findAssetForOrg).mockResolvedValue({
      id: ASSET_UUID,
      orgId: ORG_ID,
      userId: USER_ID,
      workflowId: null,
      bucketKey: "orgs/org_123/uploads/2026-12/id/photo.png",
      filename: "photo.png",
      sha256: null,
      mimeType: "image/png",
      bytes: 1,
      width: null,
      height: null,
      durationMs: null,
      thumbnailAssetId: null,
      source: "upload",
      status: "pending",
      provider: "r2",
      expiresAt: null,
      createdAt: new Date(),
      deletedAt: null,
    })

    await expect(
      completeAssetUpload({ orgId: ORG_ID, assetId: ASSET_UUID }, storage)
    ).rejects.toMatchObject({ code: "validation" })

    expect(storage.deleteObjects).toHaveBeenCalledWith([
      "orgs/org_123/uploads/2026-12/id/photo.png",
    ])
    expect(repo.markAssetDeleted).toHaveBeenCalledWith(ASSET_UUID, ORG_ID)
    expect(repo.markAssetReady).not.toHaveBeenCalled()

    vi.clearAllMocks()
    vi.mocked(storage.headObject).mockResolvedValue({
      bytes: 2048,
      contentType: "image/png",
    })
    vi.mocked(repo.findAssetForOrg).mockResolvedValue({
      id: ASSET_UUID,
      orgId: ORG_ID,
      userId: USER_ID,
      workflowId: null,
      bucketKey: "orgs/org_123/uploads/2026-12/id/photo.png",
      filename: "photo.png",
      sha256: null,
      mimeType: "image/png",
      bytes: 2048,
      width: null,
      height: null,
      durationMs: null,
      thumbnailAssetId: null,
      source: "upload",
      status: "pending",
      provider: "r2",
      expiresAt: null,
      createdAt: new Date(),
      deletedAt: null,
    })
    vi.mocked(repo.getOrgUsedBytes).mockResolvedValue(
      DEFAULT_ORG_STORAGE_QUOTA_BYTES + 1
    )

    await expect(
      completeAssetUpload({ orgId: ORG_ID, assetId: ASSET_UUID }, storage)
    ).rejects.toMatchObject({ code: "quota_exceeded" })

    expect(storage.deleteObjects).toHaveBeenCalledWith([
      "orgs/org_123/uploads/2026-12/id/photo.png",
    ])
    expect(repo.markAssetDeleted).toHaveBeenCalledWith(ASSET_UUID, ORG_ID)
    expect(repo.markAssetReady).not.toHaveBeenCalled()
  })

  it("hydrates org-owned AssetRefs with fresh signed URLs and blocks cross-tenant IDs", async () => {
    const storage = createMockStorage()
    vi.mocked(repo.findReadyAssetsByIds).mockResolvedValue([
      {
        id: ASSET_UUID,
        orgId: ORG_ID,
        userId: USER_ID,
        workflowId: null,
        bucketKey: "orgs/org_123/uploads/2026-12/id/photo.png",
        filename: "photo.png",
        sha256: null,
        mimeType: "image/png",
        bytes: 2048,
        width: 800,
        height: 600,
        durationMs: null,
        thumbnailAssetId: null,
        source: "upload",
        status: "ready",
        provider: "r2",
        expiresAt: null,
        createdAt: new Date(),
        deletedAt: null,
      },
    ])

    const hydrated = await hydrateAssetRefsInRecord(
      ORG_ID,
      {
        images: [
          {
            id: ASSET_UUID,
            url: assetContentPath(ASSET_UUID),
            mimeType: "image/png",
          },
        ],
      },
      storage
    )

    const images = hydrated.images as Array<{ url: string }>
    expect(images[0]?.url).toBe(
      "https://r2.example.test/orgs/org_123/uploads/2026-12/id/photo.png?sig=get"
    )

    vi.mocked(repo.findReadyAssetsByIds).mockResolvedValue([])
    await expect(
      assertOrgAssetsReady(ORG_ID, {
        images: [{ id: ASSET_UUID, url: "https://evil.test/x", mimeType: "image/png" }],
      })
    ).rejects.toMatchObject({ code: "forbidden" })
  })

  it("refreshes ready AssetRefs best-effort while leaving missing and external refs untouched", async () => {
    const storage = createMockStorage()
    const missingUuid = "0194b1a0-0000-7000-8000-000000000099"
    vi.mocked(repo.findReadyAssetsByIds).mockResolvedValue([
      {
        id: ASSET_UUID,
        orgId: ORG_ID,
        userId: USER_ID,
        workflowId: null,
        bucketKey: "orgs/org_123/uploads/2026-12/id/photo.png",
        filename: "photo.png",
        sha256: null,
        mimeType: "image/png",
        bytes: 2048,
        width: 800,
        height: 600,
        durationMs: null,
        thumbnailAssetId: null,
        source: "upload",
        status: "ready",
        provider: "r2",
        expiresAt: null,
        createdAt: new Date(),
        deletedAt: null,
      },
    ])

    const input = {
      ready: {
        id: ASSET_UUID,
        url: "https://expired.example.test/old",
        mimeType: "image/png",
      },
      missing: {
        id: missingUuid,
        url: "https://expired.example.test/missing",
        mimeType: "image/png",
      },
      external: {
        id: "external-non-uuid",
        url: "https://cdn.example.test/ext.png",
        mimeType: "image/png",
      },
    }

    const refreshed = await refreshAssetRefsForOrg(ORG_ID, input, storage)
    expect(refreshed.ready.url).toBe(
      "https://r2.example.test/orgs/org_123/uploads/2026-12/id/photo.png?sig=get"
    )
    expect(refreshed.missing.url).toBe("https://expired.example.test/missing")
    expect(refreshed.external.url).toBe("https://cdn.example.test/ext.png")

    vi.mocked(repo.findReadyAssetsByIds).mockRejectedValueOnce(new Error("db error"))
    await expect(
      refreshAssetRefsForOrg(ORG_ID, input, storage)
    ).resolves.toEqual(input)
  })
})

describe("purgeStaleAssets", () => {
  it("deletes R2 objects strictly before hard-deleting DB rows", async () => {
    const fixedNow = new Date("2026-12-05T12:00:00.000Z")
    const callOrder: string[] = []
    const storage = createMockStorage()
    vi.mocked(storage.deleteObjects).mockImplementation(async () => {
      callOrder.push("deleteObjects")
    })

    const listAssetsForPurge = vi.fn(async () => [
      { id: "asset_1", bucketKey: "orgs/o1/a1.png" },
      { id: "asset_2", bucketKey: "orgs/o1/a2.png" },
    ])
    const hardDeleteAssetsByIds = vi.fn(async (ids: readonly string[]) => {
      callOrder.push("hardDeleteAssetsByIds")
      return ids.length
    })

    const result = await purgeStaleAssets({
      storage,
      listAssetsForPurge,
      hardDeleteAssetsByIds,
      now: () => fixedNow,
    })

    const expectedGraceCutoff = new Date(
      fixedNow.getTime() - 24 * 60 * 60 * 1000
    )
    expect(listAssetsForPurge).toHaveBeenCalledWith({
      pendingBefore: expectedGraceCutoff,
      deletedBefore: expectedGraceCutoff,
      expiredBefore: fixedNow,
      limit: 500,
    })
    expect(callOrder).toEqual(["deleteObjects", "hardDeleteAssetsByIds"])
    expect(storage.deleteObjects).toHaveBeenCalledWith([
      "orgs/o1/a1.png",
      "orgs/o1/a2.png",
    ])
    expect(hardDeleteAssetsByIds).toHaveBeenCalledWith(["asset_1", "asset_2"])
    expect(result).toEqual({
      scannedCount: 2,
      deletedCount: 2,
      failedCount: 0,
    })
  })

  it("isolates batch R2 failures per key and never deletes DB rows for failed keys", async () => {
    const storage = createMockStorage()
    vi.mocked(storage.deleteObjects).mockImplementation(async (keys) => {
      if (keys.length > 1) {
        throw new Error("batch delete failed")
      }
      if (keys[0] === "orgs/o1/fail.png") {
        throw new Error("key delete failed")
      }
    })

    const listAssetsForPurge = vi.fn(async () => [
      { id: "asset_1", bucketKey: "orgs/o1/ok1.png" },
      { id: "asset_2", bucketKey: "orgs/o1/fail.png" },
      { id: "asset_3", bucketKey: "orgs/o1/ok2.png" },
    ])
    const hardDeleteAssetsByIds = vi.fn(
      async (ids: readonly string[]) => ids.length
    )

    const result = await purgeStaleAssets({
      storage,
      listAssetsForPurge,
      hardDeleteAssetsByIds,
    })

    expect(storage.deleteObjects).toHaveBeenCalledTimes(4)
    expect(hardDeleteAssetsByIds).toHaveBeenCalledOnce()
    expect(hardDeleteAssetsByIds).toHaveBeenCalledWith(["asset_1", "asset_3"])
    expect(result).toEqual({
      scannedCount: 3,
      deletedCount: 2,
      failedCount: 1,
    })
  })

  it("skips storage and DB calls when no assets are due and skips DB delete when all R2 deletes fail", async () => {
    const storage = createMockStorage()
    const listAssetsForPurge = vi.fn(
      async (): Promise<Array<{ id: string; bucketKey: string }>> => []
    )
    const hardDeleteAssetsByIds = vi.fn(async () => 0)

    const emptyResult = await purgeStaleAssets({
      storage,
      listAssetsForPurge,
      hardDeleteAssetsByIds,
    })
    expect(emptyResult).toEqual({
      scannedCount: 0,
      deletedCount: 0,
      failedCount: 0,
    })
    expect(storage.deleteObjects).not.toHaveBeenCalled()
    expect(hardDeleteAssetsByIds).not.toHaveBeenCalled()

    vi.mocked(storage.deleteObjects).mockRejectedValue(new Error("r2 down"))
    listAssetsForPurge.mockResolvedValue([
      { id: "asset_1", bucketKey: "orgs/o1/fail1.png" },
    ])

    const allFailedResult = await purgeStaleAssets({
      storage,
      listAssetsForPurge,
      hardDeleteAssetsByIds,
    })
    expect(allFailedResult).toEqual({
      scannedCount: 1,
      deletedCount: 0,
      failedCount: 1,
    })
    expect(hardDeleteAssetsByIds).not.toHaveBeenCalled()
  })

  it("drains multiple batches, excludes failed IDs from subsequent queries, and respects maxBatches", async () => {
    const storage = createMockStorage()
    vi.mocked(storage.deleteObjects).mockImplementation(async (keys) => {
      if (keys.length > 1 || keys[0] === "orgs/o1/fail.png") {
        throw new Error("r2 error")
      }
    })

    const allRows = [
      { id: "asset_1", bucketKey: "orgs/o1/ok1.png" },
      { id: "asset_2", bucketKey: "orgs/o1/fail.png" },
      { id: "asset_3", bucketKey: "orgs/o1/ok3.png" },
    ]
    const purgedIds = new Set<string>()
    const listAssetsForPurge = vi.fn(
      async (input: {
        limit: number
        excludeIds?: readonly string[]
      }): Promise<Array<{ id: string; bucketKey: string }>> => {
        const excluded = new Set(input.excludeIds ?? [])
        return allRows
          .filter((row) => !purgedIds.has(row.id) && !excluded.has(row.id))
          .slice(0, input.limit)
      }
    )
    const hardDeleteAssetsByIds = vi.fn(async (ids: readonly string[]) => {
      for (const id of ids) purgedIds.add(id)
      return ids.length
    })

    const result = await purgeStaleAssets({
      storage,
      listAssetsForPurge,
      hardDeleteAssetsByIds,
      batchSize: 2,
      maxBatches: 5,
    })

    expect(listAssetsForPurge).toHaveBeenCalledTimes(2)
    expect(listAssetsForPurge.mock.calls[1]?.[0].excludeIds).toEqual([
      "asset_2",
    ])
    expect(hardDeleteAssetsByIds).toHaveBeenNthCalledWith(1, ["asset_1"])
    expect(hardDeleteAssetsByIds).toHaveBeenNthCalledWith(2, ["asset_3"])
    expect(result).toEqual({
      scannedCount: 3,
      deletedCount: 2,
      failedCount: 1,
    })

    const cappedStorage = createMockStorage()
    const cappedList = vi.fn(async () => [
      { id: "x1", bucketKey: "k1" },
      { id: "x2", bucketKey: "k2" },
    ])
    const cappedDelete = vi.fn(async (ids: readonly string[]) => ids.length)
    const cappedResult = await purgeStaleAssets({
      storage: cappedStorage,
      listAssetsForPurge: cappedList,
      hardDeleteAssetsByIds: cappedDelete,
      batchSize: 2,
      maxBatches: 2,
    })
    expect(cappedList).toHaveBeenCalledTimes(2)
    expect(cappedResult).toEqual({
      scannedCount: 4,
      deletedCount: 4,
      failedCount: 0,
    })
  })

  it("chunks storage.deleteObjects into <= 1000 key chunks when batchSize > 1000", async () => {
    const storage = createMockStorage()
    const candidates = Array.from({ length: 1200 }, (_, i) => ({
      id: `asset_${i}`,
      bucketKey: `orgs/o1/key_${i}.png`,
    }))

    const listAssetsForPurge = vi
      .fn<
        () => Promise<Array<{ id: string; bucketKey: string }>>
      >()
      .mockResolvedValueOnce(candidates)
      .mockResolvedValueOnce([])
    const hardDeleteAssetsByIds = vi.fn(
      async (ids: readonly string[]) => ids.length
    )

    const result = await purgeStaleAssets({
      storage,
      listAssetsForPurge,
      hardDeleteAssetsByIds,
      batchSize: 1200,
    })

    expect(storage.deleteObjects).toHaveBeenCalledTimes(2)
    expect(vi.mocked(storage.deleteObjects).mock.calls[0]?.[0]).toHaveLength(
      1000
    )
    expect(vi.mocked(storage.deleteObjects).mock.calls[1]?.[0]).toHaveLength(
      200
    )
    expect(hardDeleteAssetsByIds).toHaveBeenCalledOnce()
    expect(hardDeleteAssetsByIds.mock.calls[0]?.[0]).toHaveLength(1200)
    expect(result).toEqual({
      scannedCount: 1200,
      deletedCount: 1200,
      failedCount: 0,
    })
  })
})
