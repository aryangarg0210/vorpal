import { isWorkflowOwnedByOrg } from "@/features/flows/lib/repository"
import {
  isAssetRef,
  type AssetRef,
  type PortValue,
} from "@/features/flows/nodes/registries"

import {
  findAssetForOrg,
  findReadyAssetBySha256,
  findReadyAssetsByIds,
  getOrgUsedBytes,
  insertPendingAsset,
  listReadyOrgAssets,
  markAssetDeleted,
  markAssetReady,
  type AssetRow,
  type AssetSource,
} from "./asset-repository"
import {
  buildThumbnailKey,
  buildUploadKey,
  getObjectStorage,
  sanitizeFilename,
} from "./index"
import type { ObjectStoragePort } from "./port"
import { generateUuidV7 } from "./uuid"
import {
  ALLOWED_THUMBNAIL_MIME_TYPES,
  assetContentPath,
  DEFAULT_ORG_STORAGE_QUOTA_BYTES,
  extensionForMimeType,
  isAcceptedMimeType,
  isSha256Hex,
  isUuid,
  MAX_THUMBNAIL_BYTES,
  MAX_UPLOAD_BYTES,
  normalizeMimeType,
  PRESIGN_READ_TTL_SEC,
  PRESIGN_UPLOAD_TTL_SEC,
  WORKFLOW_RUN_READ_TTL_SEC,
} from "./validation"

export type AssetErrorCode =
  | "validation"
  | "not_found"
  | "forbidden"
  | "quota_exceeded"

export class AssetError extends Error {
  constructor(
    readonly code: AssetErrorCode,
    message: string
  ) {
    super(message)
    this.name = "AssetError"
  }
}

export type PresignAssetInput = {
  orgId: string
  userId: string
  filename: string
  mimeType: string
  bytes: number
  sha256?: string
  source?: AssetSource
  workflowId?: string
  acceptedPrefixes?: readonly string[]
}

export type PresignAssetResult =
  | { deduplicated: true; asset: AssetRef }
  | {
      deduplicated: false
      assetId: string
      uploadUrl: string
      headers: Record<string, string>
      expiresInSec: number
    }

export function toAssetRef(row: AssetRow, url?: string): AssetRef {
  const contentUrl = url ?? assetContentPath(row.id)
  const isImage = row.mimeType.startsWith("image/")
  const thumbnailUrl = row.thumbnailAssetId
    ? assetContentPath(row.thumbnailAssetId)
    : isImage
      ? contentUrl
      : undefined

  return {
    id: row.id,
    url: contentUrl,
    mimeType: row.mimeType,
    name: row.filename ?? undefined,
    bytes: row.bytes,
    width: row.width ?? undefined,
    height: row.height ?? undefined,
    durationMs: row.durationMs ?? undefined,
    thumbnailUrl,
  }
}

function maxBytesForSource(source: AssetSource): number {
  return source === "thumbnail" ? MAX_THUMBNAIL_BYTES : MAX_UPLOAD_BYTES
}

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false
  const err = error as { code?: string; cause?: { code?: string } }
  return err.code === "23505" || err.cause?.code === "23505"
}

export async function presignAssetUpload(
  input: PresignAssetInput,
  storage: ObjectStoragePort = getObjectStorage()
): Promise<PresignAssetResult> {
  const source: AssetSource = input.source ?? "upload"
  const mimeType = normalizeMimeType(input.mimeType)
  if (!mimeType) {
    throw new AssetError("validation", "Unsupported or invalid file type.")
  }

  if (source === "thumbnail" && !ALLOWED_THUMBNAIL_MIME_TYPES.has(mimeType)) {
    throw new AssetError(
      "validation",
      "Thumbnails must be PNG, JPEG, WebP, GIF, or AVIF images."
    )
  }

  if (!isAcceptedMimeType(mimeType, input.acceptedPrefixes)) {
    throw new AssetError(
      "validation",
      `This field does not accept ${mimeType} files.`
    )
  }

  const maxBytes = maxBytesForSource(source)
  if (!Number.isInteger(input.bytes) || input.bytes <= 0) {
    throw new AssetError("validation", "File size must be greater than zero.")
  }
  if (input.bytes > maxBytes) {
    throw new AssetError(
      "validation",
      `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`
    )
  }

  const sha256 = input.sha256?.toLowerCase()
  if (sha256 !== undefined && !isSha256Hex(sha256)) {
    throw new AssetError("validation", "Invalid SHA-256 digest.")
  }

  if (input.workflowId !== undefined) {
    if (!isUuid(input.workflowId)) {
      throw new AssetError("validation", "Invalid workflow id.")
    }
    const owned = await isWorkflowOwnedByOrg(input.workflowId, input.orgId)
    if (!owned) {
      throw new AssetError("not_found", "Workflow was not found.")
    }
  }

  if (sha256 && source !== "thumbnail") {
    const existing = await findReadyAssetBySha256(input.orgId, sha256)
    if (existing && existing.mimeType === mimeType) {
      return { deduplicated: true, asset: toAssetRef(existing) }
    }
  }

  const usedBytes = await getOrgUsedBytes(input.orgId)
  if (usedBytes + input.bytes > DEFAULT_ORG_STORAGE_QUOTA_BYTES) {
    throw new AssetError(
      "quota_exceeded",
      "Your organization has reached its storage quota."
    )
  }

  const assetId = generateUuidV7()
  const safeName = sanitizeFilename(input.filename)
  const bucketKey =
    source === "thumbnail" && input.workflowId
      ? buildThumbnailKey({
          orgId: input.orgId,
          workflowId: input.workflowId,
          assetId,
          extension: extensionForMimeType(mimeType),
        })
      : buildUploadKey({
          orgId: input.orgId,
          assetId,
          filename: safeName,
        })

  await insertPendingAsset({
    id: assetId,
    orgId: input.orgId,
    userId: input.userId,
    workflowId: input.workflowId,
    bucketKey,
    filename: safeName,
    sha256,
    mimeType,
    bytes: input.bytes,
    source,
  })

  try {
    const presigned = await storage.createPresignedUpload({
      key: bucketKey,
      contentType: mimeType,
      contentLength: input.bytes,
      expiresInSec: PRESIGN_UPLOAD_TTL_SEC,
    })

    return {
      deduplicated: false,
      assetId,
      uploadUrl: presigned.url,
      headers: presigned.headers,
      expiresInSec: presigned.expiresInSec,
    }
  } catch (error) {
    await markAssetDeleted(assetId, input.orgId).catch(() => {})
    throw error
  }
}

export async function completeAssetUpload(
  input: {
    orgId: string
    assetId: string
    width?: number
    height?: number
    durationMs?: number
  },
  storage: ObjectStoragePort = getObjectStorage()
): Promise<AssetRef> {
  if (!isUuid(input.assetId)) {
    throw new AssetError("not_found", "Asset was not found.")
  }

  const asset = await findAssetForOrg(input.assetId, input.orgId)
  if (!asset || asset.status === "deleted") {
    throw new AssetError("not_found", "Asset was not found.")
  }
  if (asset.status === "ready") {
    return toAssetRef(asset)
  }

  const head = await storage.headObject(asset.bucketKey)
  if (!head) {
    throw new AssetError(
      "validation",
      "Uploaded file was not found in storage. Please upload again."
    )
  }

  const maxBytes = maxBytesForSource(asset.source)
  if (head.bytes <= 0 || head.bytes > maxBytes || head.bytes > asset.bytes) {
    await storage.deleteObjects([asset.bucketKey]).catch(() => {})
    await markAssetDeleted(asset.id, input.orgId)
    throw new AssetError(
      "validation",
      head.bytes > asset.bytes
        ? `Uploaded file size (${head.bytes} bytes) exceeds declared size (${asset.bytes} bytes).`
        : `Uploaded file size (${head.bytes} bytes) is outside allowed bounds.`
    )
  }

  const usedBytes = await getOrgUsedBytes(input.orgId)
  if (usedBytes - asset.bytes + head.bytes > DEFAULT_ORG_STORAGE_QUOTA_BYTES) {
    await storage.deleteObjects([asset.bucketKey]).catch(() => {})
    await markAssetDeleted(asset.id, input.orgId)
    throw new AssetError(
      "quota_exceeded",
      "Your organization has reached its storage quota."
    )
  }

  try {
    const updated = await markAssetReady({
      id: asset.id,
      orgId: input.orgId,
      bytes: head.bytes,
      width: input.width,
      height: input.height,
      durationMs: input.durationMs,
    })

    if (updated) {
      return toAssetRef(updated)
    }

    const latest = await findAssetForOrg(asset.id, input.orgId)
    if (latest && latest.status === "ready") {
      return toAssetRef(latest)
    }
    throw new AssetError("not_found", "Asset was not found.")
  } catch (error) {
    // Another concurrent upload with the same sha256 won the unique index first.
    if (isUniqueViolation(error) && asset.sha256) {
      const winner = await findReadyAssetBySha256(input.orgId, asset.sha256)
      await storage.deleteObjects([asset.bucketKey]).catch(() => {})
      await markAssetDeleted(asset.id, input.orgId).catch(() => {})
      if (winner) {
        return toAssetRef(winner)
      }
    }
    throw error
  }
}

export async function resolveAssetDownloadUrl(
  input: {
    orgId: string
    assetId: string
    expiresInSec?: number
    download?: boolean
  },
  storage: ObjectStoragePort = getObjectStorage()
): Promise<string> {
  if (!isUuid(input.assetId)) {
    throw new AssetError("not_found", "Asset was not found.")
  }

  const asset = await findAssetForOrg(input.assetId, input.orgId)
  if (!asset || asset.status !== "ready") {
    throw new AssetError("not_found", "Asset was not found.")
  }

  const disposition = input.download && asset.filename
    ? `attachment; filename="${sanitizeFilename(asset.filename)}"`
    : undefined

  return storage.createPresignedReadUrl({
    key: asset.bucketKey,
    expiresInSec: input.expiresInSec ?? PRESIGN_READ_TTL_SEC,
    responseContentDisposition: disposition,
    responseContentType: asset.mimeType,
  })
}

export async function listOrgImageAssets(
  orgId: string,
  limit = 24
): Promise<AssetRef[]> {
  const rows = await listReadyOrgAssets(orgId, {
    limit,
    mimePrefix: "image/",
  })
  return rows.map((row) => toAssetRef(row))
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function collectAssetRefs(
  value: unknown,
  ids: Set<string>,
  strict: boolean
): void {
  if (isAssetRef(value)) {
    if (!isUuid(value.id)) {
      if (strict) {
        throw new AssetError("validation", `Invalid asset id "${value.id}".`)
      }
      return
    }
    ids.add(value.id)
    return
  }

  if (Array.isArray(value)) {
    for (const item of value) collectAssetRefs(item, ids, strict)
    return
  }

  if (isPlainObject(value)) {
    for (const entry of Object.values(value)) {
      collectAssetRefs(entry, ids, strict)
    }
  }
}

function replaceAssetRefs<T>(
  value: T,
  resolved: ReadonlyMap<string, AssetRef>
): T {
  if (isAssetRef(value)) {
    return (resolved.get(value.id) ?? value) as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceAssetRefs(item, resolved)) as T
  }
  if (isPlainObject(value)) {
    const next: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      next[key] = replaceAssetRefs(entry, resolved)
    }
    return next as T
  }
  return value
}

export async function assertOrgAssetsReady(
  orgId: string,
  ...containers: unknown[]
): Promise<void> {
  const ids = new Set<string>()
  for (const container of containers) {
    if (container !== undefined) collectAssetRefs(container, ids, true)
  }
  if (ids.size === 0) return

  const rows = await findReadyAssetsByIds(orgId, [...ids])
  const readyIds = new Set(rows.map((row) => row.id))
  for (const id of ids) {
    if (!readyIds.has(id)) {
      throw new AssetError(
        "forbidden",
        "An attached asset is missing or unavailable to this organization."
      )
    }
  }
}

async function buildHydratedAssetRefMap(
  orgId: string,
  rows: readonly AssetRow[],
  storage: ObjectStoragePort
): Promise<Map<string, AssetRef>> {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const thumbIds = [
    ...new Set(
      rows
        .map((row) => row.thumbnailAssetId)
        .filter((id): id is string => Boolean(id) && !byId.has(id!))
    ),
  ]
  if (thumbIds.length > 0) {
    const thumbRows = await findReadyAssetsByIds(orgId, thumbIds)
    for (const row of thumbRows) byId.set(row.id, row)
  }

  const signedUrls = new Map<string, string>()
  await Promise.all(
    [...byId.values()].map(async (row) => {
      const url = await storage.createPresignedReadUrl({
        key: row.bucketKey,
        expiresInSec: WORKFLOW_RUN_READ_TTL_SEC,
        responseContentType: row.mimeType,
      })
      signedUrls.set(row.id, url)
    })
  )

  const hydrated = new Map<string, AssetRef>()
  for (const row of rows) {
    const url = signedUrls.get(row.id)
    if (!url) continue
    const ref = toAssetRef(row, url)
    if (row.thumbnailAssetId && signedUrls.has(row.thumbnailAssetId)) {
      ref.thumbnailUrl = signedUrls.get(row.thumbnailAssetId)
    }
    hydrated.set(row.id, ref)
  }
  return hydrated
}

export async function hydrateAssetRefsInRecord(
  orgId: string,
  values: Record<string, PortValue>,
  storage: ObjectStoragePort = getObjectStorage()
): Promise<Record<string, PortValue>> {
  const ids = new Set<string>()
  collectAssetRefs(values, ids, true)
  if (ids.size === 0) return values

  const rows = await findReadyAssetsByIds(orgId, [...ids])
  const byId = new Map(rows.map((row) => [row.id, row]))

  for (const id of ids) {
    if (!byId.has(id)) {
      throw new AssetError(
        "forbidden",
        "An attached asset is missing or unavailable to this organization."
      )
    }
  }

  const hydrated = await buildHydratedAssetRefMap(orgId, rows, storage)
  return replaceAssetRefs(values, hydrated)
}

export async function refreshAssetRefsForOrg<T>(
  orgId: string,
  value: T,
  storage?: ObjectStoragePort
): Promise<T> {
  if (value === null || value === undefined || typeof value !== "object") {
    return value
  }
  const ids = new Set<string>()
  collectAssetRefs(value, ids, false)
  if (ids.size === 0) return value

  try {
    const rows = await findReadyAssetsByIds(orgId, [...ids])
    if (rows.length === 0) return value
    const resolvedStorage = storage ?? getObjectStorage()
    const hydrated = await buildHydratedAssetRefMap(orgId, rows, resolvedStorage)
    if (hydrated.size === 0) return value
    return replaceAssetRefs(value, hydrated)
  } catch {
    return value
  }
}
