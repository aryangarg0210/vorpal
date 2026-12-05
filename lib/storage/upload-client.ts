"use client"

import type { AssetRef } from "@/features/flows/nodes/registries"

const MAX_CLIENT_HASH_BYTES = 50 * 1024 * 1024

export type UploadAssetOptions = {
  source?: "upload" | "thumbnail"
  workflowId?: string
  acceptedPrefixes?: readonly string[]
  onProgress?: (percent: number) => void
  signal?: AbortSignal
}

type PresignResponse =
  | { deduplicated: true; asset: AssetRef }
  | {
      deduplicated: false
      assetId: string
      uploadUrl: string
      headers: Record<string, string>
    }

async function computeSha256Hex(file: File): Promise<string | undefined> {
  if (file.size > MAX_CLIENT_HASH_BYTES || !globalThis.crypto?.subtle) {
    return undefined
  }
  const buffer = await file.arrayBuffer()
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

async function readImageDimensions(
  file: File
): Promise<{ width: number; height: number } | undefined> {
  if (!file.type.startsWith("image/") || typeof createImageBitmap !== "function") {
    return undefined
  }
  try {
    const bitmap = await createImageBitmap(file)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return size.width > 0 && size.height > 0 ? size : undefined
  } catch {
    return undefined
  }
}

function uploadWithXhr(input: {
  url: string
  headers: Record<string, string>
  file: File
  onProgress?: (percent: number) => void
  signal?: AbortSignal
}): Promise<void> {
  return new Promise((resolve, reject) => {
    if (input.signal?.aborted) {
      reject(new DOMException("Upload canceled.", "AbortError"))
      return
    }

    const xhr = new XMLHttpRequest()
    const onAbort = () => xhr.abort()
    input.signal?.addEventListener("abort", onAbort, { once: true })

    const cleanup = () => {
      input.signal?.removeEventListener("abort", onAbort)
    }

    xhr.upload.addEventListener("progress", (event) => {
      if (!event.lengthComputable || event.total <= 0) return
      const pct = Math.min(99, Math.round((event.loaded / event.total) * 100))
      input.onProgress?.(pct)
    })

    xhr.addEventListener("load", () => {
      cleanup()
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve()
      } else {
        reject(new Error(`Upload failed (${xhr.status}).`))
      }
    })

    xhr.addEventListener("error", () => {
      cleanup()
      reject(new Error("Network error while uploading file."))
    })

    xhr.addEventListener("abort", () => {
      cleanup()
      reject(new DOMException("Upload canceled.", "AbortError"))
    })

    xhr.open("PUT", input.url)
    for (const [key, value] of Object.entries(input.headers)) {
      xhr.setRequestHeader(key, value)
    }
    xhr.send(input.file)
  })
}

async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body.error === "string" && body.error.length > 0) {
      return body.error
    }
  } catch {
    // Non-JSON error body; use fallback.
  }
  return fallback
}

export async function uploadAssetFile(
  file: File,
  options: UploadAssetOptions = {}
): Promise<AssetRef> {
  const mimeType = file.type || "application/octet-stream"
  const sha256 = await computeSha256Hex(file)

  const presignRes = await fetch("/api/assets/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: options.signal,
    body: JSON.stringify({
      filename: file.name || "file",
      mimeType,
      bytes: file.size,
      sha256,
      source: options.source,
      workflowId: options.workflowId,
      acceptedPrefixes: options.acceptedPrefixes,
    }),
  })

  if (!presignRes.ok) {
    throw new Error(await readApiError(presignRes, "Could not start upload."))
  }

  const presign = (await presignRes.json()) as PresignResponse
  if (presign.deduplicated) {
    options.onProgress?.(100)
    return presign.asset
  }

  await uploadWithXhr({
    url: presign.uploadUrl,
    headers: presign.headers,
    file,
    onProgress: options.onProgress,
    signal: options.signal,
  })

  const dimensions = await readImageDimensions(file)

  const completeRes = await fetch(
    `/api/assets/${encodeURIComponent(presign.assetId)}/complete`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: options.signal,
      body: JSON.stringify(dimensions ?? {}),
    }
  )

  if (!completeRes.ok) {
    throw new Error(
      await readApiError(completeRes, "Could not finalize upload.")
    )
  }

  const completed = (await completeRes.json()) as { asset: AssetRef }
  options.onProgress?.(100)
  return completed.asset
}
