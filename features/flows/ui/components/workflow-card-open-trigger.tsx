"use client"

import { useTransition, type ReactNode } from "react"

import { openWorkflow } from "@/features/flows/lib/actions"
import { cn } from "@/lib/utils"

type WorkflowCardOpenTriggerProps = {
  workflowId: string
  name: string
  children: ReactNode
}

/**
 * Click target for the card body. `children` is rendered on the server and
 * passed straight through, so only this thin shell ships to the browser.
 *
 * TODO: swap for `<Link href={`/flows/${workflowId}`}>` once the editor route
 * exists — that gets prefetching and middle-click for free.
 */
export function WorkflowCardOpenTrigger({
  workflowId,
  name,
  children,
}: WorkflowCardOpenTriggerProps) {
  const [isPending, startTransition] = useTransition()

  return (
    <button
      type="button"
      aria-label={`Open ${name}`}
      aria-busy={isPending || undefined}
      onClick={() =>
        startTransition(async () => {
          await openWorkflow(workflowId)
        })
      }
      className={cn(
        "block w-full rounded-xl text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        isPending && "opacity-70"
      )}
    >
      {children}
    </button>
  )
}
