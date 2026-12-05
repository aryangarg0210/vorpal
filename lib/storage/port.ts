export type PresignedUploadInput = {
  key: string
  contentType: string
  contentLength: number
  expiresInSec: number
}

export type PresignedUploadResult = {
  url: string
  headers: Record<string, string>
  expiresInSec: number
}

export type PresignedReadInput = {
  key: string
  expiresInSec: number
  responseContentDisposition?: string
  responseContentType?: string
}

export type PutStreamInput = {
  key: string
  body: ReadableStream<Uint8Array> | NodeJS.ReadableStream | Uint8Array
  contentType: string
  contentLength?: number
  abortSignal?: AbortSignal
}

export type StoredObjectHead = {
  bytes: number
  contentType?: string
  etag?: string
}

export interface ObjectStoragePort {
  createPresignedUpload(input: PresignedUploadInput): Promise<PresignedUploadResult>
  createPresignedReadUrl(input: PresignedReadInput): Promise<string>
  putStream(input: PutStreamInput): Promise<{ etag?: string }>
  headObject(key: string): Promise<StoredObjectHead | null>
  deleteObjects(keys: readonly string[]): Promise<void>
}

export class StorageConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StorageConfigError"
  }
}

export class StorageObjectError extends Error {
  constructor(
    readonly code: "not_found" | "upstream",
    message: string
  ) {
    super(message)
    this.name = "StorageObjectError"
  }
}
