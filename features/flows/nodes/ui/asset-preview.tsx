"use client"

import { useState } from "react"
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Maximize2,
  X,
} from "lucide-react"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { isAssetRef, type AssetRef } from "../registries"
import { Icon } from "./icons"

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function extractAssetRefs(value: unknown): AssetRef[] {
  if (isAssetRef(value)) return [value]
  if (!Array.isArray(value)) return []

  const refs: AssetRef[] = []
  for (const item of value) {
    if (isAssetRef(item)) {
      refs.push(item)
    } else if (Array.isArray(item)) {
      for (const nested of item) {
        if (isAssetRef(nested)) refs.push(nested)
      }
    }
  }
  return refs
}

export function formatAssetBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function stopPropagation(event: { stopPropagation: () => void }) {
  event.stopPropagation()
}

function contentFallbackUrl(asset: AssetRef): string | undefined {
  if (!asset.id || !UUID_REGEX.test(asset.id)) return undefined
  return `/api/assets/${asset.id}/content`
}

function downloadAssetUrl(asset: AssetRef): string {
  const fallback = contentFallbackUrl(asset)
  return fallback ? `${fallback}?download=1` : asset.url
}

function formatMetaLine(asset: AssetRef): string {
  const parts: string[] = []
  if (asset.width && asset.height) {
    parts.push(`${asset.width}x${asset.height}`)
  }
  if (asset.bytes !== undefined && asset.bytes > 0) {
    parts.push(formatAssetBytes(asset.bytes))
  }
  return parts.join(" · ")
}

type AssetImageProps = {
  asset: AssetRef
  preferFull?: boolean
  className?: string
  fallbackIconName?: string
  draggable?: boolean
  onDimensions?: (width: number, height: number) => void
}

export function AssetImage({
  asset,
  preferFull = false,
  className,
  fallbackIconName,
  draggable,
  onDimensions,
}: AssetImageProps) {
  const primary = preferFull
    ? asset.url
    : (asset.thumbnailUrl ??
      (asset.mimeType.startsWith("image/") ? asset.url : undefined))
  const fallback = contentFallbackUrl(asset)
  const [fallbackFor, setFallbackFor] = useState<string | null>(null)
  const [failedFor, setFailedFor] = useState<string | null>(null)

  const src =
    primary && failedFor === primary
      ? undefined
      : primary && fallbackFor === primary
        ? fallback
        : primary

  if (!src) {
    return (
      <div className="grid size-full place-items-center text-muted-foreground">
        <Icon name={fallbackIconName ?? "image"} className="size-4" />
      </div>
    )
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={asset.name ?? ""}
      draggable={draggable}
      className={className}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget
        if (naturalWidth > 0 && naturalHeight > 0) {
          onDimensions?.(naturalWidth, naturalHeight)
        }
      }}
      onError={() => {
        if (primary && fallback && src !== fallback) {
          setFallbackFor(primary)
          return
        }
        if (primary) setFailedFor(primary)
      }}
    />
  )
}

type AssetPreviewProps = {
  assets: readonly AssetRef[]
  onRemove?: (assetId: string) => void
  fallbackIconName?: string
  className?: string
}

export function AssetPreview({
  assets,
  onRemove,
  fallbackIconName,
  className,
}: AssetPreviewProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)

  if (assets.length === 0) return null

  const safeIndex =
    activeIndex !== null ? Math.min(activeIndex, assets.length - 1) : null
  const activeAsset = safeIndex !== null ? (assets[safeIndex] ?? null) : null
  const single = assets.length === 1 ? assets[0] : null
  const singleIsImage = Boolean(
    single && (single.mimeType.startsWith("image/") || single.thumbnailUrl)
  )

  return (
    <>
      {single && singleIsImage ? (
        <div
          className={cn(
            "group nodrag relative overflow-hidden rounded-md border border-border bg-muted/50",
            className
          )}
          onPointerDown={stopPropagation}
        >
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              setActiveIndex(0)
            }}
            className="relative flex h-32 w-full items-center justify-center bg-muted/30 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Preview ${single.name ?? "image"}`}
          >
            <AssetImage
              asset={single}
              className="max-h-32 w-full object-contain"
              fallbackIconName={fallbackIconName}
            />
            <span className="absolute right-1.5 bottom-1.5 flex items-center gap-1 rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-medium text-foreground opacity-0 shadow-xs transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
              <Maximize2 className="size-2.5" />
              Preview
            </span>
          </button>

          {(single.name || formatMetaLine(single)) && (
            <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-background/60 px-2 py-1 text-[10px] text-muted-foreground">
              <span className="min-w-0 truncate">{single.name ?? "Image"}</span>
              {formatMetaLine(single) ? (
                <span className="shrink-0 tabular-nums">
                  {formatMetaLine(single)}
                </span>
              ) : null}
            </div>
          )}

          {onRemove ? (
            <button
              type="button"
              aria-label={`Remove ${single.name ?? "attachment"}`}
              onClick={(event) => {
                event.stopPropagation()
                onRemove(single.id)
              }}
              onPointerDown={stopPropagation}
              className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-background/90 text-muted-foreground opacity-0 shadow-xs transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
      ) : (
        <div
          className={cn(
            "nodrag nowheel nopan grid grid-cols-3 gap-1.5",
            assets.length === 1 && "grid-cols-1",
            className
          )}
          onPointerDown={stopPropagation}
        >
          {assets.map((asset, index) => {
            const isImage =
              asset.mimeType.startsWith("image/") || Boolean(asset.thumbnailUrl)

            if (!isImage) {
              return (
                <div
                  key={asset.id}
                  className="group relative flex items-center gap-2 rounded-md border border-border bg-muted/50 px-2 py-1.5 text-xs"
                  title={asset.name ?? asset.mimeType}
                >
                  <Icon
                    name={fallbackIconName ?? "file"}
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-foreground">
                      {asset.name ?? asset.mimeType}
                    </div>
                    {formatMetaLine(asset) ? (
                      <div className="text-[10px] text-muted-foreground">
                        {formatMetaLine(asset)}
                      </div>
                    ) : null}
                  </div>
                  <a
                    href={downloadAssetUrl(asset)}
                    target="_blank"
                    rel="noreferrer"
                    onClick={stopPropagation}
                    aria-label={`Download ${asset.name ?? "file"}`}
                    className="shrink-0 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
                  >
                    <Download className="size-3.5" />
                  </a>
                  {onRemove ? (
                    <button
                      type="button"
                      aria-label={`Remove ${asset.name ?? "attachment"}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        onRemove(asset.id)
                      }}
                      className="shrink-0 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  ) : null}
                </div>
              )
            }

            return (
              <div
                key={asset.id}
                className="group relative aspect-square overflow-hidden rounded-md border border-border bg-muted"
                title={asset.name ?? asset.mimeType}
              >
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    setActiveIndex(index)
                  }}
                  aria-label={`Preview ${asset.name ?? `image ${index + 1}`}`}
                  className="size-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <AssetImage
                    asset={asset}
                    className="size-full object-cover transition-transform duration-150 group-hover:scale-105"
                    fallbackIconName={fallbackIconName}
                  />
                </button>

                {onRemove ? (
                  <button
                    type="button"
                    aria-label={`Remove ${asset.name ?? "attachment"}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      onRemove(asset.id)
                    }}
                    onPointerDown={stopPropagation}
                    className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-background/90 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100"
                  >
                    <X className="size-2.5" />
                  </button>
                ) : null}
              </div>
            )
          })}
        </div>
      )}

      <Dialog
        open={activeAsset !== null}
        onOpenChange={(open) => {
          if (!open) setActiveIndex(null)
        }}
      >
        <DialogContent
          className="flex max-h-[88vh] flex-col gap-3 sm:max-w-3xl"
          onClick={stopPropagation}
          onKeyDown={stopPropagation}
          onPointerDown={stopPropagation}
        >
          <DialogHeader>
            <DialogTitle className="truncate pr-6">
              {activeAsset?.name ?? "Asset Preview"}
            </DialogTitle>
            <DialogDescription>
              {activeAsset
                ? [activeAsset.mimeType, formatMetaLine(activeAsset)]
                    .filter(Boolean)
                    .join(" · ")
                : ""}
            </DialogDescription>
          </DialogHeader>

          {activeAsset ? (
            <>
              <div className="relative flex min-h-48 flex-1 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40 p-2">
                <AssetImage
                  asset={activeAsset}
                  preferFull
                  className="max-h-[65vh] max-w-full rounded object-contain"
                  fallbackIconName={fallbackIconName}
                />

                {assets.length > 1 && safeIndex !== null ? (
                  <>
                    <button
                      type="button"
                      aria-label="Previous image"
                      onClick={() =>
                        setActiveIndex(
                          (safeIndex - 1 + assets.length) % assets.length
                        )
                      }
                      className="absolute left-2 grid size-8 place-items-center rounded-full border border-border bg-background/90 text-foreground shadow-sm hover:bg-background"
                    >
                      <ChevronLeft className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next image"
                      onClick={() =>
                        setActiveIndex((safeIndex + 1) % assets.length)
                      }
                      className="absolute right-2 grid size-8 place-items-center rounded-full border border-border bg-background/90 text-foreground shadow-sm hover:bg-background"
                    >
                      <ChevronRight className="size-4" />
                    </button>
                  </>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {assets.length > 1 && safeIndex !== null
                    ? `${safeIndex + 1} of ${assets.length}`
                    : activeAsset.mimeType}
                </span>
                <a
                  href={downloadAssetUrl(activeAsset)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 font-medium text-foreground hover:bg-muted"
                >
                  <Download className="size-3.5" />
                  Download
                </a>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}
