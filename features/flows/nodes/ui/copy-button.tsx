"use client"

import { memo, useCallback, useRef, useState } from "react"
import { Check, Copy } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * Copies a short string, throttled.
 *
 * The throttle is leading-edge: the first click always copies, and clicks
 * inside the window are dropped rather than queued. Trailing-edge would make a
 * held-down button feel broken and then fire once late; queueing would let a
 * spammed button keep writing to the clipboard long after the user stopped.
 */

const THROTTLE_MS = 1_000
const FEEDBACK_MS = 1_200

type CopyButtonProps = {
  value: string
  /** Announced to screen readers and shown as the tooltip. */
  label: string
  className?: string
}

function CopyButtonImpl({ value, label, className }: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  const lastCopyRef = useRef(0)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handleCopy = useCallback(
    async (event: React.MouseEvent) => {
      event.stopPropagation()

      const now = Date.now()
      if (now - lastCopyRef.current < THROTTLE_MS) return
      lastCopyRef.current = now

      // Absent outside a secure context, and rejects if the document is not
      // focused. Neither is worth an error dialog over a copy button.
      if (!navigator.clipboard?.writeText) return

      try {
        await navigator.clipboard.writeText(value)
      } catch {
        return
      }

      setCopied(true)
      if (timeoutRef.current) clearTimeout(timeoutRef.current)
      // No unmount cleanup, and none needed: React has not warned on setting
      // state after unmount since 18 — it is simply ignored — so a stray 1.2s
      // timer costs nothing and an effect here would earn its keep only by
      // silencing a warning that no longer exists.
      timeoutRef.current = setTimeout(() => setCopied(false), FEEDBACK_MS)
    },
    [value]
  )

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={label}
      title={label}
      className={cn(
        "nodrag shrink-0 rounded-sm text-muted-foreground/70 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      {copied ? (
        <Check className="size-3.5 text-emerald-500" />
      ) : (
        <Copy className="size-3.5" />
      )}
    </button>
  )
}

export const CopyButton = memo(CopyButtonImpl)
