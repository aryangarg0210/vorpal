const SAFE_SEGMENT = /[^a-zA-Z0-9._-]/g
const MAX_FILENAME_LENGTH = 120

function sanitizeSegment(value: string): string {
  return value.replace(SAFE_SEGMENT, "_").replace(/^_+|_+$/g, "") || "default"
}

export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file"
  const cleaned = base.replace(SAFE_SEGMENT, "_").replace(/^\.+/, "")
  if (!cleaned) return "file"
  if (cleaned.length <= MAX_FILENAME_LENGTH) return cleaned

  const dot = cleaned.lastIndexOf(".")
  if (dot > 0 && cleaned.length - dot <= 16) {
    const ext = cleaned.slice(dot)
    return `${cleaned.slice(0, MAX_FILENAME_LENGTH - ext.length)}${ext}`
  }
  return cleaned.slice(0, MAX_FILENAME_LENGTH)
}

export function buildUploadKey(input: {
  orgId: string
  assetId: string
  filename: string
  now?: Date
}): string {
  const date = input.now ?? new Date()
  const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
  return `orgs/${sanitizeSegment(input.orgId)}/uploads/${month}/${input.assetId}/${sanitizeFilename(input.filename)}`
}

export function buildDerivedKey(input: {
  orgId: string
  workflowId: string
  runId: string
  nodeRunId: string
  assetId: string
  extension: string
}): string {
  const ext = sanitizeSegment(input.extension.replace(/^\./, "")) || "bin"
  return `orgs/${sanitizeSegment(input.orgId)}/derived/${sanitizeSegment(input.workflowId)}/${sanitizeSegment(input.runId)}/${sanitizeSegment(input.nodeRunId)}/${input.assetId}.${ext}`
}

export function buildThumbnailKey(input: {
  orgId: string
  workflowId: string
  assetId: string
  extension: string
}): string {
  const ext = sanitizeSegment(input.extension.replace(/^\./, "")) || "png"
  return `orgs/${sanitizeSegment(input.orgId)}/thumbnails/${sanitizeSegment(input.workflowId)}/${input.assetId}.${ext}`
}
