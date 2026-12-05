import {
  getMediaProcessor,
  MediaError,
  type MediaOperation,
  type MediaProcessor,
} from "@/lib/media"

import { IMAGE_BG_REMOVE_NODE_TYPE } from "../../nodes/definitions/image-bg-remove"
import { IMAGE_CROP_NODE_TYPE } from "../../nodes/definitions/image-crop"
import { IMAGE_ENHANCE_NODE_TYPE } from "../../nodes/definitions/image-enhance"
import { IMAGE_FACE_DETECT_NODE_TYPE } from "../../nodes/definitions/image-face-detect"
import { IMAGE_UPSCALE_NODE_TYPE } from "../../nodes/definitions/image-upscale"
import {
  isAssetRef,
  type PortId,
  type PortValue,
} from "../../nodes/registries"
import {
  PermanentExecutorError,
  registerExecutor,
  type NodeExecutor,
} from "./registry"

export const MEDIA_IMAGE_OUTPUT_PORT_ID = "output"
export const MEDIA_FACES_OUTPUT_PORT_ID = "faces"

export type MediaExecutorDeps = {
  processor?: MediaProcessor
}

function asText(value: PortValue | undefined): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function asNumber(value: PortValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

export function createMediaExecutor<T extends MediaOperation>(
  type: string,
  toOperation: (values: Readonly<Record<PortId, PortValue>>) => T,
  deps?: MediaExecutorDeps
): NodeExecutor {
  return {
    type,
    async execute(input) {
      const image = input.values.image
      if (!isAssetRef(image)) {
        throw new PermanentExecutorError(
          type,
          "Input image must be a valid asset reference."
        )
      }

      const operation = toOperation(input.values)
      const processor = deps?.processor ?? getMediaProcessor()

      let result
      try {
        result = await processor.process({
          asset: image,
          operation,
          context: {
            orgId: input.context.orgId,
            userId: input.context.userId,
            workflowId: input.context.workflowId,
            runId: input.context.runId,
          },
        })
      } catch (error) {
        if (error instanceof MediaError && !error.retryable) {
          throw new PermanentExecutorError(type, error.message)
        }
        throw error
      }

      let outputs: Record<PortId, PortValue>
      if (operation.kind === "image.face_detect") {
        outputs = { [MEDIA_FACES_OUTPUT_PORT_ID]: result.data ?? null }
      } else {
        if (!result.asset) {
          throw new PermanentExecutorError(
            type,
            "Media processor returned no output asset."
          )
        }
        outputs = { [MEDIA_IMAGE_OUTPUT_PORT_ID]: result.asset }
      }

      return {
        outputs,
        costUsd: result.costUsdMicros / 1_000_000,
        costUsdMicros: result.costUsdMicros,
        logs: [`Processed ${type} via ${result.provider}`],
      }
    },
  }
}

const CROP_FORMATS = new Set(["png", "jpeg", "webp"])

export function toCropOperation(
  values: Readonly<Record<PortId, PortValue>>
): Extract<MediaOperation, { kind: "image.crop" }> {
  const x = asNumber(values.x) ?? 0
  const y = asNumber(values.y) ?? 0
  const width = asNumber(values.width)
  const height = asNumber(values.height)

  if (
    width === undefined ||
    height === undefined ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    x < 0 ||
    y < 0 ||
    width < 1 ||
    height < 1
  ) {
    throw new PermanentExecutorError(
      IMAGE_CROP_NODE_TYPE,
      "Crop requires positive integer width and height and non-negative integer x and y."
    )
  }

  const rawFormat = values.format
  let format: "png" | "jpeg" | "webp" | undefined
  if (rawFormat !== undefined && rawFormat !== null && rawFormat !== "") {
    if (typeof rawFormat !== "string" || !CROP_FORMATS.has(rawFormat)) {
      throw new PermanentExecutorError(
        IMAGE_CROP_NODE_TYPE,
        'Crop format must be "png", "jpeg", or "webp".'
      )
    }
    format = rawFormat as "png" | "jpeg" | "webp"
  }

  return {
    kind: "image.crop",
    x,
    y,
    width,
    height,
    ...(format ? { format } : {}),
  }
}

export function toEnhanceOperation(
  values: Readonly<Record<PortId, PortValue>>
): Extract<MediaOperation, { kind: "image.enhance" }> {
  return {
    kind: "image.enhance",
    preset: asText(values.preset),
    brightness: asNumber(values.brightness),
    contrast: asNumber(values.contrast),
    saturation: asNumber(values.saturation),
  }
}

export function toUpscaleOperation(
  values: Readonly<Record<PortId, PortValue>>
): Extract<MediaOperation, { kind: "image.upscale" }> {
  const rawScale = values.scale
  const scale =
    typeof rawScale === "number"
      ? rawScale
      : typeof rawScale === "string" && rawScale.length > 0
        ? Number(rawScale)
        : undefined

  if (scale !== undefined && scale !== 2 && scale !== 4) {
    throw new PermanentExecutorError(
      IMAGE_UPSCALE_NODE_TYPE,
      "Upscale factor must be 2 or 4."
    )
  }

  return { kind: "image.upscale", scale }
}

export function toBgRemoveOperation(): Extract<
  MediaOperation,
  { kind: "image.bg_remove" }
> {
  return { kind: "image.bg_remove" }
}

export function toFaceDetectOperation(
  values: Readonly<Record<PortId, PortValue>>
): Extract<MediaOperation, { kind: "image.face_detect" }> {
  return {
    kind: "image.face_detect",
    minConfidence: asNumber(values.min_confidence),
  }
}

export const imageCropExecutor = createMediaExecutor(
  IMAGE_CROP_NODE_TYPE,
  toCropOperation
)

export const imageEnhanceExecutor = createMediaExecutor(
  IMAGE_ENHANCE_NODE_TYPE,
  toEnhanceOperation
)

export const imageUpscaleExecutor = createMediaExecutor(
  IMAGE_UPSCALE_NODE_TYPE,
  toUpscaleOperation
)

export const imageBgRemoveExecutor = createMediaExecutor(
  IMAGE_BG_REMOVE_NODE_TYPE,
  toBgRemoveOperation
)

export const imageFaceDetectExecutor = createMediaExecutor(
  IMAGE_FACE_DETECT_NODE_TYPE,
  toFaceDetectOperation
)

registerExecutor(imageCropExecutor)
registerExecutor(imageEnhanceExecutor)
registerExecutor(imageUpscaleExecutor)
registerExecutor(imageBgRemoveExecutor)
registerExecutor(imageFaceDetectExecutor)
