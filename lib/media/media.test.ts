import { createHmac } from "node:crypto"

import { ApiError, HTTPError } from "@transloadit/node"
import sharp from "sharp"
import { describe, expect, it, vi } from "vitest"

import { config } from "@/configs/config"
import type { AssetRow } from "@/lib/storage/asset-repository"
import { StorageConfigError, type ObjectStoragePort, type PutStreamInput } from "@/lib/storage/port"
import { MAX_UPLOAD_BYTES } from "@/lib/storage/validation"

import { createSharpAdapter } from "./adapters/sharp"
import {
  createTransloaditAdapter,
  handleTransloaditWebhook,
  verifyTransloaditSignature,
  type TransloaditAssemblyLike,
  type TransloaditClientLike,
} from "./adapters/transloadit"
import { getMediaProcessor } from "./index"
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
  failPresignRead?: boolean
}): {
  storage: ObjectStoragePort
  putCalls: Array<{ key: string; contentType: string; contentLength?: number; bytes: number; body: unknown }>
  buffers: Map<string, Buffer>
  deletedBatches: string[][]
} {
  const putCalls: Array<{
    key: string
    contentType: string
    contentLength?: number
    bytes: number
    body: unknown
  }> = []
  const buffers = new Map<string, Buffer>()
  const deletedBatches: string[][] = []

  const storage: ObjectStoragePort = {
    async createPresignedUpload() {
      throw new Error("not implemented in test")
    },
    async createPresignedReadUrl(input) {
      if (options?.failPresignRead) {
        throw new Error("presign read failed")
      }
      return `https://r2.example.test/${input.key}?sig=read&ttl=${input.expiresInSec}`
    },
    async putStream(input: PutStreamInput) {
      let total = 0
      const chunks: Uint8Array[] = []
      if (input.body instanceof ReadableStream) {
        const reader = input.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          chunks.push(value)
          total += value.byteLength
          if (options?.failPutAfterChunk) {
            await reader.cancel()
            throw new Error("stream interrupted")
          }
        }
      }
      buffers.set(input.key, Buffer.concat(chunks, total))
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

  return { storage, putCalls, buffers, deletedBatches }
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

  it("omits contentLength when Content-Encoding is present and not identity", async () => {
    const { storage, putCalls } = createInMemoryStorage()
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
    const insertDerivedAsset = vi.fn(async (input) =>
      makeFakeAssetRow({
        id: input.id,
        orgId: input.orgId,
        bucketKey: input.bucketKey,
        mimeType: input.mimeType,
        bytes: input.bytes,
      })
    )

    await ingestExternalMedia(
      {
        url: "https://cdn.example.test/encoded.png",
        orgId: "org_1",
        runId: "run_1",
      },
      {
        storage,
        insertDerivedAsset,
        fetch: async () =>
          new Response(streamFromChunks([payload]), {
            status: 200,
            headers: {
              "content-type": "image/png",
              "content-length": "2",
              "content-encoding": "gzip",
            },
          }),
        generateId: () => "0194b1a0-0000-7000-8000-000000000016",
      }
    )

    expect(putCalls[0]!.contentLength).toBeUndefined()
    expect(putCalls[0]!.bytes).toBe(8)

    await ingestExternalMedia(
      {
        url: "https://cdn.example.test/identity.png",
        orgId: "org_1",
        runId: "run_1",
      },
      {
        storage,
        insertDerivedAsset,
        fetch: async () =>
          new Response(streamFromChunks([payload]), {
            status: 200,
            headers: {
              "content-type": "image/png",
              "content-length": "8",
              "content-encoding": "identity",
            },
          }),
        generateId: () => "0194b1a0-0000-7000-8000-000000000017",
      }
    )

    expect(putCalls[1]!.contentLength).toBe(8)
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
      process.env.APP_URL = "https://app.example.com"
      process.env.TRANSLOADIT_WEBHOOK_BASE_URL = ""
      process.env.MEDIA_DEFAULT_ORDER = "transloadit, sharp"
      process.env.MEDIA_ROUTES = JSON.stringify({
        "image.crop": ["sharp", "transloadit"],
      })

      expect(config.transloadit.key).toBe("tl_key")
      expect(config.transloadit.secret).toBe("tl_secret")
      expect(config.transloadit.exportCredentials).toBe("r2_creds")
      expect(config.transloadit.webhookSecret).toBe("wh_secret")
      expect(config.transloadit.webhookBaseUrl).toBe("https://app.example.com")
      process.env.TRANSLOADIT_WEBHOOK_BASE_URL = "https://hooks.example.com"
      expect(config.transloadit.webhookBaseUrl).toBe("https://hooks.example.com")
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

function makeFakeTransloaditClient(
  handler: (
    options: Parameters<TransloaditClientLike["createAssembly"]>[0]
  ) => Promise<TransloaditAssemblyLike>
): {
  client: TransloaditClientLike
  calls: Array<Parameters<TransloaditClientLike["createAssembly"]>[0]>
} {
  const calls: Array<Parameters<TransloaditClientLike["createAssembly"]>[0]> = []
  return {
    client: {
      async createAssembly(options) {
        calls.push(options)
        return handler(options)
      },
    },
    calls,
  }
}

describe("createTransloaditAdapter", () => {
  it("reports honest supports() coverage for implemented operations", () => {
    const { storage } = createInMemoryStorage()
    const { client } = makeFakeTransloaditClient(async () => ({
      assembly_id: "asm_0",
      ok: "ASSEMBLY_COMPLETED",
    }))
    const adapter = createTransloaditAdapter({ client, storage })

    expect(adapter.name).toBe("transloadit")
    expect(adapter.supports("image.crop")).toBe(true)
    expect(adapter.supports("image.resize")).toBe(true)
    expect(adapter.supports("image.enhance")).toBe(true)
    expect(adapter.supports("image.upscale")).toBe(true)
    expect(adapter.supports("image.bg_remove")).toBe(true)
    expect(adapter.supports("image.face_detect")).toBe(true)
    expect(adapter.supports("video.thumbnail")).toBe(true)
  })

  it("builds /http/import + robot steps and ingests result in free-tier mode", async () => {
    const { storage, putCalls } = createInMemoryStorage()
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
        provider: input.provider ?? "r2",
      })
    )

    const { client, calls } = makeFakeTransloaditClient(async () => ({
      assembly_id: "asm_enhance_1",
      ok: "ASSEMBLY_COMPLETED",
      results: {
        enhanced: [
          {
            name: "enhanced.png",
            mime: "image/png",
            size: 12,
            ssl_url: "https://api.transloadit.com/results/enhanced.png",
            meta: {
              width: 800,
              height: 600,
              billed_charge_usd: 0.0025,
            },
          },
        ],
      },
    }))

    const ingestSpy = vi.fn(async (input, deps) => {
      const payload = new Uint8Array([1, 2, 3, 4])
      return ingestExternalMedia(input, {
        ...deps,
        fetch: async () =>
          new Response(streamFromChunks([payload]), {
            status: 200,
            headers: {
              "content-type": "image/png",
              "content-length": String(payload.byteLength),
            },
          }),
      })
    })

    const adapter = createTransloaditAdapter({
      client,
      storage,
      ingest: ingestSpy,
      insertDerivedAsset,
      generateId: () => "0194b1a0-0000-7000-8000-000000000101",
    })

    const result = await adapter.process(
      makeMediaRequest({
        operation: {
          kind: "image.enhance",
          preset: "vivid",
          sharpness: 3,
        },
      })
    )

    expect(calls).toHaveLength(1)
    expect(calls[0]!.waitForCompletion).toBe(true)
    expect(calls[0]!.expectedUploads).toBe(0)
    expect(calls[0]!.params?.steps).toEqual({
      imported: {
        robot: "/http/import",
        url: "https://r2.example.test/source.png",
        fail_fast: true,
      },
      enhanced: {
        robot: "/image/enhance",
        use: "imported",
        enhance: "auto",
        preset: "vivid",
        sharpen: 3,
      },
    })

    expect(ingestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://api.transloadit.com/results/enhanced.png",
        orgId: "org_1",
        workflowId: "wf_1",
        runId: "run_1",
        nodeRunId: "nr_1",
        provider: "transloadit",
        width: 800,
        height: 600,
      }),
      expect.objectContaining({
        storage,
        insertDerivedAsset,
      })
    )
    expect(putCalls).toHaveLength(1)
    expect(result).toEqual({
      asset: {
        id: "0194b1a0-0000-7000-8000-000000000101",
        url: "https://r2.example.test/orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000101.png?sig=read&ttl=7200",
        mimeType: "image/png",
        name: "enhanced.png",
        bytes: 4,
        width: 800,
        height: 600,
        durationMs: undefined,
        thumbnailUrl:
          "https://r2.example.test/orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000101.png?sig=read&ttl=7200",
      },
      costUsdMicros: 2500,
      provider: "transloadit",
    })
  })

  it("constructs expected robot steps for image.crop, image.resize, image.upscale, image.bg_remove, and image.face_detect", async () => {
    const { storage } = createInMemoryStorage()
    const { client, calls } = makeFakeTransloaditClient(async (opts) => {
      const steps = opts.params?.steps ?? {}
      if ("faces_detected" in steps) {
        return {
          assembly_id: "asm_faces",
          ok: "ASSEMBLY_COMPLETED",
          results: {
            faces_detected: [
              {
                name: "source.png",
                mime: "image/png",
                size: 1024,
                meta: {
                  billed_charge_usd: 0.001,
                  faces: [{ x1: 10, y1: 20, x2: 60, y2: 70, width: 50, height: 50, confidence: 0.99 }],
                },
              },
            ],
          },
        }
      }
      const stepName = Object.keys(steps).find((k) => k !== "imported")!
      return {
        assembly_id: `asm_${stepName}`,
        ok: "ASSEMBLY_COMPLETED",
        results: {
          [stepName]: [
            {
              name: `${stepName}.png`,
              mime: "image/png",
              size: 4,
              ssl_url: `https://api.transloadit.com/results/${stepName}.png`,
            },
          ],
        },
      }
    })

    const ingestSpy = vi.fn(async (input) => ({
      id: "ingested_1",
      url: "https://r2.example.test/ingested.png",
      mimeType: input.mimeType ?? "image/png",
      bytes: input.bytes ?? 4,
    }))

    const adapter = createTransloaditAdapter({
      client,
      storage,
      ingest: ingestSpy,
    })

    await adapter.process(
      makeMediaRequest({
        operation: { kind: "image.crop", x: 10, y: 20, width: 100, height: 80 },
      })
    )
    await adapter.process(
      makeMediaRequest({
        operation: { kind: "image.resize", width: 300, height: 200, fit: "cover" },
      })
    )
    await adapter.process(
      makeMediaRequest({
        operation: { kind: "image.upscale", scale: 4 },
      })
    )
    await adapter.process(
      makeMediaRequest({
        operation: { kind: "image.bg_remove" },
      })
    )
    const faceResult = await adapter.process(
      makeMediaRequest({
        operation: { kind: "image.face_detect", minConfidence: 0.85 },
      })
    )

    expect(calls[0]!.params?.steps).toMatchObject({
      cropped: {
        robot: "/image/resize",
        use: "imported",
        crop: { x1: 10, y1: 20, x2: 110, y2: 100 },
      },
    })
    expect(calls[1]!.params?.steps).toMatchObject({
      resized: {
        robot: "/image/resize",
        use: "imported",
        width: 300,
        height: 200,
        resize_strategy: "fillcrop",
      },
    })
    expect(calls[2]!.params?.steps).toMatchObject({
      upscaled: {
        robot: "/image/upscale",
        use: "imported",
        scale: 4,
      },
    })
    expect(calls[3]!.params?.steps).toMatchObject({
      bg_removed: {
        robot: "/image/bgremove",
        use: "imported",
      },
    })
    expect(calls[4]!.params?.steps).toMatchObject({
      faces_detected: {
        robot: "/image/facedetect",
        use: "imported",
        crop: false,
        min_confidence: 0.85,
      },
    })

    expect(ingestSpy).toHaveBeenCalledTimes(4)
    expect(faceResult).toEqual({
      provider: "transloadit",
      costUsdMicros: 1000,
      data: {
        faces: [
          {
            x1: 10,
            y1: 20,
            x2: 60,
            y2: 70,
            width: 50,
            height: 50,
            confidence: 0.99,
          },
        ],
      },
    })
  })

  it("appends /cloudflare/store and skips ingest copy-back when exportCredentials is set", async () => {
    const { storage, putCalls } = createInMemoryStorage()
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
        provider: input.provider ?? "r2",
      })
    )
    const ingestSpy = vi.fn()

    const { client, calls } = makeFakeTransloaditClient(async () => ({
      assembly_id: "asm_store_1",
      ok: "ASSEMBLY_COMPLETED",
      results: {
        upscaled: [
          {
            name: "upscaled.png",
            mime: "image/png",
            size: 4096,
            meta: { width: 2048, height: 2048, billed_charge_usd: 0.01 },
          },
        ],
        stored: [
          {
            name: "0194b1a0-0000-7000-8000-000000000202.png",
            mime: "image/png",
            size: 4096,
          },
        ],
      },
    }))

    const adapter = createTransloaditAdapter({
      client,
      storage,
      ingest: ingestSpy,
      insertDerivedAsset,
      exportCredentials: "r2_prod_creds",
      generateId: () => "0194b1a0-0000-7000-8000-000000000202",
    })

    const result = await adapter.process(
      makeMediaRequest({
        operation: { kind: "image.upscale", scale: 2 },
      })
    )

    expect(ingestSpy).not.toHaveBeenCalled()
    expect(putCalls).toHaveLength(0)
    expect(calls[0]!.params?.steps).toEqual({
      imported: {
        robot: "/http/import",
        url: "https://r2.example.test/source.png",
        fail_fast: true,
      },
      upscaled: {
        robot: "/image/upscale",
        use: "imported",
        scale: 2,
      },
      stored: {
        robot: "/cloudflare/store",
        use: "upscaled",
        credentials: "r2_prod_creds",
        path: "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000202.png",
      },
    })
    expect(insertDerivedAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "0194b1a0-0000-7000-8000-000000000202",
        orgId: "org_1",
        workflowId: "wf_1",
        bucketKey:
          "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000202.png",
        mimeType: "image/png",
        bytes: 4096,
        width: 2048,
        height: 2048,
        provider: "transloadit",
      })
    )
    expect(result).toEqual({
      asset: {
        id: "0194b1a0-0000-7000-8000-000000000202",
        url: "https://r2.example.test/orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000202.png?sig=read&ttl=7200",
        mimeType: "image/png",
        name: "upscaled.png",
        bytes: 4096,
        width: 2048,
        height: 2048,
        durationMs: undefined,
        thumbnailUrl:
          "https://r2.example.test/orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000202.png?sig=read&ttl=7200",
      },
      costUsdMicros: 10000,
      provider: "transloadit",
    })
  })

  it("maps Transloadit 4xx, INVALID_FILE_META_DATA, ASSEMBLY_CANCELED, quota, 429, and 5xx errors", async () => {
    const { storage } = createInMemoryStorage()

    const makeApiErrorWithStatus = (
      statusCode: number,
      errorCode: string,
      message = "error"
    ) => {
      const httpError = Object.assign(new Error(`HTTP ${statusCode}`), {
        response: { statusCode, body: { error: errorCode, message } },
      })
      Object.setPrototypeOf(httpError, HTTPError.prototype)
      return new ApiError({
        cause: httpError as HTTPError,
        body: { error: errorCode, message },
      })
    }

    const scenarios: Array<{
      label: string
      run: () => Promise<TransloaditAssemblyLike>
      expected: { code: string; retryable: boolean }
    }> = [
      {
        label: "INVALID_FILE_META_DATA in assembly status",
        run: async () => ({
          assembly_id: "asm_err_1",
          error: "INVALID_FILE_META_DATA",
          message: "Could not read image metadata",
        }),
        expected: { code: "invalid_input", retryable: false },
      },
      {
        label: "ASSEMBLY_CANCELED in assembly status",
        run: async () => ({
          assembly_id: "asm_err_2",
          ok: "ASSEMBLY_CANCELED",
          message: "Assembly was canceled",
        }),
        expected: { code: "invalid_input", retryable: false },
      },
      {
        label: "HTTP 400 validation error",
        run: async () => {
          throw makeApiErrorWithStatus(400, "IMAGE_RESIZE_VALIDATION")
        },
        expected: { code: "invalid_input", retryable: false },
      },
      {
        label: "HTTP 402 quota error",
        run: async () => {
          throw makeApiErrorWithStatus(402, "PLAN_LIMIT_EXCEEDED")
        },
        expected: { code: "quota_exceeded", retryable: false },
      },
      {
        label: "OVER_QUOTA code",
        run: async () => {
          throw new ApiError({ body: { error: "OVER_QUOTA", message: "Quota exhausted" } })
        },
        expected: { code: "quota_exceeded", retryable: false },
      },
      {
        label: "HTTP 429 rate limit",
        run: async () => {
          throw makeApiErrorWithStatus(429, "RATE_LIMIT_REACHED")
        },
        expected: { code: "upstream", retryable: true },
      },
      {
        label: "HTTP 503 service unavailable",
        run: async () => {
          throw makeApiErrorWithStatus(503, "SERVER_503")
        },
        expected: { code: "provider_unavailable", retryable: true },
      },
      {
        label: "HTTP 500 upstream error",
        run: async () => {
          throw makeApiErrorWithStatus(500, "SERVER_500")
        },
        expected: { code: "upstream", retryable: true },
      },
    ]

    for (const scenario of scenarios) {
      const { client } = makeFakeTransloaditClient(scenario.run)
      const adapter = createTransloaditAdapter({ client, storage })

      await expect(
        adapter.process(
          makeMediaRequest({ operation: { kind: "image.bg_remove" } })
        ),
        scenario.label
      ).rejects.toMatchObject({
        name: "MediaError",
        ...scenario.expected,
      })
    }
  })

  it("chains /image/resize tone adjustments for image.enhance, handles video.thumbnail, skips /cloudflare/store on face_detect, and propagates AbortError", async () => {
    const { storage, deletedBatches } = createInMemoryStorage()
    const { client, calls } = makeFakeTransloaditClient(async (opts) => {
      const steps = opts.params?.steps ?? {}
      if ("faces_detected" in steps) {
        return {
          assembly_id: "asm_faces_paid",
          ok: "ASSEMBLY_COMPLETED",
          uploads: [{ meta: { faces: [{ x1: 1, y1: 2, x2: 11, y2: 12, width: 10, height: 10 }] } }],
        }
      }
      if ("thumbnailed" in steps) {
        return {
          assembly_id: "asm_thumb",
          ok: "ASSEMBLY_COMPLETED",
          results: {
            thumbnailed: [
              { name: "thumb.png", mime: "image/png", size: 512, ssl_url: "https://api.transloadit.com/results/thumb.png" },
            ],
          },
        }
      }
      return {
        assembly_id: "asm_adj",
        ok: "ASSEMBLY_COMPLETED",
        results: {
          adjusted: [
            { name: "adjusted.png", mime: "image/png", size: 128 },
          ],
        },
      }
    })

    const adapter = createTransloaditAdapter({
      client,
      storage,
      exportCredentials: "r2_creds",
      insertDerivedAsset: async () => {
        throw new Error("db insert failed")
      },
      generateId: () => "0194b1a0-0000-7000-8000-000000000303",
    })

    await expect(
      adapter.process(
        makeMediaRequest({
          operation: {
            kind: "image.enhance",
            preset: "cinematic",
            brightness: 1.1,
            contrast: 1.05,
            saturation: 0.9,
          },
        })
      )
    ).rejects.toThrow("db insert failed")

    expect(calls[0]!.params?.steps).toMatchObject({
      enhanced: {
        robot: "/image/enhance",
        use: "imported",
        enhance: "auto",
        preset: "cinematic",
      },
      adjusted: {
        robot: "/image/resize",
        use: "enhanced",
        brightness: 1.1,
        contrast: 1.05,
        saturation: 0.9,
      },
      stored: {
        robot: "/cloudflare/store",
        use: "adjusted",
        credentials: "r2_creds",
      },
    })
    expect(deletedBatches).toEqual([
      [
        "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000303.png",
      ],
    ])

    const faceRes = await adapter.process(
      makeMediaRequest({ operation: { kind: "image.face_detect" } })
    )
    expect("stored" in (calls[1]!.params?.steps ?? {})).toBe(false)
    expect(faceRes.data).toEqual({
      faces: [{ x1: 1, y1: 2, x2: 11, y2: 12, width: 10, height: 10 }],
    })

    const freeIngest = vi.fn(async (input) => ({
      id: "thumb_1",
      url: "https://r2.example.test/thumb_1.png",
      mimeType: input.mimeType ?? "image/png",
      bytes: input.bytes ?? 512,
    }))
    const freeAdapter = createTransloaditAdapter({
      client,
      storage,
      ingest: freeIngest,
    })
    await freeAdapter.process(
      makeMediaRequest({
        asset: {
          id: "vid_1",
          url: "https://r2.example.test/clip.mp4",
          mimeType: "video/mp4",
          bytes: 2048,
        },
        operation: { kind: "video.thumbnail", offsetSec: 2.5 },
      })
    )
    expect(calls[2]!.params?.steps).toMatchObject({
      thumbnailed: {
        robot: "/video/thumbs",
        use: "imported",
        offsets: [2.5],
        smart: false,
        format: "png",
      },
    })

    const controller = new AbortController()
    controller.abort()
    await expect(
      freeAdapter.process(makeMediaRequest({ abortSignal: controller.signal }))
    ).rejects.toMatchObject({ name: "AbortError" })

    const noCredsAdapter = createTransloaditAdapter({
      storage,
      authKey: "",
      authSecret: "",
    })
    await expect(
      noCredsAdapter.process(makeMediaRequest())
    ).rejects.toMatchObject({
      name: "MediaError",
      code: "provider_unavailable",
      retryable: false,
    })
  })

  it("falls back to config.transloadit.exportCredentials lazily and lets empty string override force free-tier mode", async () => {
    const originalEnv = { ...process.env }
    try {
      process.env.TRANSLOADIT_EXPORT_CREDENTIALS = "env_r2_creds"

      const { storage } = createInMemoryStorage()
      const { client, calls } = makeFakeTransloaditClient(async () => ({
        assembly_id: "asm_env_creds",
        ok: "ASSEMBLY_COMPLETED",
        results: {
          upscaled: [
            {
              name: "upscaled.png",
              mime: "image/png",
              size: 128,
              signed_ssl_url: "https://api.transloadit.com/results/signed.png",
            },
          ],
        },
      }))
      const insertDerivedAsset = vi.fn(async (input) =>
        makeFakeAssetRow({
          id: input.id,
          orgId: input.orgId,
          workflowId: input.workflowId ?? null,
          bucketKey: input.bucketKey,
          filename: input.filename ?? null,
          mimeType: input.mimeType,
          bytes: input.bytes,
          provider: input.provider ?? "r2",
        })
      )
      const ingestSpy = vi.fn(async (input) => ({
        id: "ingested_signed",
        url: "https://r2.example.test/ingested_signed.png",
        mimeType: input.mimeType ?? "image/png",
        bytes: input.bytes ?? 128,
      }))

      const envAdapter = createTransloaditAdapter({
        client,
        storage,
        ingest: ingestSpy,
        insertDerivedAsset,
        generateId: () => "0194b1a0-0000-7000-8000-000000000404",
      })
      await envAdapter.process(
        makeMediaRequest({ operation: { kind: "image.upscale", scale: 2 } })
      )

      expect(calls[0]!.params?.steps).toMatchObject({
        stored: {
          robot: "/cloudflare/store",
          use: "upscaled",
          credentials: "env_r2_creds",
        },
      })
      expect(ingestSpy).not.toHaveBeenCalled()

      const forcedFreeAdapter = createTransloaditAdapter({
        client,
        storage,
        ingest: ingestSpy,
        insertDerivedAsset,
        exportCredentials: "",
      })
      await forcedFreeAdapter.process(
        makeMediaRequest({ operation: { kind: "image.upscale", scale: 2 } })
      )

      expect("stored" in (calls[1]!.params?.steps ?? {})).toBe(false)
      expect(ingestSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "https://api.transloadit.com/results/signed.png",
        }),
        expect.anything()
      )
    } finally {
      process.env = originalEnv
    }
  })

  it("rejects NaN and non-finite crop or resize dimensions deterministically", async () => {
    const { storage } = createInMemoryStorage()
    const { client, calls } = makeFakeTransloaditClient(async () => ({
      assembly_id: "asm_never",
      ok: "ASSEMBLY_COMPLETED",
    }))
    const adapter = createTransloaditAdapter({ client, storage })

    const invalidOps: Array<MediaRequest["operation"]> = [
      { kind: "image.crop", x: Number.NaN, y: 0, width: 10, height: 10 },
      { kind: "image.crop", x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 10 },
      { kind: "image.resize", width: Number.NaN },
      { kind: "image.resize", height: Number.POSITIVE_INFINITY },
    ]

    for (const operation of invalidOps) {
      await expect(
        adapter.process(makeMediaRequest({ operation }))
      ).rejects.toMatchObject({
        name: "MediaError",
        code: "invalid_input",
        retryable: false,
      })
    }

    expect(calls).toHaveLength(0)
  })

  it("uses waitpoint createToken + waitForToken with notify_url and waitForCompletion: false when configured", async () => {
    const { storage } = createInMemoryStorage()
    const completedAssembly: TransloaditAssemblyLike = {
      assembly_id: "asm_async_1",
      ok: "ASSEMBLY_COMPLETED",
      results: {
        thumbnailed: [
          {
            name: "thumb.png",
            mime: "image/png",
            size: 512,
            meta: { width: 1280, height: 720, billed_charge_usd: 0.002 },
          },
        ],
        stored: [
          {
            name: "0194b1a0-0000-7000-8000-000000000901.png",
            mime: "image/png",
            size: 512,
          },
        ],
      },
    }

    const { client, calls } = makeFakeTransloaditClient(async () => ({
      assembly_id: "asm_async_1",
      ok: "ASSEMBLY_EXECUTING",
    }))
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
        provider: input.provider ?? "r2",
      })
    )
    const createToken = vi.fn(async () => ({ id: "waitpoint_abc12345" }))
    const waitForTokenCalls: Array<{ id: string }> = []
    const waitForToken = async <T>(token: { id: string }) => {
      waitForTokenCalls.push(token)
      return {
        ok: true,
        output: completedAssembly as T,
      }
    }

    const adapter = createTransloaditAdapter({
      client,
      storage,
      insertDerivedAsset,
      exportCredentials: "r2_creds",
      generateId: () => "0194b1a0-0000-7000-8000-000000000901",
      notifyBaseUrl: "https://app.example.com/",
      waitpoint: {
        createToken,
        waitForToken,
      },
    })

    const result = await adapter.process(
      makeMediaRequest({
        asset: {
          id: "vid_async",
          url: "https://r2.example.test/clip.mp4",
          mimeType: "video/mp4",
          bytes: 4096,
        },
        operation: { kind: "video.thumbnail", offsetSec: 1 },
      })
    )

    expect(createToken).toHaveBeenCalledTimes(1)
    expect(calls[0]!.waitForCompletion).toBe(false)
    expect(calls[0]!.params?.notify_url).toBe(
      "https://app.example.com/api/webhooks/transloadit?tokenId=waitpoint_abc12345"
    )
    expect(waitForTokenCalls).toEqual([{ id: "waitpoint_abc12345" }])
    expect(result.costUsdMicros).toBe(2000)
    expect(result.asset?.id).toBe("0194b1a0-0000-7000-8000-000000000901")

    const timeoutAdapter = createTransloaditAdapter({
      client,
      storage,
      notifyBaseUrl: "https://app.example.com",
      waitpoint: {
        createToken: async () => ({ id: "waitpoint_timeout1" }),
        waitForToken: async () => ({
          ok: false,
          error: new Error("Waitpoint timed out"),
        }),
      },
    })

    await expect(
      timeoutAdapter.process(
        makeMediaRequest({ operation: { kind: "video.thumbnail" } })
      )
    ).rejects.toMatchObject({
      name: "MediaError",
      code: "upstream",
      retryable: true,
    })
  })

  it("validates image.enhance presets, skips identity /image/resize step, and aligns crop format store key extension", async () => {
    const { storage } = createInMemoryStorage()
    const { client, calls } = makeFakeTransloaditClient(async (opts) => {
      const steps = opts.params?.steps ?? {}
      const stepName =
        "enhanced" in steps ? "enhanced" : "cropped" in steps ? "cropped" : "stored"
      return {
        assembly_id: "asm_enhance_validate",
        ok: "ASSEMBLY_COMPLETED",
        results: {
          [stepName]: [
            {
              name: "out",
              mime: stepName === "cropped" ? "image/jpeg" : "image/png",
              size: 256,
              ssl_url: "https://api.transloadit.com/results/out",
            },
          ],
          stored: [
            {
              name: "stored",
              mime: stepName === "cropped" ? "image/jpeg" : "image/png",
              size: 256,
            },
          ],
        },
      }
    })
    const insertDerivedAsset = vi.fn(async (input) =>
      makeFakeAssetRow({
        id: input.id,
        orgId: input.orgId,
        bucketKey: input.bucketKey,
        filename: input.filename ?? null,
        mimeType: input.mimeType,
        bytes: input.bytes,
        provider: input.provider ?? "transloadit",
      })
    )

    let idSeq = 0
    const adapter = createTransloaditAdapter({
      client,
      storage,
      exportCredentials: "r2_creds",
      insertDerivedAsset,
      generateId: () => `0194b1a0-0000-7000-8000-00000000091${++idSeq}`,
    })

    for (const invalidPreset of ["auto", "portrait", "unknown"]) {
      await expect(
        adapter.process(
          makeMediaRequest({
            operation: { kind: "image.enhance", preset: invalidPreset },
          })
        )
      ).rejects.toMatchObject({
        name: "MediaError",
        code: "invalid_input",
        retryable: false,
      })
    }
    expect(calls).toHaveLength(0)

    await adapter.process(
      makeMediaRequest({
        operation: {
          kind: "image.enhance",
          preset: "none",
          brightness: 1,
          contrast: 1,
          saturation: 1,
        },
      })
    )

    expect(calls[0]!.params?.steps).toEqual({
      imported: {
        robot: "/http/import",
        url: "https://r2.example.test/source.png",
        fail_fast: true,
      },
      enhanced: {
        robot: "/image/enhance",
        use: "imported",
        enhance: "auto",
        preset: "none",
      },
      stored: {
        robot: "/cloudflare/store",
        use: "enhanced",
        credentials: "r2_creds",
        path: "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000911.png",
      },
    })

    const cropJpegResult = await adapter.process(
      makeMediaRequest({
        operation: {
          kind: "image.crop",
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          format: "jpeg",
        },
      })
    )

    expect(calls[1]!.params?.steps).toMatchObject({
      cropped: {
        robot: "/image/resize",
        format: "jpg",
      },
      stored: {
        robot: "/cloudflare/store",
        use: "cropped",
        path: "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000912.jpg",
      },
    })
    expect(cropJpegResult.asset?.mimeType).toBe("image/jpeg")
  })
})

describe("verifyTransloaditSignature", () => {
  it("verifies valid sha1, sha256, and sha384 HMAC signatures and rejects invalid ones", () => {
    const secret = "super-secret-webhook-key"
    const body = JSON.stringify({ assembly_id: "asm_123", ok: "ASSEMBLY_COMPLETED" })
    const sha1Hex = createHmac("sha1", secret).update(body, "utf8").digest("hex")
    const sha256Hex = createHmac("sha256", secret).update(body, "utf8").digest("hex")
    const sha384Hex = createHmac("sha384", secret).update(body, "utf8").digest("hex")

    expect(verifyTransloaditSignature(body, `sha1:${sha1Hex}`, secret)).toBe(true)
    expect(verifyTransloaditSignature(body, `sha1=${sha1Hex}`, secret)).toBe(true)
    expect(verifyTransloaditSignature(body, sha1Hex, secret)).toBe(true)

    expect(verifyTransloaditSignature(body, `sha256:${sha256Hex}`, secret)).toBe(true)
    expect(verifyTransloaditSignature(body, `sha256=${sha256Hex}`, secret)).toBe(true)
    expect(verifyTransloaditSignature(body, sha256Hex, secret)).toBe(true)
    expect(verifyTransloaditSignature(body, `SHA256:${sha256Hex.toUpperCase()}`, secret)).toBe(true)

    expect(verifyTransloaditSignature(body, `sha384:${sha384Hex}`, secret)).toBe(true)
    expect(verifyTransloaditSignature(body, `sha384=${sha384Hex}`, secret)).toBe(true)
    expect(verifyTransloaditSignature(body, sha384Hex, secret)).toBe(true)

    expect(verifyTransloaditSignature(body, `sha1:${sha256Hex}`, secret)).toBe(false)
    expect(verifyTransloaditSignature(body, `sha384:${sha256Hex}`, secret)).toBe(false)
    expect(verifyTransloaditSignature(body, `sha256:${sha256Hex}`, "")).toBe(false)
    expect(verifyTransloaditSignature(body, "", secret)).toBe(false)
    expect(verifyTransloaditSignature(body, "sha256:not-hex!", secret)).toBe(false)
    expect(verifyTransloaditSignature(body, `sha256:${sha256Hex.slice(0, 62)}`, secret)).toBe(false)
    expect(verifyTransloaditSignature(body, `sha256:${"0".repeat(64)}`, secret)).toBe(false)
    expect(verifyTransloaditSignature(`${body} `, `sha256:${sha256Hex}`, secret)).toBe(false)
  })
})

describe("handleTransloaditWebhook", () => {
  it("returns 401 and never calls completeToken when signature is missing or invalid", async () => {
    const secret = "webhook-hmac-secret"
    const payloadString = JSON.stringify({
      assembly_id: "asm_123",
      ok: "ASSEMBLY_COMPLETED",
    })
    const completeToken = vi.fn(async () => ({ success: true }))

    const missingSigRequest = new Request(
      "https://app.example.com/api/webhooks/transloadit?tokenId=waitpoint_12345678",
      {
        method: "POST",
        body: new URLSearchParams({ transloadit: payloadString }),
      }
    )
    const missingSigRes = await handleTransloaditWebhook(missingSigRequest, {
      webhookSecret: secret,
      completeToken,
    })
    expect(missingSigRes.status).toBe(401)
    expect(completeToken).not.toHaveBeenCalled()

    const wrongSig = createHmac("sha256", "wrong-secret")
      .update(payloadString, "utf8")
      .digest("hex")
    const invalidSigRequest = new Request(
      "https://app.example.com/api/webhooks/transloadit?tokenId=waitpoint_12345678",
      {
        method: "POST",
        body: new URLSearchParams({
          transloadit: payloadString,
          signature: `sha256:${wrongSig}`,
        }),
      }
    )
    const invalidSigRes = await handleTransloaditWebhook(invalidSigRequest, {
      webhookSecret: secret,
      completeToken,
    })
    expect(invalidSigRes.status).toBe(401)
    expect(completeToken).not.toHaveBeenCalled()
  })

  it("validates tokenId, webhook secret availability, and transloadit JSON before calling completeToken", async () => {
    const secret = "webhook-hmac-secret"
    const completeToken = vi.fn(async () => ({ success: true }))

    const badTokenReq = new Request(
      "https://app.example.com/api/webhooks/transloadit?tokenId=bad!",
      {
        method: "POST",
        body: new URLSearchParams({ transloadit: "{}", signature: "abc" }),
      }
    )
    expect(
      (
        await handleTransloaditWebhook(badTokenReq, {
          webhookSecret: secret,
          completeToken,
        })
      ).status
    ).toBe(400)

    const noSecretReq = new Request(
      "https://app.example.com/api/webhooks/transloadit?tokenId=waitpoint_12345678",
      {
        method: "POST",
        body: new URLSearchParams({ transloadit: "{}", signature: "abc" }),
      }
    )
    expect(
      (
        await handleTransloaditWebhook(noSecretReq, {
          webhookSecret: "",
          completeToken,
        })
      ).status
    ).toBe(503)

    const badJsonBody = "not-valid-json"
    const badJsonSig = createHmac("sha256", secret)
      .update(badJsonBody, "utf8")
      .digest("hex")
    const badJsonReq = new Request(
      "https://app.example.com/api/webhooks/transloadit?tokenId=waitpoint_12345678",
      {
        method: "POST",
        body: new URLSearchParams({
          transloadit: badJsonBody,
          signature: `sha256:${badJsonSig}`,
        }),
      }
    )
    expect(
      (
        await handleTransloaditWebhook(badJsonReq, {
          webhookSecret: secret,
          completeToken,
        })
      ).status
    ).toBe(400)
    expect(completeToken).not.toHaveBeenCalled()
  })

  it("completes the waitpoint token once and returns 200 for valid form-urlencoded and multipart payloads", async () => {
    const secret = "webhook-hmac-secret"
    const assemblyPayload: TransloaditAssemblyLike = {
      assembly_id: "asm_456",
      ok: "ASSEMBLY_COMPLETED",
      results: {
        thumbnailed: [
          {
            name: "thumb.png",
            mime: "image/png",
            size: 1024,
          },
        ],
      },
    }
    const payloadString = JSON.stringify(assemblyPayload)
    const hexSig = createHmac("sha256", secret)
      .update(payloadString, "utf8")
      .digest("hex")

    const completeToken = vi.fn(async () => ({ success: true }))

    const urlEncodedReq = new Request(
      "https://app.example.com/api/webhooks/transloadit?tokenId=waitpoint_valid_123",
      {
        method: "POST",
        body: new URLSearchParams({
          transloadit: payloadString,
          signature: `sha256:${hexSig}`,
        }),
      }
    )
    const urlEncodedRes = await handleTransloaditWebhook(urlEncodedReq, {
      webhookSecret: secret,
      completeToken,
    })
    expect(urlEncodedRes.status).toBe(200)
    expect(completeToken).toHaveBeenCalledTimes(1)
    expect(completeToken).toHaveBeenCalledWith(
      "waitpoint_valid_123",
      assemblyPayload
    )

    const originalEnv = { ...process.env }
    try {
      process.env.TRANSLOADIT_SECRET = secret
      delete process.env.TRANSLOADIT_WEBHOOK_SECRET

      const formData = new FormData()
      formData.set("transloadit", payloadString)
      const multipartReq = new Request(
        "https://app.example.com/api/webhooks/transloadit?token=waitpoint_multipart_1",
        {
          method: "POST",
          headers: {
            "x-transloadit-signature": hexSig,
          },
          body: formData,
        }
      )

      const multipartRes = await handleTransloaditWebhook(multipartReq, {
        completeToken,
      })
      expect(multipartRes.status).toBe(200)
      expect(completeToken).toHaveBeenCalledTimes(2)
      expect(completeToken).toHaveBeenNthCalledWith(
        2,
        "waitpoint_multipart_1",
        assemblyPayload
      )

      const sha1Sig = createHmac("sha1", secret)
        .update(payloadString, "utf8")
        .digest("hex")
      const headerSigReq = new Request(
        "https://app.example.com/api/webhooks/transloadit?tokenId=waitpoint_header_1",
        {
          method: "POST",
          headers: {
            "Transloadit-Signature": `sha1:${sha1Sig}`,
          },
          body: new URLSearchParams({ transloadit: payloadString }),
        }
      )
      const headerSigRes = await handleTransloaditWebhook(headerSigReq, {
        completeToken,
      })
      expect(headerSigRes.status).toBe(200)
      expect(completeToken).toHaveBeenCalledTimes(3)
    } finally {
      process.env = originalEnv
    }
  })

  it("treats already-completed waitpoint callbacks as idempotent 200 and returns 500 on unexpected errors", async () => {
    const secret = "webhook-hmac-secret"
    const payloadString = JSON.stringify({
      assembly_id: "asm_dup",
      ok: "ASSEMBLY_COMPLETED",
    })
    const hexSig = createHmac("sha256", secret)
      .update(payloadString, "utf8")
      .digest("hex")

    const dupRequest = () =>
      new Request(
        "https://app.example.com/api/webhooks/transloadit?tokenId=waitpoint_dup_1234",
        {
          method: "POST",
          body: new URLSearchParams({
            transloadit: payloadString,
            signature: hexSig,
          }),
        }
      )

    const alreadyDoneRes = await handleTransloaditWebhook(dupRequest(), {
      webhookSecret: secret,
      completeToken: async () => {
        throw new Error("Waitpoint token already completed")
      },
    })
    expect(alreadyDoneRes.status).toBe(200)

    const unexpectedErrRes = await handleTransloaditWebhook(dupRequest(), {
      webhookSecret: secret,
      completeToken: async () => {
        throw new Error("Trigger API unreachable")
      },
    })
    expect(unexpectedErrRes.status).toBe(500)
  })
})

async function make4x4Image(format: "png" | "jpeg" | "webp" = "png"): Promise<Buffer> {
  const raw = Buffer.alloc(4 * 4 * 4)
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const idx = (y * 4 + x) * 4
      const inCrop = x >= 1 && x <= 2 && y >= 1 && y <= 2
      raw[idx] = inCrop ? 10 : 240
      raw[idx + 1] = inCrop ? 200 : 20
      raw[idx + 2] = inCrop ? 40 : 30
      raw[idx + 3] = 255
    }
  }
  const base = sharp(raw, { raw: { width: 4, height: 4, channels: 4 } })
  if (format === "jpeg") return base.jpeg().toBuffer()
  if (format === "webp") return base.webp().toBuffer()
  return base.png().toBuffer()
}

describe("createSharpAdapter", () => {
  it("reports supports() only for image.crop and image.resize", () => {
    const { storage } = createInMemoryStorage()
    const adapter = createSharpAdapter({ storage })

    expect(adapter.name).toBe("sharp")
    expect(adapter.supports("image.crop")).toBe(true)
    expect(adapter.supports("image.resize")).toBe(true)
    expect(adapter.supports("image.enhance")).toBe(false)
    expect(adapter.supports("image.upscale")).toBe(false)
    expect(adapter.supports("image.bg_remove")).toBe(false)
    expect(adapter.supports("image.face_detect")).toBe(false)
    expect(adapter.supports("video.trim")).toBe(false)
    expect(adapter.supports("video.thumbnail")).toBe(false)
    expect(adapter.supports("audio.transcribe")).toBe(false)
  })

  it("crops a 2x2 region at (1, 1) from a 4x4 PNG and streams valid PNG with zero cost", async () => {
    const { storage, putCalls, buffers, deletedBatches } = createInMemoryStorage()
    const sourcePng = await make4x4Image("png")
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
        provider: input.provider ?? "sharp",
      })
    )

    const adapter = createSharpAdapter({
      storage,
      insertDerivedAsset,
      fetch: async () =>
        new Response(new Uint8Array(sourcePng), {
          status: 200,
          headers: {
            "content-type": "image/png",
            "content-length": String(sourcePng.byteLength),
          },
        }),
      generateId: () => "0194b1a0-0000-7000-8000-000000000501",
    })

    const result = await adapter.process(
      makeMediaRequest({
        operation: { kind: "image.crop", x: 1, y: 1, width: 2, height: 2 },
      })
    )

    const expectedKey =
      "orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000501.png"

    expect(putCalls).toHaveLength(1)
    expect(putCalls[0]!.key).toBe(expectedKey)
    expect(putCalls[0]!.contentType).toBe("image/png")
    expect(putCalls[0]!.body).toBeInstanceOf(ReadableStream)

    const outputBuffer = buffers.get(expectedKey)
    expect(outputBuffer).toBeDefined()
    const outMeta = await sharp(outputBuffer!).metadata()
    expect(outMeta.format).toBe("png")
    expect(outMeta.width).toBe(2)
    expect(outMeta.height).toBe(2)

    const { data: pixels } = await sharp(outputBuffer!)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect(pixels[0]).toBe(10)
    expect(pixels[1]).toBe(200)
    expect(pixels[2]).toBe(40)

    expect(insertDerivedAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "0194b1a0-0000-7000-8000-000000000501",
        orgId: "org_1",
        workflowId: "wf_1",
        bucketKey: expectedKey,
        mimeType: "image/png",
        bytes: outputBuffer!.byteLength,
        width: 2,
        height: 2,
        provider: "sharp",
      })
    )

    expect(result).toEqual({
      asset: {
        id: "0194b1a0-0000-7000-8000-000000000501",
        url: `https://r2.example.test/${expectedKey}?sig=read&ttl=7200`,
        mimeType: "image/png",
        name: "0194b1a0-0000-7000-8000-000000000501.png",
        bytes: outputBuffer!.byteLength,
        width: 2,
        height: 2,
        durationMs: undefined,
        thumbnailUrl: `https://r2.example.test/${expectedKey}?sig=read&ttl=7200`,
      },
      costUsdMicros: 0,
      provider: "sharp",
    })
    expect(deletedBatches).toEqual([])
  })

  it("resizes images and preserves jpeg/webp source formats", async () => {
    const { storage, putCalls, buffers } = createInMemoryStorage()
    const sourcePng = await make4x4Image("png")
    const sourceJpeg = await make4x4Image("jpeg")
    const sourceWebp = await make4x4Image("webp")

    const insertDerivedAsset = vi.fn(async (input) =>
      makeFakeAssetRow({
        id: input.id,
        orgId: input.orgId,
        bucketKey: input.bucketKey,
        filename: input.filename ?? null,
        mimeType: input.mimeType,
        bytes: input.bytes,
        width: input.width ?? null,
        height: input.height ?? null,
        provider: input.provider ?? "sharp",
      })
    )

    const sources: Record<string, { buf: Buffer; mime: string }> = {
      "https://r2.example.test/source.png": { buf: sourcePng, mime: "image/png" },
      "https://r2.example.test/source.jpg": { buf: sourceJpeg, mime: "image/jpeg" },
      "https://r2.example.test/source.webp": { buf: sourceWebp, mime: "image/webp" },
    }

    let counter = 0
    const adapter = createSharpAdapter({
      storage,
      insertDerivedAsset,
      fetch: async (url) => {
        const entry = sources[String(url)]!
        return new Response(new Uint8Array(entry.buf), {
          status: 200,
          headers: { "content-type": entry.mime },
        })
      },
      generateId: () => `0194b1a0-0000-7000-8000-00000000060${++counter}`,
    })

    const pngRes = await adapter.process(
      makeMediaRequest({
        operation: { kind: "image.resize", width: 2, height: 2, fit: "cover" },
      })
    )
    expect(pngRes.costUsdMicros).toBe(0)
    expect(pngRes.provider).toBe("sharp")
    expect(pngRes.asset?.width).toBe(2)
    expect(pngRes.asset?.height).toBe(2)
    expect(pngRes.asset?.mimeType).toBe("image/png")

    const jpegRes = await adapter.process(
      makeMediaRequest({
        asset: {
          id: "asset_jpg",
          url: "https://r2.example.test/source.jpg",
          mimeType: "image/jpeg",
          bytes: sourceJpeg.byteLength,
        },
        operation: { kind: "image.resize", width: 2 },
      })
    )
    expect(jpegRes.asset?.mimeType).toBe("image/jpeg")
    expect(putCalls[1]!.key).toMatch(/\.jpg$/)
    const jpegMeta = await sharp(buffers.get(putCalls[1]!.key)!).metadata()
    expect(jpegMeta.format).toBe("jpeg")
    expect(jpegMeta.width).toBe(2)

    const webpRes = await adapter.process(
      makeMediaRequest({
        asset: {
          id: "asset_webp",
          url: "https://r2.example.test/source.webp",
          mimeType: "image/webp",
          bytes: sourceWebp.byteLength,
        },
        operation: { kind: "image.crop", x: 0, y: 0, width: 3, height: 3 },
      })
    )
    expect(webpRes.asset?.mimeType).toBe("image/webp")
    expect(putCalls[2]!.key).toMatch(/\.webp$/)
    const webpMeta = await sharp(buffers.get(putCalls[2]!.key)!).metadata()
    expect(webpMeta.format).toBe("webp")
    expect(webpMeta.width).toBe(3)
    expect(webpMeta.height).toBe(3)
  })

  it("streams response.body without calling arrayBuffer and converts image.crop to jpeg and webp formats", async () => {
    const { storage, putCalls, buffers } = createInMemoryStorage()
    const sourcePng = await make4x4Image("png")
    const insertDerivedAsset = vi.fn(async (input) =>
      makeFakeAssetRow({
        id: input.id,
        orgId: input.orgId,
        bucketKey: input.bucketKey,
        filename: input.filename ?? null,
        mimeType: input.mimeType,
        bytes: input.bytes,
        width: input.width ?? null,
        height: input.height ?? null,
        provider: input.provider ?? "sharp",
      })
    )

    let idSeq = 0
    const adapter = createSharpAdapter({
      storage,
      insertDerivedAsset,
      fetch: async () => {
        const res = new Response(
          streamFromChunks([
            new Uint8Array(sourcePng.subarray(0, 16)),
            new Uint8Array(sourcePng.subarray(16)),
          ]),
          {
            status: 200,
            headers: { "content-type": "image/png" },
          }
        )
        vi.spyOn(res, "arrayBuffer").mockImplementation(() => {
          throw new Error("arrayBuffer must not be called")
        })
        return res
      },
      generateId: () => `0194b1a0-0000-7000-8000-00000000061${++idSeq}`,
    })

    const jpegCrop = await adapter.process(
      makeMediaRequest({
        operation: {
          kind: "image.crop",
          x: 1,
          y: 1,
          width: 2,
          height: 2,
          format: "jpeg",
        },
      })
    )
    expect(jpegCrop.asset?.mimeType).toBe("image/jpeg")
    expect(putCalls[0]!.key).toMatch(/\.jpg$/)
    expect((await sharp(buffers.get(putCalls[0]!.key)!).metadata()).format).toBe("jpeg")

    const webpCrop = await adapter.process(
      makeMediaRequest({
        operation: {
          kind: "image.crop",
          x: 1,
          y: 1,
          width: 2,
          height: 2,
          format: "webp",
        },
      })
    )
    expect(webpCrop.asset?.mimeType).toBe("image/webp")
    expect(putCalls[1]!.key).toMatch(/\.webp$/)
    expect((await sharp(buffers.get(putCalls[1]!.key)!).metadata()).format).toBe("webp")
  })

  it("rejects out-of-bounds crop rectangles with non-retryable MediaError(invalid_input)", async () => {
    const { storage, putCalls } = createInMemoryStorage()
    const sourcePng = await make4x4Image("png")
    const insertDerivedAsset = vi.fn()

    const adapter = createSharpAdapter({
      storage,
      insertDerivedAsset,
      fetch: async () =>
        new Response(new Uint8Array(sourcePng), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
    })

    for (const op of [
      { kind: "image.crop" as const, x: 3, y: 1, width: 2, height: 2 },
      { kind: "image.crop" as const, x: 0, y: 3, width: 2, height: 2 },
      { kind: "image.crop" as const, x: 0, y: 0, width: 5, height: 4 },
    ]) {
      await expect(
        adapter.process(makeMediaRequest({ operation: op }))
      ).rejects.toMatchObject({
        name: "MediaError",
        code: "invalid_input",
        retryable: false,
      })
    }

    expect(putCalls).toHaveLength(0)
    expect(insertDerivedAsset).not.toHaveBeenCalled()
  })

  it("rejects invalid crop/resize dimensions before fetching and maps HTTP/abort/decode errors", async () => {
    const { storage, putCalls } = createInMemoryStorage()
    const fetchSpy = vi.fn()
    const adapter = createSharpAdapter({
      storage,
      insertDerivedAsset: vi.fn(),
      fetch: fetchSpy,
    })

    for (const operation of [
      { kind: "image.crop" as const, x: -1, y: 0, width: 2, height: 2 },
      { kind: "image.crop" as const, x: 0, y: 0, width: 0, height: 2 },
      { kind: "image.crop" as const, x: 1.5, y: 0, width: 2, height: 2 },
      { kind: "image.crop" as const, x: Number.NaN, y: 0, width: 2, height: 2 },
      { kind: "image.resize" as const },
      { kind: "image.resize" as const, width: 0 },
      { kind: "image.resize" as const, width: 2.5 },
      { kind: "image.resize" as const, height: Number.POSITIVE_INFINITY },
    ]) {
      await expect(
        adapter.process(makeMediaRequest({ operation }))
      ).rejects.toMatchObject({
        name: "MediaError",
        code: "invalid_input",
        retryable: false,
      })
    }
    expect(fetchSpy).not.toHaveBeenCalled()

    const statusCases = [
      { status: 408, retryable: true },
      { status: 429, retryable: true },
      { status: 503, retryable: true },
      { status: 404, retryable: false },
    ]
    for (const item of statusCases) {
      const statusAdapter = createSharpAdapter({
        storage,
        insertDerivedAsset: vi.fn(),
        fetch: async () => new Response("err", { status: item.status }),
      })
      await expect(
        statusAdapter.process(
          makeMediaRequest({ operation: { kind: "image.resize", width: 2 } })
        )
      ).rejects.toMatchObject({
        name: "MediaError",
        code: "upstream",
        retryable: item.retryable,
      })
    }

    const corruptAdapter = createSharpAdapter({
      storage,
      insertDerivedAsset: vi.fn(),
      fetch: async () =>
        new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
    })
    await expect(
      corruptAdapter.process(
        makeMediaRequest({ operation: { kind: "image.resize", width: 2 } })
      )
    ).rejects.toMatchObject({
      name: "MediaError",
      code: "invalid_input",
      retryable: false,
    })

    const controller = new AbortController()
    controller.abort()
    await expect(
      adapter.process(
        makeMediaRequest({
          operation: { kind: "image.resize", width: 2 },
          abortSignal: controller.signal,
        })
      )
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(putCalls).toHaveLength(0)
  })

  it("cleans up the R2 key when insertDerivedAsset or createPresignedReadUrl fails", async () => {
    const sourcePng = await make4x4Image("png")

    const dbFailStorage = createInMemoryStorage()
    const dbFailAdapter = createSharpAdapter({
      storage: dbFailStorage.storage,
      insertDerivedAsset: async () => {
        throw new Error("db write failed")
      },
      fetch: async () =>
        new Response(new Uint8Array(sourcePng), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      generateId: () => "0194b1a0-0000-7000-8000-000000000701",
    })

    await expect(
      dbFailAdapter.process(
        makeMediaRequest({ operation: { kind: "image.crop", x: 0, y: 0, width: 2, height: 2 } })
      )
    ).rejects.toThrow("db write failed")

    expect(dbFailStorage.deletedBatches).toEqual([
      ["orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000701.png"],
    ])

    const presignFailStorage = createInMemoryStorage({ failPresignRead: true })
    const presignFailAdapter = createSharpAdapter({
      storage: presignFailStorage.storage,
      insertDerivedAsset: async (input) =>
        makeFakeAssetRow({
          id: input.id,
          orgId: input.orgId,
          bucketKey: input.bucketKey,
          mimeType: input.mimeType,
          bytes: input.bytes,
        }),
      fetch: async () =>
        new Response(new Uint8Array(sourcePng), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      generateId: () => "0194b1a0-0000-7000-8000-000000000702",
    })

    await expect(
      presignFailAdapter.process(
        makeMediaRequest({ operation: { kind: "image.crop", x: 0, y: 0, width: 2, height: 2 } })
      )
    ).rejects.toThrow("presign read failed")

    expect(presignFailStorage.deletedBatches).toEqual([
      ["orgs/org_1/derived/wf_1/run_1/nr_1/0194b1a0-0000-7000-8000-000000000702.png"],
    ])
  })
})

describe("getMediaProcessor", () => {
  it("throws StorageConfigError when R2 storage is unconfigured and routes defaultOrder to sharp before transloadit", async () => {
    const originalEnv = { ...process.env }
    try {
      delete process.env.R2_ACCOUNT_ID
      delete process.env.R2_S3_ENDPOINT
      delete process.env.R2_BUCKET
      delete process.env.R2_ACCESS_KEY_ID
      delete process.env.R2_SECRET_ACCESS_KEY

      expect(() => getMediaProcessor()).toThrow(StorageConfigError)
    } finally {
      process.env = originalEnv
    }

    const { storage } = createInMemoryStorage()
    const sourcePng = await make4x4Image("png")
    const sharpAdapter = createSharpAdapter({
      storage,
      insertDerivedAsset: async (input) =>
        makeFakeAssetRow({
          id: input.id,
          orgId: input.orgId,
          bucketKey: input.bucketKey,
          mimeType: input.mimeType,
          bytes: input.bytes,
          width: input.width ?? null,
          height: input.height ?? null,
          provider: input.provider ?? "sharp",
        }),
      fetch: async () =>
        new Response(new Uint8Array(sourcePng), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      generateId: () => "0194b1a0-0000-7000-8000-000000000801",
    })
    const { client, calls: transloaditCalls } = makeFakeTransloaditClient(
      async () => ({ assembly_id: "never", ok: "ASSEMBLY_COMPLETED" })
    )
    const transloaditAdapter = createTransloaditAdapter({ client, storage })

    const result = await processMedia(
      makeMediaRequest({
        operation: { kind: "image.crop", x: 0, y: 0, width: 2, height: 2 },
      }),
      {
        adapters: [sharpAdapter, transloaditAdapter],
        routes: config.media.routeOverrides,
        defaultOrder: config.media.defaultOrder,
      }
    )

    expect(result.provider).toBe("sharp")
    expect(result.costUsdMicros).toBe(0)
    expect(transloaditCalls).toHaveLength(0)
  })
})
