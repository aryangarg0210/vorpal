import { config } from "@/configs/config"

import { StorageConfigError, type ObjectStoragePort } from "./port"
import { S3CompatibleStorageAdapter } from "./s3-adapter"

let cachedStorage: ObjectStoragePort | null = null

export function getObjectStorage(): ObjectStoragePort {
  if (cachedStorage) return cachedStorage

  const { endpoint, bucket, accessKeyId, secretAccessKey } = config.r2
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new StorageConfigError(
      "R2 object storage is not configured. Set R2_ACCOUNT_ID (or R2_S3_ENDPOINT), R2_BUCKET, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY."
    )
  }

  cachedStorage = new S3CompatibleStorageAdapter({
    endpoint,
    region: "auto",
    bucket,
    accessKeyId,
    secretAccessKey,
  })
  return cachedStorage
}

export * from "./keys"
export * from "./port"
export * from "./validation"
