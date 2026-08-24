"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { Plus } from "lucide-react"

import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { createWorkflowAction } from "@/features/flows/lib/actions"

export function CreateWorkflowButton() {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  const create = () => {
    startTransition(async () => {
      const result = await createWorkflowAction()
      if (!result.ok) {
        toast.add({
          title: "Couldn't create workflow",
          description: result.error,
          type: "error",
        })
        return
      }
      router.push(`/flows/${result.data.id}`)
    })
  }

  return (
    <Button
      size="icon"
      onClick={create}
      disabled={isPending}
      aria-label="New workflow"
    >
      <Plus />
    </Button>
  )
}
