"use client"

import { memo } from "react"
import { Upload, X } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  acceptedMimePrefixes,
  PORT_TYPES,
  type AssetRef,
  type PortValue,
} from "../../registries"
import { Icon } from "../icons"
import type { ControlProps } from "./types"

/**
 * Drop zone plus a strip of what has been attached.
 *
 * Uploading is not wired up yet — the button is inert on purpose. The strip is
 * built now regardless, because how twenty attachments lay out is a layout
 * decision, and discovering it after the upload pipeline lands means changing
 * both at once.
 */

/** Structural check: an asset is a pointer, so a URL and a type are the floor. */
function isAssetRef(value: unknown): value is AssetRef {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AssetRef).url === "string" &&
    typeof (value as AssetRef).mimeType === "string"
  )
}

function toAssets(value: PortValue | undefined): AssetRef[] {
  // Widened to `unknown[]` first because `PortValue`'s array branch narrows to a
  // *union* of array types, and `filter`'s type-guard overload does not resolve
  // against a union receiver — it falls back to returning the element union.
  if (Array.isArray(value)) return (value as unknown[]).filter(isAssetRef)
  return isAssetRef(value) ? [value] : []
}

function UploadControlImpl({
  id,
  control,
  types,
  value,
  disabled,
  onChange,
}: ControlProps) {
  const assets = toAssets(value)
  const label = control.placeholder ?? "Upload File"

  const remove = (assetId: string) => {
    const next = assets.filter((asset) => asset.id !== assetId)
    // A list port keeps its array shape even when emptied; a single-value port
    // clears to null so the downstream "is it set?" check stays honest.
    onChange(Array.isArray(value) ? next : (next[0] ?? null), { commit: true })
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        id={id}
        type="button"
        // Inert until the upload pipeline lands. `accept` is derived from the
        // port's declared types rather than restated, so narrowing a type in
        // the registry narrows every uploader that speaks it.
        disabled
        data-accept={acceptedMimePrefixes(types).join(",")}
        onPointerDown={(event) => event.stopPropagation()}
        className={cn(
          "nodrag flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-input bg-transparent text-xs text-muted-foreground transition-colors",
          "disabled:cursor-not-allowed",
          !disabled && "hover:border-ring hover:text-foreground"
        )}
      >
        <Upload className="size-3.5" />
        {label}
      </button>

      {assets.length > 0 ? (
        // `nowheel` or scrolling the strip zooms the canvas; `nopan` or dragging
        // it pans the canvas. Both are React Flow escape hatches and both are
        // required — they guard different gestures.
        <div className="nodrag nowheel nopan -mx-0.5 flex gap-2 overflow-x-auto px-0.5 pb-1">
          {assets.map((asset) => (
            <div
              key={asset.id}
              className="group relative size-14 shrink-0 overflow-hidden rounded-md border border-border bg-muted"
              title={asset.name ?? asset.mimeType}
            >
              {asset.thumbnailUrl ? (
                // The poster, never the original: a strip of twenty videos
                // should cost kilobytes, which is what `thumbnailUrl` is for.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={asset.thumbnailUrl}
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
          ))}
        </div>
      ) : null}
    </div>
  )
}

export const UploadControl = memo(UploadControlImpl)
