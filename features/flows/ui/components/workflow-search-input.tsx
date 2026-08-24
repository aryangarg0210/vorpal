"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Search } from "lucide-react"

import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"

const DEBOUNCE_MS = 250

/**
 * Search is a URL parameter, not client state: the filter runs in SQL against
 * the org's index rather than over a page of rows the browser happens to hold,
 * and the result is shareable and survives a reload.
 */
export function WorkflowSearchInput({ value }: { value: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const [draft, setDraft] = useState(value)
  const [isPending, startTransition] = useTransition()
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const onChange = (next: string) => {
    setDraft(next)
    clearTimeout(timerRef.current)

    timerRef.current = setTimeout(() => {
      const params = new URLSearchParams()
      if (next.trim()) params.set("q", next.trim())
      const query = params.toString()

      // `replace`, not `push`: each keystroke should not be a history entry.
      startTransition(() => {
        router.replace(query ? `${pathname}?${query}` : pathname, {
          scroll: false,
        })
      })
    }, DEBOUNCE_MS)
  }

  return (
    <div className="relative w-full max-w-xs">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={draft}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search workflows..."
        aria-label="Search workflows"
        className="pl-8"
      />
      {isPending ? (
        <Spinner className="absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      ) : null}
    </div>
  )
}
