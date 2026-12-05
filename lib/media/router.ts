import {
  MediaError,
  type MediaAdapter,
  type MediaOperationKind,
  type MediaRequest,
  type MediaResult,
} from "./types"

export type MediaRouterDeps = {
  adapters: readonly MediaAdapter[] | ReadonlyMap<string, MediaAdapter>
  routes?: Partial<Record<MediaOperationKind, readonly string[]>>
  defaultOrder: readonly string[]
}

function resolveAdapterMap(
  adapters: readonly MediaAdapter[] | ReadonlyMap<string, MediaAdapter>
): ReadonlyMap<string, MediaAdapter> {
  if (!Array.isArray(adapters) && "get" in adapters) {
    return adapters
  }
  const map = new Map<string, MediaAdapter>()
  for (const adapter of adapters) {
    map.set(adapter.name, adapter)
  }
  return map
}

function resolveCandidates(
  kind: MediaOperationKind,
  deps: MediaRouterDeps
): MediaAdapter[] {
  const order = deps.routes?.[kind] ?? deps.defaultOrder
  const adapterMap = resolveAdapterMap(deps.adapters)
  const seen = new Set<string>()
  const candidates: MediaAdapter[] = []

  for (const name of order) {
    if (seen.has(name)) continue
    seen.add(name)
    const adapter = adapterMap.get(name)
    if (!adapter || !adapter.supports(kind)) continue
    candidates.push(adapter)
  }

  return candidates
}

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

function shouldFallback(error: unknown): boolean {
  return (
    error instanceof MediaError &&
    (error.code === "quota_exceeded" || error.code === "provider_unavailable")
  )
}

export async function processMedia(
  request: MediaRequest,
  deps: MediaRouterDeps
): Promise<MediaResult> {
  throwIfAborted(request.abortSignal)

  const candidates = resolveCandidates(request.operation.kind, deps)

  for (let i = 0; i < candidates.length; i++) {
    throwIfAborted(request.abortSignal)
    const adapter = candidates[i]!
    try {
      return await adapter.process(request)
    } catch (error) {
      if (isAbortError(error)) {
        throw error
      }
      if (request.abortSignal?.aborted) {
        throwIfAborted(request.abortSignal)
      }
      const hasNext = i < candidates.length - 1
      if (!hasNext || !shouldFallback(error)) {
        throw error
      }
    }
  }

  throw new MediaError(
    "provider_unavailable",
    `No media adapter available for operation "${request.operation.kind}".`,
    { retryable: false }
  )
}
