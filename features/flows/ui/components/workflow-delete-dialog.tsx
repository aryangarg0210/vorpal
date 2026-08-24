"use client"

import { useTransition } from "react"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { toast } from "@/components/ui/toast"
import { deleteWorkflowAction } from "@/features/flows/lib/actions"
import type { WorkflowSummary } from "@/features/flows/lib/types"

/** Deletes are permanent — there is no trash to restore from — so they confirm. */
export function WorkflowDeleteDialog({
  workflow,
  open,
  onOpenChange,
}: {
  workflow: WorkflowSummary
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [isPending, startTransition] = useTransition()

  const confirm = () => {
    startTransition(async () => {
      const result = await deleteWorkflowAction(workflow.id)
      if (!result.ok) {
        toast.add({
          title: "Couldn't delete workflow",
          description: result.error,
          type: "error",
        })
        return
      }
      onOpenChange(false)
    })
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {workflow.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            This permanently deletes the workflow and its graph for everyone in
            your organization. It cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={isPending}
            // A plain button, not a Close — the dialog stays up while the
            // action runs, so the pending state shows and a failure has
            // somewhere to report back to.
            onClick={confirm}
          >
            {isPending ? "Deleting..." : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
