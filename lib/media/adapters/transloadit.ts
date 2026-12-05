import { createHmac, timingSafeEqual } from "node:crypto"

import {
  ApiError,
  Transloadit,
  type CreateAssemblyOptions,
  type CreateAssemblyParams,
} from "@transloadit/node"

import { config } from "@/configs/config"
import type { AssetRef, JsonValue } from "@/features/flows/nodes/registries"
import { buildDerivedKey } from "@/lib/storage/keys"
import type { ObjectStoragePort } from "@/lib/storage/port"
import { generateUuidV7 } from "@/lib/storage/uuid"
import {
  extensionForMimeType,
  normalizeMimeType,
  WORKFLOW_RUN_READ_TTL_SEC,
} from "@/lib/storage/validation"

import { ingestExternalMedia, type IngestDeps } from "../ingest"
import {
  MediaError,
  type MediaAdapter,
  type MediaOperation,
  type MediaOperationKind,
  type MediaRequest,
  type MediaResult,
} from "../types"

type TransloaditStep = NonNullable<CreateAssemblyParams["steps"]>[string]

export type TransloaditResultFile = {
  id?: string
  name?: string | null
  basename?: string | null
  ext?: string | null
  mime?: string | null
  size?: number | null
  url?: string | null
  ssl_url?: string | null
  signed_ssl_url?: string | null
  cost?: number | null
  width?: number | null
  height?: number | null
  duration?: number | null
  meta?: {
    width?: number | null
    height?: number | null
    duration?: number | null
    billed_charge_usd?: number | null
    faces?: Array<Record<string, unknown>> | null
    [key: string]: unknown
  } | null
}

export type TransloaditAssemblyLike = {
  assembly_id?: string
  ok?: string | null
  error?: string | null
  message?: string | null
  reason?: unknown
  bytes_usage?: number | null
  results?: Record<string, TransloaditResultFile[] | undefined>
  uploads?: Array<{
    meta?: {
      faces?: Array<Record<string, unknown>> | null
      [key: string]: unknown
    } | null
    [key: string]: unknown
  }>
}

export type TransloaditClientLike = {
  createAssembly(
    options: CreateAssemblyOptions
  ): Promise<TransloaditAssemblyLike>
}

export type TransloaditWaitpointPort = {
  createToken(): PromiseLike<{ id: string }>
  waitForToken<T = TransloaditAssemblyLike>(token: {
    id: string
  }): PromiseLike<{ ok: boolean; output?: T; error?: unknown }>
}

export type TransloaditAdapterDeps = {
  client?: TransloaditClientLike
  storage: ObjectStoragePort
  ingest?: typeof ingestExternalMedia
  insertDerivedAsset?: IngestDeps["insertDerivedAsset"]
  exportCredentials?: string
  authKey?: string
  authSecret?: string
  generateId?: () => string
  notifyBaseUrl?: string
  waitpoint?: TransloaditWaitpointPort
}

export type TransloaditWebhookDeps = {
  webhookSecret?: string
  completeToken?: (
    tokenId: string,
    payload: TransloaditAssemblyLike
  ) => Promise<unknown>
}

const SUPPORTED_OPERATIONS = new Set<MediaOperationKind>([
  "image.crop",
  "image.resize",
  "image.enhance",
  "image.upscale",
  "image.bg_remove",
  "image.face_detect",
  "video.thumbnail",
])

const RESIZE_STRATEGY_BY_FIT = {
  cover: "fillcrop",
  contain: "fit",
  fill: "stretch",
  inside: "fit",
  outside: "min_fit",
} as const

const QUOTA_ERROR_CODES = new Set([
  "PLAN_LIMIT_EXCEEDED",
  "BILL_LIMIT_EXCEEDED",
  "OVER_QUOTA",
  "ASSEMBLY_PLAN_FILE_SIZE_LIMIT_EXCEEDED",
])

const RATE_LIMIT_CODES = new Set([
  "RATE_LIMIT_REACHED",
  "RATE_LIMIT_EXCEEDED",
  "ASSEMBLY_STATUS_FETCHING_RATE_LIMIT_REACHED",
  "ASSEMBLY_SATURATED",
])

const UNAVAILABLE_CODES = new Set([
  "CANNOT_ACCEPT_NEW_ASSEMBLIES",
  "TRANSIENT_STORAGE_SERVICE_ERROR",
  "DAM_STORAGE_UNAVAILABLE",
])

const RETRYABLE_UPSTREAM_CODES = new Set([
  "SERVER_500",
  "GET_ACCOUNT_DB_ERROR",
  "INTERNAL_COMMAND_TIMEOUT",
  "TMP_FILE_DOWNLOAD_ERROR",
  "ASSEMBLY_CRASHED",
  "ASSEMBLY_JOB_ENQUEUE_ERROR",
])

const INVALID_INPUT_CODES = new Set([
  "INVALID_FILE_META_DATA",
  "FILE_META_DATA_ERROR",
  "INVALID_INPUT_ERROR",
  "IMPORT_FILE_ERROR",
  "ASSEMBLY_CANCELED",
  "HTTP_IMPORT_FAILURE",
  "HTTP_IMPORT_NOT_FOUND",
  "HTTP_IMPORT_ACCESS_DENIED",
  "HTTP_IMPORT_VALIDATION",
  "SERVER_403",
  "SERVER_404",
  "POSSIBLY_MALICIOUS_FILE_FOUND",
  "FILE_FILTER_DECLINED_FILE",
  "MAX_SIZE_EXCEEDED",
  "MAX_NUMBER_OF_FILES_EXCEEDED",
])

const RETRYABLE_NETWORK_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EPIPE",
])

const RETRYABLE_ERROR_NAMES = new Set([
  "TimeoutError",
  "RequestError",
  "ReadError",
  "PollingTimeoutError",
  "InconsistentResponseError",
])

const VALID_ENHANCE_PRESETS = new Set([
  "none",
  "warm",
  "cool",
  "vintage",
  "vivid",
  "matte",
  "cinematic",
  "golden_hour",
  "bw_dramatic",
  "bw_classic",
  "noir",
  "fade",
  "pastel",
  "teal_orange",
])

const SIGNATURE_HEX_LENGTH_BY_ALG = {
  sha1: 40,
  sha256: 64,
  sha384: 96,
} as const

type SignatureAlgorithm = keyof typeof SIGNATURE_HEX_LENGTH_BY_ALG

const ALGORITHM_BY_HEX_LENGTH: Record<number, SignatureAlgorithm> = {
  40: "sha1",
  64: "sha256",
  96: "sha384",
}

type BuiltSteps = {
  steps: Record<string, TransloaditStep>
  outputStepName: string
  returnsJsonOnly: boolean
  defaultMimeType?: string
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

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  )
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function extractStatusCode(error: unknown): number | undefined {
  const record = asRecord(error)
  if (!record) return undefined
  const direct = record.statusCode ?? record.status
  if (typeof direct === "number") return direct
  const response = asRecord(record.response)
  const fromResponse = response?.statusCode ?? response?.status
  if (typeof fromResponse === "number") return fromResponse
  const cause = asRecord(record.cause)
  if (!cause) return undefined
  return extractStatusCode(cause)
}

function classifyTransloaditFailure(
  params: { code?: string; statusCode?: number; message: string; name?: string },
  cause?: unknown
): MediaError {
  const { code, statusCode, message, name } = params

  if (statusCode === 402 || (code && QUOTA_ERROR_CODES.has(code))) {
    return new MediaError("quota_exceeded", message, { retryable: false, cause })
  }

  if (statusCode === 429 || (code && RATE_LIMIT_CODES.has(code))) {
    return new MediaError("upstream", message, { retryable: true, cause })
  }

  if (statusCode === 413) {
    return code && RATE_LIMIT_CODES.has(code)
      ? new MediaError("upstream", message, { retryable: true, cause })
      : new MediaError("invalid_input", message, { retryable: false, cause })
  }

  if (
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    (code && UNAVAILABLE_CODES.has(code))
  ) {
    return new MediaError("provider_unavailable", message, {
      retryable: true,
      cause,
    })
  }

  if (
    (statusCode !== undefined && statusCode >= 500) ||
    (code && RETRYABLE_UPSTREAM_CODES.has(code)) ||
    (code && RETRYABLE_NETWORK_CODES.has(code)) ||
    (name && RETRYABLE_ERROR_NAMES.has(name))
  ) {
    return new MediaError("upstream", message, { retryable: true, cause })
  }

  if (
    (statusCode !== undefined && statusCode >= 400 && statusCode < 500) ||
    (code &&
      (INVALID_INPUT_CODES.has(code) ||
        code.endsWith("_VALIDATION") ||
        code.startsWith("INVALID_") ||
        code.startsWith("ASSEMBLY_STEP_")))
  ) {
    return new MediaError("invalid_input", message, { retryable: false, cause })
  }

  if (cause instanceof ApiError && !statusCode) {
    return new MediaError("invalid_input", message, { retryable: false, cause })
  }

  return new MediaError("upstream", message, { retryable: true, cause })
}

function toMediaError(error: unknown, signal?: AbortSignal): never {
  if (isAbortError(error)) {
    throw error
  }
  if (signal?.aborted) {
    throwIfAborted(signal)
  }
  if (error instanceof MediaError) {
    throw error
  }

  const record = asRecord(error)
  const code = typeof record?.code === "string" ? record.code : undefined
  const name = typeof record?.name === "string" ? record.name : undefined
  const message =
    error instanceof Error
      ? error.message
      : typeof record?.message === "string"
        ? record.message
        : "Transloadit assembly failed."

  throw classifyTransloaditFailure(
    { code, statusCode: extractStatusCode(error), message, name },
    error
  )
}

function assertAssemblySucceeded(
  assembly: TransloaditAssemblyLike,
  signal?: AbortSignal
): void {
  if (assembly.error) {
    throw classifyTransloaditFailure({
      code: assembly.error,
      message: assembly.message ?? `Transloadit error: ${assembly.error}`,
    })
  }
  if (assembly.ok === "REQUEST_ABORTED") {
    throwIfAborted(signal)
    throw new MediaError(
      "upstream",
      assembly.message ?? "Transloadit request was aborted.",
      { retryable: true }
    )
  }
  if (assembly.ok === "ASSEMBLY_CANCELED") {
    throw new MediaError(
      "invalid_input",
      assembly.message ?? "Transloadit assembly was canceled.",
      { retryable: false }
    )
  }
}

function buildProcessingSteps(
  operation: MediaOperation,
  sourceUrl: string
): BuiltSteps {
  const imported: TransloaditStep = {
    robot: "/http/import",
    url: sourceUrl,
    fail_fast: true,
  }

  switch (operation.kind) {
    case "image.crop": {
      if (
        !Number.isFinite(operation.x) ||
        !Number.isFinite(operation.y) ||
        !Number.isFinite(operation.width) ||
        !Number.isFinite(operation.height) ||
        operation.x < 0 ||
        operation.y < 0 ||
        operation.width <= 0 ||
        operation.height <= 0
      ) {
        throw new MediaError(
          "invalid_input",
          "Crop rectangle requires non-negative origin and positive dimensions.",
          { retryable: false }
        )
      }
      const cropStep: Record<string, unknown> = {
        robot: "/image/resize",
        use: "imported",
        crop: {
          x1: operation.x,
          y1: operation.y,
          x2: operation.x + operation.width,
          y2: operation.y + operation.height,
        },
      }
      let defaultMimeType: string | undefined
      if (operation.format !== undefined) {
        if (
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
        cropStep.format =
          operation.format === "jpeg" ? "jpg" : operation.format
        defaultMimeType = `image/${operation.format}`
      }
      return {
        steps: {
          imported,
          cropped: cropStep as TransloaditStep,
        },
        outputStepName: "cropped",
        returnsJsonOnly: false,
        ...(defaultMimeType ? { defaultMimeType } : {}),
      }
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
        (operation.width !== undefined &&
          (!Number.isFinite(operation.width) || operation.width <= 0)) ||
        (operation.height !== undefined &&
          (!Number.isFinite(operation.height) || operation.height <= 0))
      ) {
        throw new MediaError(
          "invalid_input",
          "Resize dimensions must be positive.",
          { retryable: false }
        )
      }
      const resizeStep: Record<string, unknown> = {
        robot: "/image/resize",
        use: "imported",
      }
      if (operation.width !== undefined) resizeStep.width = operation.width
      if (operation.height !== undefined) resizeStep.height = operation.height
      if (operation.fit !== undefined) {
        resizeStep.resize_strategy = RESIZE_STRATEGY_BY_FIT[operation.fit]
      }
      return {
        steps: {
          imported,
          resized: resizeStep as TransloaditStep,
        },
        outputStepName: "resized",
        returnsJsonOnly: false,
      }
    }

    case "image.enhance": {
      if (
        operation.preset !== undefined &&
        !VALID_ENHANCE_PRESETS.has(operation.preset)
      ) {
        throw new MediaError(
          "invalid_input",
          `Unsupported enhance preset "${operation.preset}".`,
          { retryable: false }
        )
      }
      const enhanceStep: Record<string, unknown> = {
        robot: "/image/enhance",
        use: "imported",
        enhance: "auto",
      }
      if (operation.preset !== undefined) enhanceStep.preset = operation.preset
      if (operation.sharpness !== undefined) {
        enhanceStep.sharpen = operation.sharpness
      }

      const steps: Record<string, TransloaditStep> = {
        imported,
        enhanced: enhanceStep as TransloaditStep,
      }
      let outputStepName = "enhanced"

      const hasToneAdjustment =
        (operation.brightness !== undefined && operation.brightness !== 1) ||
        (operation.contrast !== undefined && operation.contrast !== 1) ||
        (operation.saturation !== undefined && operation.saturation !== 1)

      // /image/enhance does not accept tone multipliers; chain /image/resize when supplied.
      if (hasToneAdjustment) {
        const adjustStep: Record<string, unknown> = {
          robot: "/image/resize",
          use: "enhanced",
        }
        if (operation.brightness !== undefined && operation.brightness !== 1) {
          adjustStep.brightness = operation.brightness
        }
        if (operation.contrast !== undefined && operation.contrast !== 1) {
          adjustStep.contrast = operation.contrast
        }
        if (operation.saturation !== undefined && operation.saturation !== 1) {
          adjustStep.saturation = operation.saturation
        }
        steps.adjusted = adjustStep as TransloaditStep
        outputStepName = "adjusted"
      }

      return {
        steps,
        outputStepName,
        returnsJsonOnly: false,
      }
    }

    case "image.upscale": {
      const upscaleStep: Record<string, unknown> = {
        robot: "/image/upscale",
        use: "imported",
      }
      if (operation.scale !== undefined) {
        if (operation.scale !== 2 && operation.scale !== 4) {
          throw new MediaError(
            "invalid_input",
            "Upscale factor must be 2 or 4.",
            { retryable: false }
          )
        }
        upscaleStep.scale = operation.scale
      }
      return {
        steps: {
          imported,
          upscaled: upscaleStep as TransloaditStep,
        },
        outputStepName: "upscaled",
        returnsJsonOnly: false,
      }
    }

    case "image.bg_remove": {
      return {
        steps: {
          imported,
          bg_removed: {
            robot: "/image/bgremove",
            use: "imported",
          },
        },
        outputStepName: "bg_removed",
        returnsJsonOnly: false,
        defaultMimeType: "image/png",
      }
    }

    case "image.face_detect": {
      const faceStep: Record<string, unknown> = {
        robot: "/image/facedetect",
        use: "imported",
        crop: false,
      }
      if (operation.minConfidence !== undefined) {
        faceStep.min_confidence = operation.minConfidence
      }
      return {
        steps: {
          imported,
          faces_detected: faceStep as TransloaditStep,
        },
        outputStepName: "faces_detected",
        returnsJsonOnly: true,
      }
    }

    case "video.thumbnail": {
      const thumbStep: Record<string, unknown> = {
        robot: "/video/thumbs",
        use: "imported",
        format: "png",
      }
      if (operation.offsetSec !== undefined) {
        thumbStep.offsets = [operation.offsetSec]
        thumbStep.smart = false
      } else {
        thumbStep.count = 1
        thumbStep.smart = true
      }
      return {
        steps: {
          imported,
          thumbnailed: thumbStep as TransloaditStep,
        },
        outputStepName: "thumbnailed",
        returnsJsonOnly: false,
        defaultMimeType: "image/png",
      }
    }

    default:
      throw new MediaError(
        "provider_unavailable",
        `Transloadit adapter does not support operation "${operation.kind}".`,
        { retryable: false }
      )
  }
}

function computeCostUsdMicros(file: TransloaditResultFile | undefined): number {
  const chargeUsd = file?.meta?.billed_charge_usd
  if (typeof chargeUsd !== "number" || !Number.isFinite(chargeUsd) || chargeUsd < 0) {
    return 0
  }
  return Math.round(chargeUsd * 1_000_000)
}

function extractDurationMs(
  file: TransloaditResultFile | undefined
): number | undefined {
  const seconds = file?.meta?.duration ?? file?.duration
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return undefined
  }
  return Math.round(seconds * 1000)
}

function buildJsonResult(
  assembly: TransloaditAssemblyLike,
  outputStepName: string
): MediaResult {
  const file = assembly.results?.[outputStepName]?.[0]
  const faces =
    file?.meta?.faces ?? assembly.uploads?.[0]?.meta?.faces ?? []
  return {
    provider: "transloadit",
    costUsdMicros: computeCostUsdMicros(file),
    data: { faces } as JsonValue,
  }
}

function resolveExtension(
  request: MediaRequest,
  defaultMimeType?: string
): string {
  const mime =
    defaultMimeType ??
    normalizeMimeType(request.asset.mimeType) ??
    "application/octet-stream"
  return extensionForMimeType(mime)
}

async function recordStoredAsset(params: {
  request: MediaRequest
  assembly: TransloaditAssemblyLike
  outputStepName: string
  assetId: string
  derivedKey: string
  extension: string
  defaultMimeType?: string
  deps: TransloaditAdapterDeps
}): Promise<MediaResult> {
  const {
    request,
    assembly,
    outputStepName,
    assetId,
    derivedKey,
    extension,
    defaultMimeType,
    deps,
  } = params
  const file =
    assembly.results?.[outputStepName]?.[0] ?? assembly.results?.stored?.[0]
  if (!file) {
    throw new MediaError(
      "upstream",
      "Transloadit assembly returned no output metadata.",
      { retryable: false }
    )
  }

  const mimeType =
    normalizeMimeType(file.mime ?? "") ??
    defaultMimeType ??
    normalizeMimeType(request.asset.mimeType) ??
    "application/octet-stream"
  const bytes =
    typeof file.size === "number" && Number.isFinite(file.size) ? file.size : 0
  const width = file.meta?.width ?? file.width ?? undefined
  const height = file.meta?.height ?? file.height ?? undefined
  const durationMs = extractDurationMs(file)
  const filename = file.name ?? `${assetId}.${extension}`

  const insertDerivedAsset =
    deps.insertDerivedAsset ??
    (await import("@/lib/storage/asset-repository")).insertDerivedAsset

  let row: Awaited<ReturnType<typeof insertDerivedAsset>>
  try {
    row = await insertDerivedAsset({
      id: assetId,
      orgId: request.context.orgId,
      userId: request.context.userId,
      workflowId: request.context.workflowId,
      bucketKey: derivedKey,
      filename,
      mimeType,
      bytes,
      width,
      height,
      durationMs,
      provider: "transloadit",
    })
  } catch (error) {
    try {
      await deps.storage.deleteObjects([derivedKey])
    } catch {
      // Best-effort cleanup so the primary DB error surfaces unchanged.
    }
    throw error
  }

  const signedUrl = await deps.storage.createPresignedReadUrl({
    key: derivedKey,
    expiresInSec: WORKFLOW_RUN_READ_TTL_SEC,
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
    thumbnailUrl: row.mimeType.startsWith("image/") ? signedUrl : undefined,
  }

  return {
    asset,
    costUsdMicros: computeCostUsdMicros(file),
    provider: "transloadit",
  }
}

async function copyBackResult(params: {
  request: MediaRequest
  assembly: TransloaditAssemblyLike
  outputStepName: string
  deps: TransloaditAdapterDeps
}): Promise<MediaResult> {
  const { request, assembly, outputStepName, deps } = params
  const file = assembly.results?.[outputStepName]?.[0]
  const externalUrl = file?.signed_ssl_url ?? file?.ssl_url ?? file?.url
  if (!externalUrl) {
    throw new MediaError(
      "upstream",
      "Transloadit assembly returned no result URL.",
      { retryable: false }
    )
  }

  const ingestFn = deps.ingest ?? ingestExternalMedia
  const asset = await ingestFn(
    {
      url: externalUrl,
      orgId: request.context.orgId,
      userId: request.context.userId,
      workflowId: request.context.workflowId,
      runId: request.context.runId,
      nodeRunId: request.context.nodeRunId,
      filename: file?.name ?? undefined,
      mimeType: file?.mime ?? undefined,
      bytes: typeof file?.size === "number" ? file.size : undefined,
      width: file?.meta?.width ?? file?.width ?? undefined,
      height: file?.meta?.height ?? file?.height ?? undefined,
      durationMs: extractDurationMs(file),
      provider: "transloadit",
      abortSignal: request.abortSignal,
    },
    {
      storage: deps.storage,
      insertDerivedAsset: deps.insertDerivedAsset,
      generateId: deps.generateId,
    }
  )

  return {
    asset,
    costUsdMicros: computeCostUsdMicros(file),
    provider: "transloadit",
  }
}

async function executeAssembly(params: {
  client: TransloaditClientLike
  steps: Record<string, TransloaditStep>
  notifyBaseUrl?: string
  waitpoint?: TransloaditWaitpointPort
  signal?: AbortSignal
}): Promise<TransloaditAssemblyLike> {
  const { client, steps, signal } = params
  const baseUrl = params.notifyBaseUrl?.trim().replace(/\/+$/, "")
  const waitpoint = baseUrl ? params.waitpoint : undefined

  if (!waitpoint || !baseUrl) {
    try {
      return await client.createAssembly({
        params: { steps: steps as CreateAssemblyParams["steps"] },
        waitForCompletion: true,
        expectedUploads: 0,
        signal,
      })
    } catch (error) {
      toMediaError(error, signal)
    }
  }

  let token: { id: string }
  try {
    token = await waitpoint.createToken()
  } catch (error) {
    toMediaError(error, signal)
  }

  const notifyUrl = `${baseUrl}/api/webhooks/transloadit?tokenId=${encodeURIComponent(token.id)}`
  let initialAssembly: TransloaditAssemblyLike
  try {
    initialAssembly = await client.createAssembly({
      params: {
        steps: steps as CreateAssemblyParams["steps"],
        notify_url: notifyUrl,
      },
      waitForCompletion: false,
      expectedUploads: 0,
      signal,
    })
  } catch (error) {
    toMediaError(error, signal)
  }

  assertAssemblySucceeded(initialAssembly, signal)

  let tokenResult: {
    ok: boolean
    output?: TransloaditAssemblyLike
    error?: unknown
  }
  try {
    tokenResult = await waitpoint.waitForToken<TransloaditAssemblyLike>(token)
  } catch (error) {
    toMediaError(error, signal)
  }

  throwIfAborted(signal)

  if (!tokenResult.ok || !tokenResult.output) {
    const errorMessage =
      tokenResult.error instanceof Error
        ? tokenResult.error.message
        : typeof asRecord(tokenResult.error)?.message === "string"
          ? (asRecord(tokenResult.error)!.message as string)
          : "Transloadit waitpoint timed out or failed."
    throw new MediaError("upstream", errorMessage, {
      retryable: true,
      cause: tokenResult.error,
    })
  }

  return tokenResult.output
}

export function createTransloaditAdapter(
  deps: TransloaditAdapterDeps
): MediaAdapter {
  let cachedClient: TransloaditClientLike | undefined = deps.client

  function getClient(): TransloaditClientLike {
    if (cachedClient) return cachedClient
    const authKey = deps.authKey ?? config.transloadit.key
    const authSecret = deps.authSecret ?? config.transloadit.secret
    if (!authKey || !authSecret) {
      throw new MediaError(
        "provider_unavailable",
        "Transloadit credentials are not configured.",
        { retryable: false }
      )
    }
    cachedClient = new Transloadit({ authKey, authSecret })
    return cachedClient
  }

  return {
    name: "transloadit",
    supports(kind) {
      return SUPPORTED_OPERATIONS.has(kind)
    },
    async process(request) {
      throwIfAborted(request.abortSignal)

      const exportCredentials =
        (deps.exportCredentials ?? config.transloadit.exportCredentials).trim() ||
        undefined
      const built = buildProcessingSteps(request.operation, request.asset.url)
      const steps: Record<string, TransloaditStep> = { ...built.steps }

      let directStoreTarget:
        | { assetId: string; derivedKey: string; extension: string }
        | undefined

      if (exportCredentials && !built.returnsJsonOnly) {
        const assetId = (deps.generateId ?? generateUuidV7)()
        const extension = resolveExtension(request, built.defaultMimeType)
        const derivedKey = buildDerivedKey({
          orgId: request.context.orgId,
          workflowId: request.context.workflowId,
          runId: request.context.runId,
          nodeRunId: request.context.nodeRunId ?? "node",
          assetId,
          extension,
        })
        steps.stored = {
          robot: "/cloudflare/store",
          use: built.outputStepName,
          credentials: exportCredentials,
          path: derivedKey,
        }
        directStoreTarget = { assetId, derivedKey, extension }
      }

      const assembly = await executeAssembly({
        client: getClient(),
        steps,
        notifyBaseUrl: deps.notifyBaseUrl,
        waitpoint: deps.waitpoint,
        signal: request.abortSignal,
      })

      assertAssemblySucceeded(assembly, request.abortSignal)

      if (built.returnsJsonOnly) {
        return buildJsonResult(assembly, built.outputStepName)
      }

      if (directStoreTarget) {
        return recordStoredAsset({
          request,
          assembly,
          outputStepName: built.outputStepName,
          assetId: directStoreTarget.assetId,
          derivedKey: directStoreTarget.derivedKey,
          extension: directStoreTarget.extension,
          defaultMimeType: built.defaultMimeType,
          deps,
        })
      }

      return copyBackResult({
        request,
        assembly,
        outputStepName: built.outputStepName,
        deps,
      })
    },
  }
}

export function verifyTransloaditSignature(
  body: string,
  signatureHeader: string,
  secret: string
): boolean {
  if (!secret || !signatureHeader) return false
  const trimmed = signatureHeader.trim()
  if (!trimmed) return false
  const match = /^(?:(sha1|sha256|sha384)[:=])?([0-9a-f]+)$/i.exec(trimmed)
  if (!match) return false

  const explicitAlg = match[1]?.toLowerCase() as SignatureAlgorithm | undefined
  const providedHex = match[2]!.toLowerCase()
  const algorithm = explicitAlg ?? ALGORITHM_BY_HEX_LENGTH[providedHex.length]
  if (
    !algorithm ||
    providedHex.length !== SIGNATURE_HEX_LENGTH_BY_ALG[algorithm]
  ) {
    return false
  }

  const expected = createHmac(algorithm, secret).update(body, "utf8").digest()
  const provided = Buffer.from(providedHex, "hex")
  if (provided.length !== expected.length) return false

  return timingSafeEqual(expected, provided)
}

const WAITPOINT_TOKEN_ID_REGEX = /^[a-zA-Z0-9_-]{8,128}$/

async function extractTransloaditWebhookFields(
  request: Request
): Promise<{ transloaditPayload: string; signature: string } | null> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? ""
  const headerSignature =
    request.headers.get("transloadit-signature")?.trim() ||
    request.headers.get("x-transloadit-signature")?.trim() ||
    ""

  try {
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData()
      const rawPayload = formData.get("transloadit")
      const rawSig = formData.get("signature")
      return {
        transloaditPayload: typeof rawPayload === "string" ? rawPayload : "",
        signature:
          (typeof rawSig === "string" ? rawSig.trim() : "") || headerSignature,
      }
    }

    const bodyText = await request.text()
    const params = new URLSearchParams(bodyText)
    return {
      transloaditPayload: params.get("transloadit") ?? "",
      signature: (params.get("signature")?.trim() ?? "") || headerSignature,
    }
  } catch {
    return null
  }
}

function isAlreadyCompletedWaitpointError(error: unknown): boolean {
  const status = extractStatusCode(error)
  if (status === 409) return true
  const message =
    error instanceof Error
      ? error.message
      : typeof asRecord(error)?.message === "string"
        ? (asRecord(error)!.message as string)
        : ""
  return /already[\s_-]*(completed|resolved)/i.test(message)
}

export async function handleTransloaditWebhook(
  request: Request,
  deps: TransloaditWebhookDeps = {}
): Promise<Response> {
  const url = new URL(request.url)
  const tokenId =
    url.searchParams.get("tokenId") ?? url.searchParams.get("token") ?? ""
  if (!WAITPOINT_TOKEN_ID_REGEX.test(tokenId)) {
    return Response.json(
      { error: "Invalid or missing waitpoint tokenId." },
      { status: 400 }
    )
  }

  const secret =
    deps.webhookSecret ??
    (config.transloadit.webhookSecret || config.transloadit.secret)
  if (!secret) {
    return Response.json(
      { error: "Transloadit webhook secret is not configured." },
      { status: 503 }
    )
  }

  const fields = await extractTransloaditWebhookFields(request)
  if (!fields) {
    return Response.json({ error: "Invalid webhook payload." }, { status: 400 })
  }

  if (
    !fields.signature ||
    !verifyTransloaditSignature(
      fields.transloaditPayload,
      fields.signature,
      secret
    )
  ) {
    return Response.json(
      { error: "Invalid webhook signature." },
      { status: 401 }
    )
  }

  if (!fields.transloaditPayload) {
    return Response.json(
      { error: "Missing transloadit payload." },
      { status: 400 }
    )
  }

  let parsedAssembly: TransloaditAssemblyLike
  try {
    const parsed: unknown = JSON.parse(fields.transloaditPayload)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return Response.json(
        { error: "Invalid transloadit JSON payload." },
        { status: 400 }
      )
    }
    parsedAssembly = parsed as TransloaditAssemblyLike
  } catch {
    return Response.json(
      { error: "Invalid transloadit JSON payload." },
      { status: 400 }
    )
  }

  const completeToken =
    deps.completeToken ?? (await import("@trigger.dev/sdk")).wait.completeToken

  try {
    await completeToken(tokenId, parsedAssembly)
    return Response.json({ ok: true, tokenId }, { status: 200 })
  } catch (error) {
    if (isAlreadyCompletedWaitpointError(error)) {
      return Response.json(
        { ok: true, tokenId, alreadyCompleted: true },
        { status: 200 }
      )
    }
    return Response.json(
      { error: "Failed to complete waitpoint token." },
      { status: 500 }
    )
  }
}
