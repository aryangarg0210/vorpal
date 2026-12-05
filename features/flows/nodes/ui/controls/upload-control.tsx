"use client"

import { memo, useEffect, useRef, useState } from "react"
import { Loader2, Upload, X } from "lucide-react"

import { toast } from "@/components/ui/toast"
import { uploadAssetFile } from "@/lib/storage/upload-client"
import { cn } from "@/lib/utils"
import {
  acceptedMimePrefixes,
  isAssetRef,
  PORT_TYPES,
  type AssetRef,
  type PortValue,
} from "../../registries"
import { Icon } from "../icons"
import type { ControlProps } from "./types"

function toAssets(value: PortValue | undefined): AssetRef[] {
  if (Array.isArray(value)) return (value as unknown[]).filter(isAssetRef)
  return isAssetRef(value) ? [value] : []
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
  const showUploadButton = !(disabled && assets.length > 0)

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
      {showUploadButton ? (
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
      ) : null}

      {assets.length > 0 ? (
        // `nowheel` and `nopan` prevent React Flow from zooming/panning the canvas.
        <div className="nodrag nowheel nopan -mx-0.5 flex gap-2 overflow-x-auto px-0.5 pb-1">
          {assets.map((asset) => {
            const previewUrl =
              asset.thumbnailUrl ??
              (asset.mimeType.startsWith("image/") ? asset.url : undefined)

            return (
              <div
                key={asset.id}
                className="group relative size-14 shrink-0 overflow-hidden rounded-md border border-border bg-muted"
                title={asset.name ?? asset.mimeType}
              >
                {previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewUrl}
                    alt={asset.name ?? ""}
                    className="size-full object-cover"
                  />
                ) : (
                  <div className="grid size-full place-items-center text-muted-foreground">
                    <Icon name={PORT_TYPES[types[0]]?.icon} className="size-4" />
                  </div>
                )}

                {!disabled ? (
                  <button
                    type="button"
                    aria-label={`Remove ${asset.name ?? "attachment"}`}
                    onClick={() => remove(asset.id)}
                    onPointerDown={(event) => event.stopPropagation()}
                    className="absolute top-0.5 right-0.5 grid size-4 place-items-center rounded-full bg-background/90 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100"
                  >
                    <X className="size-2.5" />
                  </button>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

export const UploadControl = memo(UploadControlImpl)
