"use client"

import { useState } from "react"
import { ChevronRight, FileWarning } from "lucide-react"

import { cn } from "@/lib/utils"
import {
  AssetPreview,
  extractAssetRefs,
} from "@/features/flows/nodes/ui/asset-preview"
import { CopyButton } from "@/features/flows/nodes/ui/copy-button"

import { isTruncatedValue } from "../../history/types"
import { formatBytes } from "./format"

/**
 * A labelled set of port values: a node's outputs, its inputs, a run's input.
 *
 * Text renders as text — an LLM reply is prose, and prose in a JSON string
 * with escaped newlines is unreadable. Anything structured renders as indented
 * JSON. Either way there is a copy button with the raw value.
 */
export function PortValues({
  values,
  labels,
  emptyText,
  codeKeys = false,
}: {
  values: Record<string, unknown> | null | undefined
  labels?: Record<string, string>
  emptyText: string
  /**
   * Render keys as identifiers. A run's own input and output are keyed by the
   * workflow's public field names (`text_field`) — its API signature — which
   * should read as names to call it with, not be prettified into prose.
   */
  codeKeys?: boolean
}) {
  const entries = Object.entries(values ?? {})
  if (entries.length === 0) {
    return <p className="text-xs text-muted-foreground">{emptyText}</p>
  }

  return (
    <dl className="flex flex-col gap-2.5">
      {entries.map(([portId, value]) => (
        <div key={portId} className="flex min-w-0 flex-col gap-1">
          <dt
            className={cn(
              "text-[11px] font-medium text-muted-foreground",
              codeKeys && "w-fit rounded bg-muted px-1 font-mono"
            )}
          >
            {labels?.[portId] ?? portId}
          </dt>
          <dd className="min-w-0">
            <ValueBlock value={value} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Height past which a long value collapses behind "Show more". */
const COLLAPSED_LINES = 12

function ValueBlock({ value }: { value: unknown }) {
  const [expanded, setExpanded] = useState(false)

  if (isTruncatedValue(value)) {
    return (
      <div className="flex items-start gap-2 rounded-md border border-dashed px-2.5 py-2 text-xs text-muted-foreground">
        <FileWarning className="mt-0.5 size-3.5 shrink-0" />
        <span>
          Too large to keep in the run history ({formatBytes(value.bytes)}). The
          full value is only in the run&apos;s logs.
        </span>
      </div>
    )
  }

  const assets = extractAssetRefs(value)
  if (assets.length > 0) {
    return <AssetPreview assets={assets} />
  }

  const isText = typeof value === "string"
  const text = isText ? value : (JSON.stringify(value, null, 2) ?? "null")
  const long = text.split("\n").length > COLLAPSED_LINES || text.length > 900

  return (
    <div className="group/value relative rounded-md border bg-background/60">
      <pre
        className={cn(
          "overflow-x-auto px-2.5 py-2 text-xs leading-relaxed break-words whitespace-pre-wrap",
          isText ? "font-sans" : "font-mono text-[11px]",
          long && !expanded && "max-h-48 overflow-hidden"
        )}
      >
        {text === "" ? (
          <span className="text-muted-foreground italic">Empty</span>
        ) : (
          text
        )}
      </pre>
      {long && !expanded ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 rounded-b-md bg-linear-to-t from-background to-transparent" />
      ) : null}
      <div className="absolute top-1.5 right-1.5 rounded-sm bg-background/90 p-0.5 opacity-0 transition-opacity group-hover/value:opacity-100 focus-within:opacity-100">
        <CopyButton value={text} label="Copy value" />
      </div>
      {long ? (
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          className="relative w-full border-t px-2.5 py-1 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  )
}

/** A titled section that starts open or closed. */
export function Section({
  title,
  defaultOpen = true,
  children,
}: {
  title: string
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex items-center gap-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase hover:text-foreground"
      >
        <ChevronRight
          className={cn("size-3 transition-transform", open && "rotate-90")}
        />
        {title}
      </button>
      {open ? children : null}
    </section>
  )
}
