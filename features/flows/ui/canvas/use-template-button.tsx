"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { CopyPlus } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { duplicateWorkflowAction } from "@/features/flows/lib/actions"

/**
 * Stands in for Run on a system template.
 *
 * A template belongs to no org, so it cannot be run, saved or traced — runs are
 * keyed by an owning org, and a shared template would otherwise share every
 * tenant's runs with every other. Using one means copying it into the org's own
 * workspace and opening the copy, which is where Run lives.
 */
export function UseTemplateButton({ workflowId }: { workflowId: string }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  return (
    <Button
      size="sm"
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          const result = await duplicateWorkflowAction(workflowId)
          if (!result.ok) {
            toast.add({
              title: "Couldn't copy this template",
              description: result.error,
              type: "error",
            })
            return
          }
          toast.add({
            title: `Copied to your workflows as "${result.data.name}"`,
            type: "success",
          })
          router.push(`/flows/${result.data.id}`)
        })
      }
    >
      {isPending ? (
        <Spinner data-icon="inline-start" />
      ) : (
        <CopyPlus data-icon="inline-start" />
      )}
      {isPending ? "Copying…" : "Use template"}
    </Button>
  )
}
