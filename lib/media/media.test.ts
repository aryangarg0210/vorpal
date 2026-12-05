import { describe, expect, it, vi } from "vitest"

import { config } from "@/configs/config"
import type { AssetRow } from "@/lib/storage/asset-repository"
import type { ObjectStoragePort, PutStreamInput } from "@/lib/storage/port"
import { MAX_UPLOAD_BYTES } from "@/lib/storage/validation"

import { ingestExternalMedia } from "./ingest"
import { processMedia } from "./router"
import {
  MediaError,
  type MediaAdapter,
  type MediaOperationKind,
  type MediaRequest,
  type MediaResult,
} from "./types"

function createInMemoryStorage(options?: {
  failPutAfterChunk?: boolean
  failDelete?: boolean
}): {
  storage: ObjectStoragePort
  putCalls: Array<{ key: string; contentType: string; contentLength?: number; bytes: number; body: unknown }>
  deletedBatches: string[][]
} {
  const putCalls: Array<{
    key: string
    contentType: string
    contentLength?: number
    bytes: number
    body: unknown
  }> = []
  const deletedBatches: string[][] = []

  const storage: ObjectStoragePort = {
    async createPresignedUpload() {
      throw new Error("not implemented in test")
    },
    async createPresignedReadUrl(input) {
      return `https://r2.example.test/${input.key}?sig=read&ttl=${input.expiresInSec}`
    },
    async putStream(input: PutStreamInput) {
      let total = 0
      if (input.body instanceof ReadableStream) {
        const reader = input.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          total += value.byteLength
          if (options?.failPutAfterChunk) {
            await reader.cancel()
            throw new Error("stream interrupted")
          }
        }
      }
      putCalls.push({
        key: input.key,
        contentType: input.contentType,
        contentLength: input.contentLength,
        bytes: total,
        body: input.body,
      })
      return { etag: '"etag-1"' }
    },
    async headObject() {
      return null
    },
    async deleteObjects(keys) {
      deletedBatches.push([...keys])
      if (options?.failDelete) {
        throw new Error("delete failed")
      }
    },
  }

  return { storage, putCalls, deletedBatches }
}

function streamFromChunks(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk)
      }
      controller.close()
    },
  })
}

function makeFakeAssetRow(overrides: Partial<AssetRow> & Pick<AssetRow, "id" | "orgId" | "bucketKey" | "mimeType" | "bytes">): AssetRow {
  return {
    userId: null,
    workflowId: null,
    filename: null,
    sha256: null,
    width: null,
    height: null,
    durationMs: null,
    thumbnailAssetId: null,
    source: "derived",
    status: "ready",
    provider: "r2",
    expiresAt: null,
    createdAt: new Date("2026-12-05T00:00:00Z"),
    deletedAt: null,
    ...overrides,
  }
}

describe("ingestExternalMedia", () => {
  it("streams response.body directly to putStream without calling arrayBuffer and registers a ready derived asset", async () => {
    const { storage, putCalls, deletedBatches } = createInMemoryStorage()
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6])
    const stream = streamFromChunks([payload.slice(0, 2), payload.slice(2)])
    const response = new Response(stream, {
      status: 200,
      headers: {
        "content-type": "image/png; charset=utf-8",
        "content-length": String(payload.byteLength),
      },
    })
    const arrayBufferSpy = vi
      .spyOn(response, "arrayBuffer")
      .mockImplementation(() => {
        throw new Error("arrayBuffer must not be called")
      })

    const insertDerivedAsset = vi.fn(async (input) =>
      makeFakeAssetRow({
        id: input.id,
        orgId: input.orgId,
        workflowId: input.workflowId ?? null,
        bucketKey: input.bucketKey,
        filename: input.filename ?? null,
        mimeType: input.mimeType,
        bytes: input.bytes,
        width: input.width ?? null,
        height: input.height ?? null,
      })
    )

    const asset = await ingestExternalMedia(
      {
        url: "https://api.transloadit.com/results/out.png",
        orgId: "org_1",
        workflowId: "wf_1",
        runId: "run_1",
        nodeRunId: "nr_1",
        width: 512,
        height: 512,
      },
      {
        storage,
        insertDerivedAsset,
        fetch: async () => response,
        generateId: () => "0194b1a0-0000-7000-8000-000000000010",
      }
    )

    expect(arrayBufferSpy).not.toHaveBeenCalled()
    expect(putCalls).toHaveLength(1)
    expect(putCalls[0]!.body).toBeInstanceOf(ReadableStream)
    expect(putCalls[0]!.key).toBe(
      "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000010.png"
    )
    expect(putCalls[0]!.contentType).toBe("image/png")
    expect(putCalls[0]!.bytes).toBe(6)

    expect(insertDerivedAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "0194b1a0-0000-7000-8000-000000000010",
        orgId: "org_1",
        workflowId: "wf_1",
        bucketKey:
          "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000010.png",
        mimeType: "image/png",
        bytes: 6,
        width: 512,
        height: 512,
      })
    )

    expect(asset).toEqual({
      id: "0194b1a0-0000-7000-8000-000000000010",
      url: "https://r2.example.test/orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000010.png?sig=read&ttl=7200",
      mimeType: "image/png",
      name: "0194b1a0-0000-7000-8000-000000000010.png",
      bytes: 6,
      width: 512,
      height: 512,
      durationMs: undefined,
      thumbnailUrl:
        "https://r2.example.test/orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000010.png?sig=read&ttl=7200",
    })
    expect(deletedBatches).toEqual([])
  })

  it("counts streamed bytes when Content-Length is omitted", async () => {
    const { storage } = createInMemoryStorage()
    const stream = streamFromChunks([new Uint8Array(10), new Uint8Array(15)])
    const response = new Response(stream, {
      status: 200,
      headers: { "content-type": "video/mp4" },
    })

    const insertDerivedAsset = vi.fn(async (input) =>
      makeFakeAssetRow({
        id: input.id,
        orgId: input.orgId,
        bucketKey: input.bucketKey,
        mimeType: input.mimeType,
        bytes: input.bytes,
      })
    )

    const asset = await ingestExternalMedia(
      {
        url: "https://cdn.example.test/video.mp4",
        orgId: "org_1",
        runId: "run_1",
      },
      {
        storage,
        insertDerivedAsset,
        fetch: async () => response,
        generateId: () => "0194b1a0-0000-7000-8000-000000000011",
      }
    )

    expect(asset.bytes).toBe(25)
    expect(asset.thumbnailUrl).toBeUndefined()
  })

  it("deletes the uploaded R2 key when insertDerivedAsset throws", async () => {
    const { storage, deletedBatches } = createInMemoryStorage()
    const response = new Response(streamFromChunks([new Uint8Array([1, 2, 3])]), {
      status: 200,
      headers: { "content-type": "image/webp", "content-length": "3" },
    })

    await expect(
      ingestExternalMedia(
        {
          url: "https://api.transloadit.com/results/out.webp",
          orgId: "org_1",
          workflowId: "wf_1",
          runId: "run_1",
          nodeRunId: "nr_1",
        },
        {
          storage,
          insertDerivedAsset: async () => {
            throw new Error("db write failed")
          },
          fetch: async () => response,
          generateId: () => "0194b1a0-0000-7000-8000-000000000012",
        }
      )
    ).rejects.toThrow("db write failed")

    expect(deletedBatches).toEqual([
      [
        "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000012.webp",
      ],
    ])
  })

  it("deletes any partial R2 key and never inserts an asset when putStream fails mid-stream", async () => {
    const { storage, deletedBatches } = createInMemoryStorage({
      failPutAfterChunk: true,
    })
    const insertDerivedAsset = vi.fn()
    const response = new Response(streamFromChunks([new Uint8Array([1, 2, 3])]), {
      status: 200,
      headers: { "content-type": "image/png", "content-length": "3" },
    })

    await expect(
      ingestExternalMedia(
        {
          url: "https://api.transloadit.com/results/out.png",
          orgId: "org_1",
          workflowId: "wf_1",
          runId: "run_1",
          nodeRunId: "nr_1",
        },
        {
          storage,
          insertDerivedAsset,
          fetch: async () => response,
          generateId: () => "0194b1a0-0000-7000-8000-000000000013",
        }
      )
    ).rejects.toThrow("stream interrupted")

    expect(insertDerivedAsset).not.toHaveBeenCalled()
    expect(deletedBatches).toEqual([
      [
        "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000013.png",
      ],
    ])
  })

  it("rejects Content-Length exceeding MAX_UPLOAD_BYTES without streaming or writing DB", async () => {
    const { storage, putCalls, deletedBatches } = createInMemoryStorage()
    const insertDerivedAsset = vi.fn()
    const response = new Response(streamFromChunks([new Uint8Array([1])]), {
      status: 200,
      headers: {
        "content-type": "video/mp4",
        "content-length": String(MAX_UPLOAD_BYTES + 1),
      },
    })

    await expect(
      ingestExternalMedia(
        {
          url: "https://api.transloadit.com/results/huge.mp4",
          orgId: "org_1",
          runId: "run_1",
        },
        {
          storage,
          insertDerivedAsset,
          fetch: async () => response,
        }
      )
    ).rejects.toMatchObject({
      name: "MediaError",
      code: "invalid_input",
      retryable: false,
    })

    expect(putCalls).toHaveLength(0)
    expect(deletedBatches).toEqual([])
    expect(insertDerivedAsset).not.toHaveBeenCalled()
  })

  it("aborts and cleans up R2 when streamed bytes exceed maxBytes without Content-Length", async () => {
    const { storage, deletedBatches } = createInMemoryStorage()
    const insertDerivedAsset = vi.fn()
    const response = new Response(
      streamFromChunks([new Uint8Array(64), new Uint8Array(64)]),
      {
        status: 200,
        headers: { "content-type": "image/png" },
      }
    )

    await expect(
      ingestExternalMedia(
        {
          url: "https://api.transloadit.com/results/out.png",
          orgId: "org_1",
          workflowId: "wf_1",
          runId: "run_1",
          nodeRunId: "nr_1",
          maxBytes: 100,
        },
        {
          storage,
          insertDerivedAsset,
          fetch: async () => response,
          generateId: () => "0194b1a0-0000-7000-8000-000000000014",
        }
      )
    ).rejects.toBeInstanceOf(MediaError)

    expect(insertDerivedAsset).not.toHaveBeenCalled()
    expect(deletedBatches).toEqual([
      [
        "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000014.png",
      ],
    ])
  })

  it("rejects disallowed MIME types like image/svg+xml and text/html", async () => {
    const { storage, putCalls } = createInMemoryStorage()
    const insertDerivedAsset = vi.fn()

    for (const badMime of ["image/svg+xml", "text/html"]) {
      const response = new Response(streamFromChunks([new Uint8Array([1])]), {
        status: 200,
        headers: { "content-type": badMime, "content-length": "1" },
      })

      await expect(
        ingestExternalMedia(
          {
            url: "https://api.transloadit.com/results/bad",
            orgId: "org_1",
            runId: "run_1",
          },
          {
            storage,
            insertDerivedAsset,
            fetch: async () => response,
          }
        )
      ).rejects.toMatchObject({
        name: "MediaError",
        code: "invalid_input",
        retryable: false,
      })
    }

    expect(putCalls).toHaveLength(0)
    expect(insertDerivedAsset).not.toHaveBeenCalled()
  })

  it("classifies 5xx/429 as retryable upstream and 404 as non-retryable upstream", async () => {
    const { storage } = createInMemoryStorage()
    const insertDerivedAsset = vi.fn()

    await expect(
      ingestExternalMedia(
        {
          url: "https://api.transloadit.com/results/out.png",
          orgId: "org_1",
          runId: "run_1",
        },
        {
          storage,
          insertDerivedAsset,
          fetch: async () => new Response("unavailable", { status: 503 }),
        }
      )
    ).rejects.toMatchObject({
      name: "MediaError",
      code: "upstream",
      retryable: true,
    })

    await expect(
      ingestExternalMedia(
        {
          url: "https://api.transloadit.com/results/missing.png",
          orgId: "org_1",
          runId: "run_1",
        },
        {
          storage,
          insertDerivedAsset,
          fetch: async () => new Response("not found", { status: 404 }),
        }
      )
    ).rejects.toMatchObject({
      name: "MediaError",
      code: "upstream",
      retryable: false,
    })
  })

  it("rejects non-http(s) URLs and preserves the primary error if cleanup deleteObjects throws", async () => {
    const { storage } = createInMemoryStorage({ failDelete: true })
    const insertDerivedAsset = vi.fn(async () => {
      throw new Error("db write failed")
    })

    await expect(
      ingestExternalMedia(
        {
          url: "file:///etc/passwd",
          orgId: "org_1",
          runId: "run_1",
        },
        {
          storage,
          insertDerivedAsset,
          fetch: async () => {
            throw new Error("should not fetch")
          },
        }
      )
    ).rejects.toMatchObject({
      name: "MediaError",
      code: "invalid_input",
      retryable: false,
    })

    const response = new Response(streamFromChunks([new Uint8Array([1, 2])]), {
      status: 200,
      headers: { "content-type": "image/png", "content-length": "2" },
    })

    await expect(
      ingestExternalMedia(
        {
          url: "https://api.transloadit.com/results/out.png",
          orgId: "org_1",
          runId: "run_1",
        },
        {
          storage,
          insertDerivedAsset,
          fetch: async () => response,
          generateId: () => "0194b1a0-0000-7000-8000-000000000015",
        }
      )
    ).rejects.toThrow("db write failed")
  })
})

function makeMediaRequest(
  overrides?: Partial<MediaRequest>
): MediaRequest {
  return {
    asset: {
      id: "asset_1",
      url: "https://r2.example.test/source.png",
      mimeType: "image/png",
      bytes: 1024,
    },
    operation: {
      kind: "image.crop",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    },
    context: {
      orgId: "org_1",
      workflowId: "wf_1",
      runId: "run_1",
      nodeRunId: "nr_1",
    },
    ...overrides,
  }
}

function makeStubAdapter(
  name: string,
  options: {
    supports: MediaOperationKind[] | ((kind: MediaOperationKind) => boolean)
    process?: (request: MediaRequest) => Promise<MediaResult>
  }
): {
  adapter: MediaAdapter
  calls: MediaRequest[]
} {
  const calls: MediaRequest[] = []
  const { supports } = options
  const supportsFn =
    typeof supports === "function"
      ? supports
      : (kind: MediaOperationKind) => supports.includes(kind)

  const adapter: MediaAdapter = {
    name,
    supports: supportsFn,
    async process(request) {
      calls.push(request)
      if (options.process) {
        return options.process(request)
      }
      return {
        asset: request.asset,
        costUsdMicros: 0,
        provider: name,
      }
    },
  }

  return { adapter, calls }
}

describe("processMedia", () => {
  it("routes an operation to the configured primary adapter by operation.kind", async () => {
    const primary = makeStubAdapter("primary", {
      supports: ["image.crop", "image.resize"],
      process: async (req) => ({
        asset: { ...req.asset, id: "cropped_1" },
        costUsdMicros: 0,
        provider: "primary",
      }),
    })
    const fallback = makeStubAdapter("fallback", {
      supports: ["image.crop", "image.enhance"],
      process: async (req) => ({
        asset: { ...req.asset, id: "enhanced_1" },
        costUsdMicros: 250,
        provider: "fallback",
      }),
    })

    const cropResult = await processMedia(makeMediaRequest(), {
      adapters: [primary.adapter, fallback.adapter],
      routes: {
        "image.crop": ["primary", "fallback"],
      },
      defaultOrder: ["fallback", "primary"],
    })

    expect(cropResult.provider).toBe("primary")
    expect(cropResult.asset?.id).toBe("cropped_1")
    expect(primary.calls).toHaveLength(1)
    expect(fallback.calls).toHaveLength(0)

    const enhanceResult = await processMedia(
      makeMediaRequest({ operation: { kind: "image.enhance" } }),
      {
        adapters: new Map([
          ["primary", primary.adapter],
          ["fallback", fallback.adapter],
        ]),
        defaultOrder: ["primary", "fallback"],
      }
    )

    expect(enhanceResult.provider).toBe("fallback")
    expect(enhanceResult.asset?.id).toBe("enhanced_1")
    expect(primary.calls).toHaveLength(1)
    expect(fallback.calls).toHaveLength(1)
  })

  it("delegates to fallback when primary fails with quota_exceeded or provider_unavailable", async () => {
    const quotaPrimary = makeStubAdapter("primary", {
      supports: ["image.crop"],
      process: async () => {
        throw new MediaError("quota_exceeded", "Monthly quota exhausted", {
          retryable: false,
        })
      },
    })
    const fallback = makeStubAdapter("fallback", {
      supports: ["image.crop"],
      process: async (req) => ({
        asset: { ...req.asset, id: "fallback_1" },
        costUsdMicros: 100,
        provider: "fallback",
      }),
    })

    const result = await processMedia(makeMediaRequest(), {
      adapters: [quotaPrimary.adapter, fallback.adapter],
      defaultOrder: ["primary", "fallback"],
    })

    expect(result.provider).toBe("fallback")
    expect(result.asset?.id).toBe("fallback_1")
    expect(quotaPrimary.calls).toHaveLength(1)
    expect(fallback.calls).toHaveLength(1)

    const unavailablePrimary = makeStubAdapter("primary", {
      supports: ["image.crop"],
      process: async () => {
        throw new MediaError("provider_unavailable", "Provider down", {
          retryable: true,
        })
      },
    })
    const secondFallback = makeStubAdapter("fallback", {
      supports: ["image.crop"],
    })

    const result2 = await processMedia(makeMediaRequest(), {
      adapters: [unavailablePrimary.adapter, secondFallback.adapter],
      defaultOrder: ["primary", "fallback"],
    })

    expect(result2.provider).toBe("fallback")
    expect(secondFallback.calls).toHaveLength(1)
  })

  it("rethrows invalid_input and upstream errors immediately without invoking fallback", async () => {
    const primaryInvalid = makeStubAdapter("primary", {
      supports: ["image.crop"],
      process: async () => {
        throw new MediaError("invalid_input", "Crop rectangle out of bounds", {
          retryable: false,
        })
      },
    })
    const fallback = makeStubAdapter("fallback", {
      supports: ["image.crop"],
    })

    await expect(
      processMedia(makeMediaRequest(), {
        adapters: [primaryInvalid.adapter, fallback.adapter],
        defaultOrder: ["primary", "fallback"],
      })
    ).rejects.toMatchObject({
      name: "MediaError",
      code: "invalid_input",
      retryable: false,
    })

    expect(primaryInvalid.calls).toHaveLength(1)
    expect(fallback.calls).toHaveLength(0)

    const primaryUpstream = makeStubAdapter("primary", {
      supports: ["image.crop"],
      process: async () => {
        throw new MediaError("upstream", "503 Service Unavailable", {
          retryable: true,
        })
      },
    })

    await expect(
      processMedia(makeMediaRequest(), {
        adapters: [primaryUpstream.adapter, fallback.adapter],
        defaultOrder: ["primary", "fallback"],
      })
    ).rejects.toMatchObject({
      name: "MediaError",
      code: "upstream",
      retryable: true,
    })

    expect(fallback.calls).toHaveLength(0)
  })

  it("does not fall back when abortSignal is aborted or adapter throws AbortError", async () => {
    const controller = new AbortController()
    controller.abort()

    const primary = makeStubAdapter("primary", {
      supports: ["image.crop"],
    })
    const fallback = makeStubAdapter("fallback", {
      supports: ["image.crop"],
    })

    await expect(
      processMedia(makeMediaRequest({ abortSignal: controller.signal }), {
        adapters: [primary.adapter, fallback.adapter],
        defaultOrder: ["primary", "fallback"],
      })
    ).rejects.toMatchObject({ name: "AbortError" })

    expect(primary.calls).toHaveLength(0)
    expect(fallback.calls).toHaveLength(0)

    const abortThrowingPrimary = makeStubAdapter("primary", {
      supports: ["image.crop"],
      process: async () => {
        const err = new Error("Aborted")
        err.name = "AbortError"
        throw err
      },
    })

    await expect(
      processMedia(makeMediaRequest(), {
        adapters: [abortThrowingPrimary.adapter, fallback.adapter],
        defaultOrder: ["primary", "fallback"],
      })
    ).rejects.toMatchObject({ name: "AbortError" })

    expect(abortThrowingPrimary.calls).toHaveLength(1)
    expect(fallback.calls).toHaveLength(0)
  })

  it("throws non-retryable provider_unavailable when no supporting adapter is registered or configured", async () => {
    const nonSupporting = makeStubAdapter("primary", {
      supports: ["image.resize"],
    })

    await expect(
      processMedia(makeMediaRequest(), {
        adapters: [nonSupporting.adapter],
        defaultOrder: ["primary", "missing"],
      })
    ).rejects.toMatchObject({
      name: "MediaError",
      code: "provider_unavailable",
      retryable: false,
    })
  })
})

describe("config.transloadit and config.media", () => {
  it("reads transloadit credentials and media routing overrides lazily without throwing on invalid JSON", () => {
    const originalEnv = { ...process.env }
    try {
      process.env.TRANSLOADIT_KEY = "tl_key"
      process.env.TRANSLOADIT_SECRET = "tl_secret"
      process.env.TRANSLOADIT_EXPORT_CREDENTIALS = "r2_creds"
      process.env.TRANSLOADIT_WEBHOOK_SECRET = "wh_secret"
      process.env.MEDIA_DEFAULT_ORDER = "transloadit, sharp"
      process.env.MEDIA_ROUTES = JSON.stringify({
        "image.crop": ["sharp", "transloadit"],
      })

      expect(config.transloadit.key).toBe("tl_key")
      expect(config.transloadit.secret).toBe("tl_secret")
      expect(config.transloadit.exportCredentials).toBe("r2_creds")
      expect(config.transloadit.webhookSecret).toBe("wh_secret")
      expect(config.media.defaultOrder).toEqual(["transloadit", "sharp"])
      expect(config.media.routeOverrides).toEqual({
        "image.crop": ["sharp", "transloadit"],
      })

      process.env.MEDIA_ROUTES = "{not-valid-json"
      expect(config.media.routeOverrides).toEqual({})

      delete process.env.MEDIA_DEFAULT_ORDER
      delete process.env.MEDIA_ROUTES
      expect(config.media.defaultOrder.length).toBeGreaterThan(0)
      expect(config.media.routeOverrides).toEqual({})
    } finally {
      process.env = originalEnv
    }
  })
})
