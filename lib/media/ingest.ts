import type { AssetRef } from "@/features/flows/nodes/registries"
import type {
  AssetRow,
  InsertDerivedAssetInput,
} from "@/lib/storage/asset-repository"
import { buildDerivedKey } from "@/lib/storage/keys"
import type { ObjectStoragePort } from "@/lib/storage/port"
import { generateUuidV7 } from "@/lib/storage/uuid"
import {
  extensionForMimeType,
  MAX_UPLOAD_BYTES,
  normalizeMimeType,
  WORKFLOW_RUN_READ_TTL_SEC,
} from "@/lib/storage/validation"

import { MediaError } from "./types"

export type InsertDerivedAssetFn = (
  input: InsertDerivedAssetInput
) => Promise<AssetRow>

export type IngestMediaInput = {
  url: string
  orgId: string
  userId?: string
  workflowId?: string
  runId: string
  nodeRunId?: string
  filename?: string
  mimeType?: string
  bytes?: number
  width?: number
  height?: number
  durationMs?: number
  provider?: string
  expiresAt?: Date
  maxBytes?: number
  readTtlSec?: number
  abortSignal?: AbortSignal
}

export type IngestDeps = {
  storage: ObjectStoragePort
  insertDerivedAsset?: InsertDerivedAssetFn
  fetch?: typeof globalThis.fetch
  generateId?: () => string
}

type ValidatedMediaResponse = {
  body: ReadableStream<Uint8Array>
  mimeType: string
  contentLength?: number
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // Ignore stream cancellation failures during error cleanup.
  }
}

function resolveMimeType(
  headerMime: string | null,
  fallbackMime?: string
): string | null {
  if (headerMime && headerMime.trim().length > 0) {
    const normalized = normalizeMimeType(headerMime)
    if (!normalized) return null
    if (normalized === "application/octet-stream" && fallbackMime) {
      return normalizeMimeType(fallbackMime) ?? normalized
    }
    return normalized
  }
  return fallbackMime ? normalizeMimeType(fallbackMime) : null
}

function parseContentLength(
  headerValue: string | null
): number | "invalid" | undefined {
  if (headerValue === null) return undefined
  const trimmed = headerValue.trim()
  if (!/^\d+$/.test(trimmed)) return "invalid"
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) ? parsed : "invalid"
}

function parseHttpUrl(rawUrl: string): string {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawUrl)
  } catch {
    throw new MediaError("invalid_input", "Invalid external media URL.", {
      retryable: false,
    })
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new MediaError(
      "invalid_input",
      "External media URL must use http or https.",
      { retryable: false }
    )
  }

  return parsedUrl.toString()
}

async function fetchValidatedMedia(
  input: IngestMediaInput,
  fetchFn: typeof globalThis.fetch,
  maxBytes: number
): Promise<ValidatedMediaResponse> {
  const url = parseHttpUrl(input.url)

  let response: Response
  try {
    response = await fetchFn(url, { signal: input.abortSignal })
  } catch (error) {
    throw new MediaError("upstream", "Failed to fetch external media.", {
      retryable: !input.abortSignal?.aborted,
      cause: error,
    })
  }

  if (!response.ok) {
    await cancelBody(response)
    const retryable =
      response.status === 408 ||
      response.status === 429 ||
      response.status >= 500
    throw new MediaError(
      "upstream",
      `Upstream media fetch failed with status ${response.status}.`,
      { retryable }
    )
  }

  const mimeType = resolveMimeType(
    response.headers.get("content-type"),
    input.mimeType
  )
  if (!mimeType) {
    await cancelBody(response)
    throw new MediaError(
      "invalid_input",
      "Unsupported or disallowed media MIME type.",
      { retryable: false }
    )
  }

  const rawContentEncoding = response.headers
    .get("content-encoding")
    ?.trim()
    .toLowerCase()
  const hasEncodedBody =
    Boolean(rawContentEncoding) && rawContentEncoding !== "identity"
  const rawContentLength = parseContentLength(
    response.headers.get("content-length")
  )
  if (rawContentLength === "invalid") {
    await cancelBody(response)
    throw new MediaError(
      "upstream",
      "Invalid Content-Length header on external media response.",
      { retryable: false }
    )
  }
  const contentLength = hasEncodedBody ? undefined : rawContentLength
  if (contentLength !== undefined && contentLength > maxBytes) {
    await cancelBody(response)
    throw new MediaError(
      "invalid_input",
      `Media size (${contentLength} bytes) exceeds limit of ${maxBytes} bytes.`,
      { retryable: false }
    )
  }

  if (!response.body) {
    throw new MediaError("upstream", "External media response had no body.", {
      retryable: true,
    })
  }

  return { body: response.body, mimeType, contentLength }
}

export async function ingestExternalMedia(
  input: IngestMediaInput,
  deps: IngestDeps
): Promise<AssetRef> {
  const maxBytes = input.maxBytes ?? MAX_UPLOAD_BYTES
  const { body, mimeType, contentLength } = await fetchValidatedMedia(
    input,
    deps.fetch ?? globalThis.fetch,
    maxBytes
  )

  const assetId = (deps.generateId ?? generateUuidV7)()
  const extension = extensionForMimeType(mimeType)
  const key = buildDerivedKey({
    orgId: input.orgId,
    workflowId: input.workflowId ?? "default",
    runId: input.runId,
    nodeRunId: input.nodeRunId ?? "node",
    assetId,
    extension,
  })
  const filename = input.filename ?? `${assetId}.${extension}`

  let streamedBytes = 0
  const byteLimiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      streamedBytes += chunk.byteLength
      if (streamedBytes > maxBytes) {
        controller.error(
          new MediaError(
            "invalid_input",
            `Media stream exceeded limit of ${maxBytes} bytes.`,
            { retryable: false }
          )
        )
        return
      }
      controller.enqueue(chunk)
    },
  })

  const insertDerivedAsset =
    deps.insertDerivedAsset ??
    (await import("@/lib/storage/asset-repository")).insertDerivedAsset

  try {
    await deps.storage.putStream({
      key,
      body: body.pipeThrough(byteLimiter),
      contentType: mimeType,
      contentLength,
      abortSignal: input.abortSignal,
    })

    const signedUrl = await deps.storage.createPresignedReadUrl({
      key,
      expiresInSec: input.readTtlSec ?? WORKFLOW_RUN_READ_TTL_SEC,
      responseContentType: mimeType,
    })

    const bytes =
      streamedBytes > 0 ? streamedBytes : (contentLength ?? input.bytes ?? 0)

    const row = await insertDerivedAsset({
      id: assetId,
      orgId: input.orgId,
      userId: input.userId,
      workflowId: input.workflowId,
      bucketKey: key,
      filename,
      mimeType,
      bytes,
      width: input.width,
      height: input.height,
      durationMs: input.durationMs,
      provider: input.provider,
      expiresAt: input.expiresAt,
    })

    return {
      id: row.id,
      url: signedUrl,
      mimeType: row.mimeType,
      name: row.filename ?? undefined,
      bytes: row.bytes,
      width: row.width ?? undefined,
      height: row.height ?? undefined,
      durationMs: row.durationMs ?? undefined,
      thumbnailUrl: row.mimeType.startsWith("image/") ? signedUrl : undefined,
    }
  } catch (error) {
    try {
      await deps.storage.deleteObjects([key])
    } catch {
      // Best-effort cleanup so the primary ingest error surfaces unchanged.
    }
    throw error
  }
}
