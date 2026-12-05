import type { AssetRef, JsonValue } from "@/features/flows/nodes/registries"

export type MediaErrorCode =
  | "invalid_input"
  | "quota_exceeded"
  | "provider_unavailable"
  | "upstream"

export class MediaError extends Error {
  readonly code: MediaErrorCode
  readonly retryable: boolean

  constructor(
    code: MediaErrorCode,
    message: string,
    options?: { retryable?: boolean; cause?: unknown }
  ) {
    super(
      message,
      options?.cause !== undefined ? { cause: options.cause } : undefined
    )
    this.name = "MediaError"
    this.code = code
    this.retryable =
      options?.retryable ??
      (code === "provider_unavailable" || code === "upstream")
  }
}

export type MediaOperation =
  | {
      kind: "image.crop"
      x: number
      y: number
      width: number
      height: number
      format?: "png" | "jpeg" | "webp"
    }
  | {
      kind: "image.resize"
      width?: number
      height?: number
      fit?: "cover" | "contain" | "fill" | "inside" | "outside"
    }
  | {
      kind: "image.enhance"
      preset?: string
      brightness?: number
      contrast?: number
      saturation?: number
      sharpness?: number
    }
  | {
      kind: "image.upscale"
      scale?: number
    }
  | {
      kind: "image.bg_remove"
    }
  | {
      kind: "image.face_detect"
      minConfidence?: number
    }
  | {
      kind: "video.trim"
      startSec: number
      endSec?: number
    }
  | {
      kind: "video.thumbnail"
      offsetSec?: number
    }
  | {
      kind: "audio.transcribe"
      language?: string
    }

export type MediaOperationKind = MediaOperation["kind"]

export type MediaExecutionContext = {
  orgId: string
  userId?: string
  workflowId: string
  runId: string
  nodeRunId?: string
}

export type MediaRequest = {
  asset: AssetRef
  operation: MediaOperation
  context: MediaExecutionContext
  abortSignal?: AbortSignal
}

export type MediaResult = {
  asset?: AssetRef
  data?: JsonValue
  costUsdMicros: number
  provider: string
}

export interface MediaAdapter {
  readonly name: string
  supports(kind: MediaOperationKind): boolean
  process(request: MediaRequest): Promise<MediaResult>
}
