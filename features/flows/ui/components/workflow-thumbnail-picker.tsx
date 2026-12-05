"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowLeft, ImageIcon, ImagePlus, Loader2, Upload } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTrigger,
} from "@/components/ui/popover"
import { toast } from "@/components/ui/toast"
import { setWorkflowThumbnailAction } from "@/features/flows/lib/actions"
import type { AssetRef } from "@/features/flows/nodes/registries"
import { uploadAssetFile } from "@/lib/storage/upload-client"
import { cn } from "@/lib/utils"

import { cardActionButtonClassName } from "./card-action-styles"

const THUMBNAIL_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/avif"
const THUMBNAIL_PREFIXES = ["image/"] as const

export function WorkflowThumbnailPicker({ workflowId }: { workflowId: string }) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<"menu" | "library">("menu")
  const [busy, setBusy] = useState(false)
  const [loadingLibrary, setLoadingLibrary] = useState(false)
  const [libraryAssets, setLibraryAssets] = useState<AssetRef[]>([])

  const inputRef = useRef<HTMLInputElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const applyThumbnail = async (thumbnailUrl: string) => {
    const result = await setWorkflowThumbnailAction(workflowId, thumbnailUrl)
    if (!result.ok) {
      toast.add({
        title: "Could not update thumbnail",
        description: result.error,
      })
      return
    }
    setOpen(false)
    setView("menu")
  }

  const handleUpload = async (file: File | undefined) => {
    if (!file || busy) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setBusy(true)
    try {
      const asset = await uploadAssetFile(file, {
        source: "thumbnail",
        workflowId,
        acceptedPrefixes: THUMBNAIL_PREFIXES,
        signal: controller.signal,
      })
      await applyThumbnail(asset.url)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      toast.add({
        title: "Thumbnail upload failed",
        description:
          error instanceof Error ? error.message : "Could not upload image.",
      })
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setBusy(false)
    }
  }

  const openLibrary = async () => {
    setView("library")
    setLoadingLibrary(true)
    try {
      const res = await fetch("/api/assets?limit=24")
      if (!res.ok) throw new Error("Failed to load assets.")
      const data = (await res.json()) as { assets: AssetRef[] }
      setLibraryAssets(data.assets)
    } catch (error) {
      toast.add({
        title: "Could not load assets",
        description:
          error instanceof Error ? error.message : "Please try again.",
      })
      setView("menu")
    } finally {
      setLoadingLibrary(false)
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setView("menu")
      }}
    >
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        accept={THUMBNAIL_ACCEPT}
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          void handleUpload(file)
        }}
      />

      <PopoverTrigger
        aria-label="Change thumbnail"
        className={cn(cardActionButtonClassName)}
        render={<Button variant="outline" size="icon-sm" />}
      >
        <ImagePlus />
      </PopoverTrigger>

      <PopoverContent align="start" className="w-64">
        {view === "menu" ? (
          <>
            <PopoverDescription>
              Add a file from your device or select one from your library
            </PopoverDescription>
            <div className="flex flex-col gap-2">
              <Button
                variant="outline"
                size="lg"
                disabled={busy}
                onClick={() => void openLibrary()}
              >
                <ImageIcon data-icon="inline-start" />
                Select Asset
              </Button>
              <Button
                size="lg"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
              >
                {busy ? (
                  <Loader2 className="animate-spin" data-icon="inline-start" />
                ) : (
                  <Upload data-icon="inline-start" />
                )}
                {busy ? "Uploading…" : "Upload"}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Back"
                onClick={() => setView("menu")}
              >
                <ArrowLeft className="size-3.5" />
              </Button>
              <span className="text-xs font-medium">Library images</span>
            </div>

            {loadingLibrary ? (
              <div className="grid h-28 place-items-center text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
              </div>
            ) : libraryAssets.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No uploaded images yet.
              </p>
            ) : (
              <div className="grid max-h-48 grid-cols-3 gap-1.5 overflow-y-auto">
                {libraryAssets.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true)
                      void applyThumbnail(asset.url).finally(() =>
                        setBusy(false)
                      )
                    }}
                    className="aspect-square overflow-hidden rounded-md border border-border bg-muted transition-colors hover:border-ring"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={asset.thumbnailUrl ?? asset.url}
                      alt={asset.name ?? ""}
                      className="size-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
