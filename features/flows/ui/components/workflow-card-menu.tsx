"use client"

import { useTransition } from "react"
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
import {
  deleteWorkflow,
  duplicateWorkflow,
  exportWorkflowJson,
  openWorkflow,
  renameWorkflow,
} from "@/features/flows/lib/actions"
import { cn } from "@/lib/utils"

import { cardActionButtonClassName } from "./card-action-styles"

export function WorkflowCardMenu({ workflowId }: { workflowId: string }) {
  const [isPending, startTransition] = useTransition()

  const run = (action: (id: string) => Promise<void>) => () => {
    startTransition(async () => {
      await action(workflowId)
    })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Workflow options"
        aria-busy={isPending || undefined}
        className={cn(cardActionButtonClassName)}
        render={<Button variant="outline" size="icon-sm" />}
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onClick={run(openWorkflow)}>
          <ExternalLink />
          Open
        </DropdownMenuItem>
        <DropdownMenuItem onClick={run(renameWorkflow)}>
          <Pencil />
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem onClick={run(duplicateWorkflow)}>
          <Copy />
          Duplicate
        </DropdownMenuItem>
        <DropdownMenuItem onClick={run(exportWorkflowJson)}>
          <Download />
          Export JSON
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={run(deleteWorkflow)}>
          <Trash2 />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
