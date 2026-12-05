"use client"

import { memo, useEffect, useRef, useState } from "react"
import { Loader2, Upload } from "lucide-react"

import { toast } from "@/components/ui/toast"
import { uploadAssetFile } from "@/lib/storage/upload-client"
import { cn } from "@/lib/utils"
import {
  acceptedMimePrefixes,
  PORT_TYPES,
  type AssetRef,
  type PortValue,
} from "../../registries"
import { AssetPreview, extractAssetRefs } from "../asset-preview"
import type { ControlProps } from "./types"

function toAssets(value: PortValue | undefined): AssetRef[] {
  return extractAssetRefs(value)
}

function toAcceptAttr(prefixes: readonly string[]): string | undefined {
  if (prefixes.length === 0) return undefined
  return prefixes
    .map((item) => (item.endsWith("/") ? `${item}*` : item))
    .join(",")
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${Math.round(bytes / (1024 * 1024))} MB`
}

function UploadControlImpl({
  id,
  control,
  types,
  arity = "single",
  validation,
  value,
  disabled,
  onChange,
}: ControlProps) {
  const assets = toAssets(value)
  const isList = arity === "list" || Array.isArray(value)
  const label = control.placeholder ?? "Upload File"

  const inputRef = useRef<HTMLInputElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const latestAssetsRef = useRef<AssetRef[]>(assets)

  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState(false)

  useEffect(() => {
    latestAssetsRef.current = assets
  }, [assets])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const acceptedPrefixes =
    control.kind === "upload" && control.accept
      ? control.accept
      : acceptedMimePrefixes(types)
  const maxBytes =
    (control.kind === "upload" ? control.maxBytes : undefined) ??
    validation?.maxBytes
  const maxItems = validation?.maxItems
  const acceptAttr = toAcceptAttr(
    validation?.mimeTypes && validation.mimeTypes.length > 0
      ? validation.mimeTypes
      : acceptedPrefixes
  )

  const interactive = !disabled && !uploading
  const showPreview = control.kind !== "upload" || control.preview !== false

  const commitAssets = (next: AssetRef[]) => {
    latestAssetsRef.current = next
    onChange(isList ? next : (next[0] ?? null), { commit: true })
  }

  const remove = (assetId: string) => {
    commitAssets(latestAssetsRef.current.filter((asset) => asset.id !== assetId))
  }

  const validateFile = (file: File): string | null => {
    if (file.size <= 0) return `${file.name} is empty.`
    if (maxBytes !== undefined && file.size > maxBytes) {
      return `${file.name} exceeds the ${formatBytes(maxBytes)} limit.`
    }
    const mime = file.type || "application/octet-stream"
    if (validation?.mimeTypes && validation.mimeTypes.length > 0) {
      if (!validation.mimeTypes.includes(mime)) {
        return `${file.name} (${mime}) is not an allowed file type.`
      }
    } else if (
      acceptedPrefixes.length > 0 &&
      !acceptedPrefixes.some((prefix) => mime.startsWith(prefix))
    ) {
      return `${file.name} (${mime}) is not accepted here.`
    }
    return null
  }

  const handleFiles = async (fileList: FileList | null) => {
    if (!interactive || !fileList || fileList.length === 0) return

    const picked = isList ? Array.from(fileList) : [fileList[0]!]
    if (
      isList &&
      maxItems !== undefined &&
      latestAssetsRef.current.length + picked.length > maxItems
    ) {
      toast.add({
        title: "Too many files",
        description: `This field accepts at most ${maxItems} items.`,
      })
      return
    }

    for (const file of picked) {
      const error = validateFile(file)
      if (error) {
        toast.add({ title: "Invalid file", description: error })
        return
      }
    }

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setUploading(true)
    setProgress(0)

    try {
      for (let i = 0; i < picked.length; i++) {
        const file = picked[i]!
        const uploaded = await uploadAssetFile(file, {
          source: "upload",
          acceptedPrefixes,
          signal: controller.signal,
          onProgress: (pct) => {
            const overall = Math.round(((i + pct / 100) / picked.length) * 100)
            setProgress(overall)
          },
        })

        const current = latestAssetsRef.current
        const next = isList
          ? [...current.filter((item) => item.id !== uploaded.id), uploaded]
          : [uploaded]
        commitAssets(next)
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return
      }
      toast.add({
        title: "Upload failed",
        description:
          error instanceof Error ? error.message : "Could not upload file.",
      })
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
      }
      setUploading(false)
      setProgress(null)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {disabled ? (
        assets.length === 0 ? (
          <div className="rounded-md border border-dashed border-border/70 bg-muted/30 px-2.5 py-2 text-xs text-muted-foreground/80">
            {control.connectedPlaceholder ?? "Supplied by wired input…"}
          </div>
        ) : null
      ) : (
        <>
          <input
            ref={inputRef}
            type="file"
            className="hidden"
            accept={acceptAttr}
            multiple={isList}
            disabled={!interactive}
            onChange={(event) => {
              void handleFiles(event.target.files)
              event.target.value = ""
            }}
          />

          <button
            id={id}
            type="button"
            disabled={!interactive}
            data-accept={acceptedPrefixes.join(",")}
            onClick={() => inputRef.current?.click()}
            onPointerDown={(event) => event.stopPropagation()}
            onDragOver={(event) => {
              if (!interactive) return
              event.preventDefault()
              event.stopPropagation()
              setDragOver(true)
            }}
            onDragLeave={(event) => {
              event.stopPropagation()
              setDragOver(false)
            }}
            onDrop={(event) => {
              event.preventDefault()
              event.stopPropagation()
              setDragOver(false)
              void handleFiles(event.dataTransfer.files)
            }}
            className={cn(
              "nodrag flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-input bg-transparent text-xs text-muted-foreground transition-colors",
              "disabled:cursor-not-allowed disabled:opacity-60",
              interactive && "hover:border-ring hover:text-foreground",
              dragOver && "border-ring bg-muted/40 text-foreground"
            )}
          >
            {uploading ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                <span>Uploading{progress !== null ? ` ${progress}%` : "…"}</span>
              </>
            ) : (
              <>
                <Upload className="size-3.5" />
                <span>{label}</span>
              </>
            )}
          </button>
        </>
      )}

      {showPreview ? (
        <AssetPreview
          assets={assets}
          onRemove={!disabled ? remove : undefined}
          fallbackIconName={PORT_TYPES[types[0]]?.icon}
        />
      ) : null}
    </div>
  )
}

export const UploadControl = memo(UploadControlImpl)
