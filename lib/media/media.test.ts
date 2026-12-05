import { describe, expect, it, vi } from "vitest"

import type { AssetRow } from "@/lib/storage/asset-repository"
import type { ObjectStoragePort, PutStreamInput } from "@/lib/storage/port"
import { MAX_UPLOAD_BYTES } from "@/lib/storage/validation"

import { ingestExternalMedia } from "./ingest"
import { MediaError } from "./types"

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
