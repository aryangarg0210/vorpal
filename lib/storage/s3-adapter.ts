import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ServiceException,
} from "@aws-sdk/client-s3"
import { Upload } from "@aws-sdk/lib-storage"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { NodeHttpHandler } from "@smithy/node-http-handler"

import {
  StorageObjectError,
  type ObjectStoragePort,
  type PresignedReadInput,
  type PresignedUploadInput,
  type PresignedUploadResult,
  type PutStreamInput,
  type StoredObjectHead,
} from "./port"

const DELETE_BATCH_LIMIT = 1_000
const MULTIPART_PART_SIZE_BYTES = 5 * 1024 * 1024

export type S3CompatibleAdapterOptions = {
  endpoint: string
  region?: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  forcePathStyle?: boolean
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false
  const err = error as Partial<S3ServiceException>
  return (
    err.$metadata?.httpStatusCode === 404 ||
    err.name === "NotFound" ||
    err.name === "NoSuchKey"
  )
}

export class S3CompatibleStorageAdapter implements ObjectStoragePort {
  private readonly client: S3Client
  private readonly bucket: string

  constructor(options: S3CompatibleAdapterOptions) {
    this.bucket = options.bucket
    this.client = new S3Client({
      region: options.region ?? "auto",
      endpoint: options.endpoint,
      forcePathStyle: options.forcePathStyle,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
      // R2 rejects SDK v3's default CRC32 checksum headers on presigned requests.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      maxAttempts: 3,
      requestHandler: new NodeHttpHandler({
        connectionTimeout: 3_000,
        socketTimeout: 30_000,
        httpsAgent: { maxSockets: 50 },
      }),
    })
  }

  async createPresignedUpload(
    input: PresignedUploadInput
  ): Promise<PresignedUploadResult> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ContentType: input.contentType,
    })

    const url = await getSignedUrl(this.client, command, {
      expiresIn: input.expiresInSec,
      signableHeaders: new Set(["content-type"]),
    })

    return {
      url,
      headers: { "Content-Type": input.contentType },
      expiresInSec: input.expiresInSec,
    }
  }

  async createPresignedReadUrl(input: PresignedReadInput): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ...(input.responseContentDisposition
        ? { ResponseContentDisposition: input.responseContentDisposition }
        : {}),
      ...(input.responseContentType
        ? { ResponseContentType: input.responseContentType }
        : {}),
    })

    return getSignedUrl(this.client, command, {
      expiresIn: input.expiresInSec,
    })
  }

  async putStream(input: PutStreamInput): Promise<{ etag?: string }> {
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: input.key,
        Body: input.body as never,
        ContentType: input.contentType,
        ...(input.contentLength !== undefined
          ? { ContentLength: input.contentLength }
          : {}),
      },
      queueSize: 4,
      partSize: MULTIPART_PART_SIZE_BYTES,
      leavePartsOnError: false,
    })

    const onAbort = () => {
      void upload.abort()
    }
    input.abortSignal?.addEventListener("abort", onAbort, { once: true })

    try {
      const result = await upload.done()
      return { etag: result.ETag }
    } finally {
      input.abortSignal?.removeEventListener("abort", onAbort)
    }
  }

  async headObject(key: string): Promise<StoredObjectHead | null> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key })
      )
      return {
        bytes: result.ContentLength ?? 0,
        contentType: result.ContentType,
        etag: result.ETag,
      }
    } catch (error) {
      if (isNotFoundError(error)) return null
      throw new StorageObjectError(
        "upstream",
        error instanceof Error ? error.message : "Failed to inspect object."
      )
    }
  }

  async deleteObjects(keys: readonly string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += DELETE_BATCH_LIMIT) {
      const batch = keys.slice(i, i + DELETE_BATCH_LIMIT)
      if (batch.length === 0) continue

      const response = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: {
            Objects: batch.map((Key) => ({ Key })),
            Quiet: true,
          },
        })
      )

      if (response.Errors && response.Errors.length > 0) {
        const first = response.Errors[0]
        throw new StorageObjectError(
          "upstream",
          `Failed to delete object "${first.Key ?? ""}": ${first.Message ?? first.Code ?? "unknown error"}`
        )
      }
    }
  }
}
