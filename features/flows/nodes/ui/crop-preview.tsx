"use client"

import { useEffect, useRef, useState } from "react"
import { RotateCcw } from "lucide-react"

import type { AssetRef } from "../registries"
import { AssetImage } from "./asset-preview"

export type CropRect = {
  x: number
  y: number
  width: number
  height: number
}

type DragMode = "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se"

type ActiveDrag = {
  mode: DragMode
  startClientX: number
  startClientY: number
  boxWidthPx: number
  boxHeightPx: number
  natW: number
  natH: number
  initial: CropRect
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}

function clampCropRect(rect: CropRect, natW: number, natH: number): CropRect {
  const x = clampInt(rect.x, 0, Math.max(0, natW - 1))
  const y = clampInt(rect.y, 0, Math.max(0, natH - 1))
  const width = clampInt(rect.width, 1, Math.max(1, natW - x))
  const height = clampInt(rect.height, 1, Math.max(1, natH - y))
  return { x, y, width, height }
}

function applyDragDelta(
  drag: ActiveDrag,
  clientX: number,
  clientY: number
): CropRect {
  const dx = ((clientX - drag.startClientX) / drag.boxWidthPx) * drag.natW
  const dy = ((clientY - drag.startClientY) / drag.boxHeightPx) * drag.natH
  const { initial, natW, natH, mode } = drag

  if (mode === "move") {
    return {
      x: clampInt(initial.x + dx, 0, Math.max(0, natW - initial.width)),
      y: clampInt(initial.y + dy, 0, Math.max(0, natH - initial.height)),
      width: initial.width,
      height: initial.height,
    }
  }

  let left = initial.x
  let top = initial.y
  let right = initial.x + initial.width
  let bottom = initial.y + initial.height

  if (mode.includes("w")) {
    left = clampInt(initial.x + dx, 0, right - 1)
  }
  if (mode.includes("e")) {
    right = clampInt(initial.x + initial.width + dx, left + 1, natW)
  }
  if (mode.includes("n")) {
    top = clampInt(initial.y + dy, 0, bottom - 1)
  }
  if (mode.includes("s")) {
    bottom = clampInt(initial.y + initial.height + dy, top + 1, natH)
  }

  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  }
}

const HANDLES: { mode: Exclude<DragMode, "move">; className: string }[] = [
  { mode: "nw", className: "-top-1 -left-1 cursor-nwse-resize" },
  { mode: "n", className: "-top-1 left-1/2 -translate-x-1/2 cursor-ns-resize" },
  { mode: "ne", className: "-top-1 -right-1 cursor-nesw-resize" },
  { mode: "e", className: "top-1/2 -right-1 -translate-y-1/2 cursor-ew-resize" },
  { mode: "se", className: "-right-1 -bottom-1 cursor-nwse-resize" },
  { mode: "s", className: "-bottom-1 left-1/2 -translate-x-1/2 cursor-ns-resize" },
  { mode: "sw", className: "-bottom-1 -left-1 cursor-nesw-resize" },
  { mode: "w", className: "top-1/2 -left-1 -translate-y-1/2 cursor-ew-resize" },
]

type ImageCropPreviewProps = {
  asset: AssetRef
  x: number | undefined
  y: number | undefined
  width: number | undefined
  height: number | undefined
  onCommitRect: (rect: CropRect) => void
}

export function ImageCropPreview({
  asset,
  x,
  y,
  width,
  height,
  onCommitRect,
}: ImageCropPreviewProps) {
  const assetKey = `${asset.id}:${asset.url}`
  const frameRef = useRef<HTMLDivElement | null>(null)
  const [measured, setMeasured] = useState<{
    key: string
    w: number
    h: number
  } | null>(null)
  const [dragState, setDragState] = useState<{
    key: string
    rect: CropRect
  } | null>(null)
  const activeDragRef = useRef<ActiveDrag | null>(null)
  const latestRectRef = useRef<CropRect | null>(null)
  const onCommitRef = useRef(onCommitRect)

  useEffect(() => {
    onCommitRef.current = onCommitRect
  }, [onCommitRect])

  const activeMeasured = measured?.key === assetKey ? measured : null
  const natW = activeMeasured?.w ?? asset.width ?? 0
  const natH = activeMeasured?.h ?? asset.height ?? 0
  const hasDimensions = natW > 0 && natH > 0

  const baseRect: CropRect | null = hasDimensions
    ? clampCropRect(
        {
          x: x ?? 0,
          y: y ?? 0,
          width: width ?? natW,
          height: height ?? natH,
        },
        natW,
        natH
      )
    : null

  const activeDragRect = dragState?.key === assetKey ? dragState.rect : null
  const activeRect = activeDragRect ?? baseRect

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const drag = activeDragRef.current
      if (!drag) return
      const next = applyDragDelta(drag, event.clientX, event.clientY)
      latestRectRef.current = next
      setDragState({ key: assetKey, rect: next })
    }

    const finishDrag = () => {
      const drag = activeDragRef.current
      if (!drag) return
      activeDragRef.current = null
      const committed = latestRectRef.current
      latestRectRef.current = null
      setDragState(null)
      if (committed) {
        onCommitRef.current(committed)
      }
    }

    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerup", finishDrag)
    window.addEventListener("pointercancel", finishDrag)
    return () => {
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", finishDrag)
      window.removeEventListener("pointercancel", finishDrag)
    }
  }, [assetKey])

  const startDrag = (
    event: React.PointerEvent,
    mode: DragMode
  ) => {
    event.preventDefault()
    event.stopPropagation()
    if (!hasDimensions || !activeRect || !frameRef.current) return
    const bounds = frameRef.current.getBoundingClientRect()
    if (bounds.width <= 0 || bounds.height <= 0) return

    activeDragRef.current = {
      mode,
      startClientX: event.clientX,
      startClientY: event.clientY,
      boxWidthPx: bounds.width,
      boxHeightPx: bounds.height,
      natW,
      natH,
      initial: activeRect,
    }
    latestRectRef.current = activeRect
    setDragState({ key: assetKey, rect: activeRect })
  }

  return (
    <div
      className="nodrag flex flex-col gap-1.5 px-3 pb-2"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex justify-center overflow-hidden rounded-md border border-border bg-muted/40">
        <div
          ref={frameRef}
          className="relative inline-block max-w-full overflow-hidden select-none"
        >
          <AssetImage
            asset={asset}
            draggable={false}
            className="block max-h-48 max-w-full object-contain select-none"
            onDimensions={(w, h) => {
              setMeasured((prev) =>
                prev?.key === assetKey && prev.w === w && prev.h === h
                  ? prev
                  : { key: assetKey, w, h }
              )
            }}
          />

          {hasDimensions && activeRect ? (
            <div
              role="presentation"
              onPointerDown={(event) => startDrag(event, "move")}
              style={{
                left: `${(activeRect.x / natW) * 100}%`,
                top: `${(activeRect.y / natH) * 100}%`,
                width: `${(activeRect.width / natW) * 100}%`,
                height: `${(activeRect.height / natH) * 100}%`,
                boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.55)",
              }}
              className="absolute cursor-move border border-indigo-400"
            >
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3"
              >
                <div className="border-r border-b border-white/25" />
                <div className="border-r border-b border-white/25" />
                <div className="border-b border-white/25" />
                <div className="border-r border-b border-white/25" />
                <div className="border-r border-b border-white/25" />
                <div className="border-b border-white/25" />
                <div className="border-r border-white/25" />
                <div className="border-r border-white/25" />
                <div />
              </div>
              {HANDLES.map((handle) => (
                <button
                  key={handle.mode}
                  type="button"
                  aria-label={`Resize crop ${handle.mode}`}
                  onPointerDown={(event) => startDrag(event, handle.mode)}
                  className={`absolute size-2.5 rounded-full border border-indigo-500 bg-background shadow-xs ${handle.className}`}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {hasDimensions && activeRect ? (
        <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
          <span className="tabular-nums">
            {activeRect.x}, {activeRect.y} · {activeRect.width}×{activeRect.height} px
          </span>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onCommitRect({ x: 0, y: 0, width: natW, height: natH })
            }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Reset crop to full image"
          >
            <RotateCcw className="size-2.5" />
            Full
          </button>
        </div>
      ) : null}
    </div>
  )
}
