export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024
export const MAX_THUMBNAIL_BYTES = 10 * 1024 * 1024
export const DEFAULT_ORG_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024 * 1024

export const PRESIGN_UPLOAD_TTL_SEC = 900
export const PRESIGN_READ_TTL_SEC = 3600
export const WORKFLOW_RUN_READ_TTL_SEC = 7200
export const DEFAULT_DERIVED_ASSET_TTL_MS = 30 * 24 * 60 * 60 * 1000

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const ASSET_CONTENT_PATH_PATTERN =
  /^\/api\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/content$/i

const MIME_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i

// Active web content types can run scripts if ever opened inline in a browser.
const DISALLOWED_MIME_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "application/javascript",
  "text/javascript",
])

export const ALLOWED_THUMBNAIL_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
])

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

export function isSha256Hex(value: unknown): value is string {
  return typeof value === "string" && SHA256_HEX_PATTERN.test(value)
}

export function normalizeMimeType(raw: string): string | null {
  const base = raw.split(";")[0]?.trim().toLowerCase() ?? ""
  if (!MIME_PATTERN.test(base)) return null
  if (DISALLOWED_MIME_TYPES.has(base)) return null
  return base
}

export function isAcceptedMimeType(
  mimeType: string,
  acceptedPrefixes?: readonly string[]
): boolean {
  if (!acceptedPrefixes || acceptedPrefixes.length === 0) return true
  return acceptedPrefixes.some((prefix) => mimeType.startsWith(prefix))
}

export function extensionForMimeType(mimeType: string): string {
  switch (mimeType) {
    case "image/png":
      return "png"
    case "image/jpeg":
      return "jpg"
    case "image/webp":
      return "webp"
    case "image/gif":
      return "gif"
    case "image/avif":
      return "avif"
    case "video/mp4":
      return "mp4"
    case "video/webm":
      return "webm"
    case "audio/mpeg":
      return "mp3"
    case "audio/wav":
      return "wav"
    case "application/pdf":
      return "pdf"
    default: {
      const sub = mimeType.split("/")[1]?.replace(/[^a-z0-9]/g, "")
      return sub || "bin"
    }
  }
}

export function assetContentPath(assetId: string): string {
  return `/api/assets/${assetId}/content`
}

export function parseAssetContentPath(value: string): string | null {
  const match = ASSET_CONTENT_PATH_PATTERN.exec(value)
  return match ? match[1] : null
}
