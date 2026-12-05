import { config } from "@/configs/config"
import { getObjectStorage } from "@/lib/storage"

import { createSharpAdapter } from "./adapters/sharp"
import { createTransloaditAdapter } from "./adapters/transloadit"
import { processMedia } from "./router"
import type { MediaRequest, MediaResult } from "./types"

export type MediaProcessor = {
  process(request: MediaRequest): Promise<MediaResult>
}

let cachedProcessor: MediaProcessor | null = null

export function getMediaProcessor(): MediaProcessor {
  if (cachedProcessor) return cachedProcessor

  const storage = getObjectStorage()
  const adapters = [
    createSharpAdapter({ storage }),
    createTransloaditAdapter({ storage }),
  ]

  cachedProcessor = {
    process(request) {
      return processMedia(request, {
        adapters,
        routes: config.media.routeOverrides,
        defaultOrder: config.media.defaultOrder,
      })
    },
  }

  return cachedProcessor
}

export { createSharpAdapter, type SharpAdapterDeps } from "./adapters/sharp"
export {
  createTransloaditAdapter,
  verifyTransloaditSignature,
  type TransloaditAdapterDeps,
  type TransloaditAssemblyLike,
  type TransloaditClientLike,
  type TransloaditResultFile,
} from "./adapters/transloadit"
export {
  ingestExternalMedia,
  type IngestDeps,
  type IngestMediaInput,
  type InsertDerivedAssetFn,
} from "./ingest"
export { processMedia, type MediaRouterDeps } from "./router"
export {
  MediaError,
  type MediaAdapter,
  type MediaErrorCode,
  type MediaExecutionContext,
  type MediaOperation,
  type MediaOperationKind,
  type MediaRequest,
  type MediaResult,
} from "./types"
