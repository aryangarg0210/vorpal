import { Readable } from "node:stream"

import sharp, { type OutputInfo } from "sharp"

import type { AssetRef } from "@/features/flows/nodes/registries"
import { buildDerivedKey } from "@/lib/storage/keys"
import type { ObjectStoragePort } from "@/lib/storage/port"
import { generateUuidV7 } from "@/lib/storage/uuid"
import {
  extensionForMimeType,
  MAX_UPLOAD_BYTES,
  normalizeMimeType,
  WORKFLOW_RUN_READ_TTL_SEC,
} from "@/lib/storage/validation"

import type { IngestDeps } from "../ingest"
import {
  MediaError,
  type MediaAdapter,
  type MediaOperation,
  type MediaOperationKind,
  type MediaRequest,
  type MediaResult,
} from "../types"

export type SharpAdapterDeps = {
  storage: ObjectStoragePort
  insertDerivedAsset?: IngestDeps["insertDerivedAsset"]
  fetch?: typeof globalThis.fetch
  generateId?: () => string
  readUrlTtlSec?: number
}

type OutputFormatSpec = {
  format: "png" | "jpeg" | "webp"
  mimeType: "image/png" | "image/jpeg" | "image/webp"
  extension: string
}

const MAX_INPUT_PIXELS = 40_000_000

const SUPPORTED_OPERATIONS = new Set<MediaOperationKind>([
  "image.crop",
  "image.resize",
])

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  )
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  if (typeof signal.throwIfAborted === "function") {
    signal.throwIfAborted()
  }
  const error = new Error("Operation aborted")
  error.name = "AbortError"
  throw error
}

function isPositiveInt(value: number): boolean {
  return Number.isFinite(value) && Number.isInteger(value) && value > 0
}

function isNonNegativeInt(value: number): boolean {
  return Number.isFinite(value) && Number.isInteger(value) && value >= 0
}

type SharpOperation = Extract<
  MediaOperation,
  { kind: "image.crop" | "image.resize" }
>

function validateOperation(operation: MediaOperation): SharpOperation {
  switch (operation.kind) {
    case "image.crop": {
      if (
        !isNonNegativeInt(operation.x) ||
        !isNonNegativeInt(operation.y) ||
        !isPositiveInt(operation.width) ||
        !isPositiveInt(operation.height)
      ) {
        throw new MediaError(
          "invalid_input",
          "Crop rectangle requires non-negative integer origin and positive integer dimensions.",
          { retryable: false }
        )
      }
      if (
        operation.format !== undefined &&
        operation.format !== "png" &&
        operation.format !== "jpeg" &&
        operation.format !== "webp"
      ) {
        throw new MediaError(
          "invalid_input",
          'Crop format must be "png", "jpeg", or "webp".',
          { retryable: false }
        )
      }
      return operation
    }

    case "image.resize": {
      if (operation.width === undefined && operation.height === undefined) {
        throw new MediaError(
          "invalid_input",
          "Resize operation requires at least one of width or height.",
          { retryable: false }
        )
      }
      if (
        (operation.width !== undefined && !isPositiveInt(operation.width)) ||
        (operation.height !== undefined && !isPositiveInt(operation.height))
      ) {
        throw new MediaError(
          "invalid_input",
          "Resize dimensions must be positive integers.",
          { retryable: false }
        )
      }
      return operation
    }

    default:
      throw new MediaError(
        "provider_unavailable",
        `Sharp adapter does not support operation "${operation.kind}".`,
        { retryable: false }
      )
  }
}

function parseHttpUrl(rawUrl: string): string {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawUrl)
  } catch {
    throw new MediaError("invalid_input", "Invalid source image URL.", {
      retryable: false,
    })
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new MediaError(
      "invalid_input",
      "Source image URL must use http or https.",
      { retryable: false }
    )
  }
  return parsedUrl.toString()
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

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // Ignore stream cancellation failures during error cleanup.
  }
}

async function fetchSourceImageStream(
  rawUrl: string,
  assetMimeType: string,
  fetchFn: typeof globalThis.fetch,
  signal?: AbortSignal
): Promise<{ body: ReadableStream<Uint8Array>; effectiveMimeType: string | null }> {
  const url = parseHttpUrl(rawUrl)

  let response: Response
  try {
    response = await fetchFn(url, { signal })
  } catch (error) {
    if (isAbortError(error)) throw error
    throwIfAborted(signal)
    throw new MediaError("upstream", "Failed to fetch source image.", {
      retryable: true,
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
      `Source image fetch failed with status ${response.status}.`,
      { retryable }
    )
  }

  const rawContentType = response.headers.get("content-type")
  let headerMime: string | null = null
  if (rawContentType && rawContentType.trim().length > 0) {
    headerMime = normalizeMimeType(rawContentType)
    if (
      !headerMime ||
      (!headerMime.startsWith("image/") &&
        headerMime !== "application/octet-stream")
    ) {
      await cancelBody(response)
      throw new MediaError(
        "invalid_input",
        "Unsupported or disallowed source image MIME type.",
        { retryable: false }
      )
    }
  }

  const normalizedAssetMime = assetMimeType.trim()
    ? normalizeMimeType(assetMimeType)
    : null
  if (assetMimeType.trim() && !normalizedAssetMime) {
    await cancelBody(response)
    throw new MediaError(
      "invalid_input",
      "Unsupported or disallowed source image MIME type.",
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
      "Invalid Content-Length header on source image response.",
      { retryable: false }
    )
  }
  const contentLength = hasEncodedBody ? undefined : rawContentLength
  if (contentLength !== undefined && contentLength > MAX_UPLOAD_BYTES) {
    await cancelBody(response)
    throw new MediaError(
      "invalid_input",
      `Source image size (${contentLength} bytes) exceeds limit of ${MAX_UPLOAD_BYTES} bytes.`,
      { retryable: false }
    )
  }
  if (contentLength === 0) {
    await cancelBody(response)
    throw new MediaError("invalid_input", "Source image response body is empty.", {
      retryable: false,
    })
  }

  if (!response.body) {
    throw new MediaError("upstream", "Source image response had no body.", {
      retryable: true,
    })
  }

  const effectiveMimeType =
    headerMime && headerMime !== "application/octet-stream"
      ? headerMime
      : normalizedAssetMime

  return { body: response.body, effectiveMimeType }
}

function resolveSourceFormatFromMime(
  mimeType: string | null | undefined
): "png" | "jpeg" | "webp" | undefined {
  if (mimeType === "image/jpeg") return "jpeg"
  if (mimeType === "image/webp") return "webp"
  if (mimeType === "image/png") return "png"
  return undefined
}

function resolveOutputFormat(sourceFormat?: string): OutputFormatSpec {
  if (sourceFormat === "jpeg") {
    return {
      format: "jpeg",
      mimeType: "image/jpeg",
      extension: extensionForMimeType("image/jpeg"),
    }
  }
  if (sourceFormat === "webp") {
    return {
      format: "webp",
      mimeType: "image/webp",
      extension: extensionForMimeType("image/webp"),
    }
  }
  return {
    format: "png",
    mimeType: "image/png",
    extension: extensionForMimeType("image/png"),
  }
}

function isSharpInputError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  if (
    /extract_area|bad extract area|unsupported image format|input image exceeds pixel limit|input buffer|vips/i.test(
      message
    )
  ) {
    return true
  }
  if (typeof error === "object" && error !== null && "cause" in error) {
    return isSharpInputError((error as { cause: unknown }).cause)
  }
  return false
}

export function createSharpAdapter(deps: SharpAdapterDeps): MediaAdapter {
  const fetchFn = deps.fetch ?? globalThis.fetch
  const generateId = deps.generateId ?? generateUuidV7
  const readUrlTtlSec = deps.readUrlTtlSec ?? WORKFLOW_RUN_READ_TTL_SEC

  return {
    name: "sharp",
    supports(kind) {
      return SUPPORTED_OPERATIONS.has(kind)
    },
    async process(request: MediaRequest): Promise<MediaResult> {
      throwIfAborted(request.abortSignal)
      const operation = validateOperation(request.operation)

      const { body: sourceBody, effectiveMimeType } =
        await fetchSourceImageStream(
          request.asset.url,
          request.asset.mimeType,
          fetchFn,
          request.abortSignal
        )

      const output = resolveOutputFormat(
        operation.kind === "image.crop" && operation.format
          ? operation.format
          : resolveSourceFormatFromMime(effectiveMimeType)
      )

      let pipeline = sharp({
        limitInputPixels: MAX_INPUT_PIXELS,
        failOn: "error",
      })

      if (operation.kind === "image.crop") {
        pipeline = pipeline.extract({
          left: operation.x,
          top: operation.y,
          width: operation.width,
          height: operation.height,
        })
      } else {
        pipeline = pipeline.resize({
          width: operation.width,
          height: operation.height,
          fit: operation.fit,
        })
      }

      if (output.format === "jpeg") {
        pipeline = pipeline.jpeg()
      } else if (output.format === "webp") {
        pipeline = pipeline.webp()
      } else {
        pipeline = pipeline.png()
      }

      let outputInfo: OutputInfo | undefined
      let sharpPipelineFailed = false
      pipeline.on("info", (info) => {
        outputInfo = info
      })
      pipeline.on("error", () => {
        sharpPipelineFailed = true
      })

      let sourceBytes = 0
      let streamLimitError: MediaError | undefined
      const byteLimiter = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          sourceBytes += chunk.byteLength
          if (sourceBytes > MAX_UPLOAD_BYTES) {
            streamLimitError = new MediaError(
              "invalid_input",
              `Source image stream exceeded limit of ${MAX_UPLOAD_BYTES} bytes.`,
              { retryable: false }
            )
            controller.error(streamLimitError)
            return
          }
          controller.enqueue(chunk)
        },
        flush(controller) {
          if (sourceBytes === 0) {
            streamLimitError = new MediaError(
              "invalid_input",
              "Source image response body is empty.",
              { retryable: false }
            )
            controller.error(streamLimitError)
          }
        },
      })

      let sourceReadError: unknown
      const nodeSource = Readable.fromWeb(
        sourceBody.pipeThrough(byteLimiter) as unknown as Parameters<
          typeof Readable.fromWeb
        >[0]
      )
      nodeSource.on("error", (err) => {
        if (err !== streamLimitError) {
          sourceReadError = err
        }
        pipeline.destroy(err)
      })
      pipeline.on("close", () => {
        if (!nodeSource.destroyed) {
          nodeSource.destroy()
        }
      })
      nodeSource.pipe(pipeline)

      let streamedBytes = 0
      const byteCounter = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          streamedBytes += chunk.byteLength
          controller.enqueue(chunk)
        },
      })
      const outputStream = (
        Readable.toWeb(pipeline) as unknown as ReadableStream<Uint8Array>
      ).pipeThrough(byteCounter)

      const assetId = generateId()
      const key = buildDerivedKey({
        orgId: request.context.orgId,
        workflowId: request.context.workflowId,
        runId: request.context.runId,
        nodeRunId: request.context.nodeRunId ?? "node",
        assetId,
        extension: output.extension,
      })
      const filename = `${assetId}.${output.extension}`

      const insertDerivedAsset =
        deps.insertDerivedAsset ??
        (await import("@/lib/storage/asset-repository")).insertDerivedAsset

      try {
        await deps.storage.putStream({
          key,
          body: outputStream,
          contentType: output.mimeType,
          abortSignal: request.abortSignal,
        })

        const bytes =
          streamedBytes > 0 ? streamedBytes : (outputInfo?.size ?? 0)
        const width = outputInfo?.width ?? operation.width
        const height = outputInfo?.height ?? operation.height

        const row = await insertDerivedAsset({
          id: assetId,
          orgId: request.context.orgId,
          userId: request.context.userId,
          workflowId: request.context.workflowId,
          bucketKey: key,
          filename,
          mimeType: output.mimeType,
          bytes,
          width,
          height,
          provider: "sharp",
        })

        const signedUrl = await deps.storage.createPresignedReadUrl({
          key,
          expiresInSec: readUrlTtlSec,
          responseContentType: row.mimeType,
        })

        const asset: AssetRef = {
          id: row.id,
          url: signedUrl,
          mimeType: row.mimeType,
          name: row.filename ?? undefined,
          bytes: row.bytes,
          width: row.width ?? undefined,
          height: row.height ?? undefined,
          durationMs: row.durationMs ?? undefined,
          thumbnailUrl: signedUrl,
        }

        return {
          asset,
          costUsdMicros: 0,
          provider: "sharp",
        }
      } catch (error) {
        try {
          await deps.storage.deleteObjects([key])
        } catch {
          // Best-effort cleanup so the primary error surfaces unchanged.
        }
        if (isAbortError(error)) throw error
        throwIfAborted(request.abortSignal)
        if (error instanceof MediaError) throw error
        if (streamLimitError) throw streamLimitError
        if (sourceReadError !== undefined) {
          throw new MediaError(
            "upstream",
            "Failed while reading source image stream.",
            { retryable: true, cause: sourceReadError }
          )
        }
        if (sharpPipelineFailed || isSharpInputError(error)) {
          throw new MediaError(
            "invalid_input",
            "Failed to process source image.",
            { retryable: false, cause: error }
          )
        }
        throw error
      }
    },
  }
}
