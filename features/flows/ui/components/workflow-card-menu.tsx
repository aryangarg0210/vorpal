"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import {
  Copy,
  Download,
  ExternalLink,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { toast } from "@/components/ui/toast"
import {
  duplicateWorkflowAction,
  exportWorkflowAction,
} from "@/features/flows/lib/actions"
import { downloadJsonFile } from "@/features/flows/lib/download"
import type { WorkflowSummary } from "@/features/flows/lib/types"
import { useRenameActions } from "@/features/flows/stores"
import { cn } from "@/lib/utils"

import { cardActionButtonClassName } from "./card-action-styles"
import { WorkflowDeleteDialog } from "./workflow-delete-dialog"

export function WorkflowCardMenu({
  workflow,
  href,
}: {
  workflow: WorkflowSummary
  href: string
}) {
  const router = useRouter()
  const { startRename } = useRenameActions()
  // System templates are read-only, so they only get Open, Duplicate, Export.
  const editable = !workflow.isSystem
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const [isPending, startTransition] = useTransition()

  const duplicate = () => {
    startTransition(async () => {
      const result = await duplicateWorkflowAction(workflow.id)
      if (!result.ok) {
        toast.add({
          title: "Couldn't duplicate workflow",
          description: result.error,
          type: "error",
        })
        return
      }
      toast.add({ title: `Duplicated as "${result.data.name}"` })
    })
  }

  const exportJson = () => {
    startTransition(async () => {
      const result = await exportWorkflowAction(workflow.id)
      if (!result.ok) {
        toast.add({
          title: "Couldn't export workflow",
          description: result.error,
          type: "error",
        })
        return
      }
      // A Server Action can't hand the browser a download, so it returns the
      // payload and we turn it into one here.
      downloadJsonFile(result.data.fileName, result.data.json)
    })
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Options for ${workflow.name}`}
          aria-busy={isPending || undefined}
          className={cn(cardActionButtonClassName)}
          render={<Button variant="outline" size="icon-sm" />}
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={() => router.push(href)}>
            <ExternalLink />
            Open
          </DropdownMenuItem>
          {editable ? (
            <DropdownMenuItem onClick={() => startRename(workflow.id)}>
              <Pencil />
              Rename
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={duplicate}>
            <Copy />
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem onClick={exportJson}>
            <Download />
            Export JSON
          </DropdownMenuItem>
          {editable ? (
            <DropdownMenuItem
              variant="destructive"
              onClick={() => setIsDeleteOpen(true)}
            >
              <Trash2 />
              Delete
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {editable ? (
        <WorkflowDeleteDialog
          workflow={workflow}
          open={isDeleteOpen}
          onOpenChange={setIsDeleteOpen}
        />
      ) : null}
    </>
  )
}
