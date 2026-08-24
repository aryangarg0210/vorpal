"use client"

import { useTransition } from "react"
import { ImageIcon, ImagePlus, Upload } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  selectWorkflowThumbnailAsset,
  uploadWorkflowThumbnail,
} from "@/features/flows/lib/actions"
import { cn } from "@/lib/utils"

import { cardActionButtonClassName } from "./card-action-styles"

export function WorkflowThumbnailPicker({
  workflowId,
}: {
  workflowId: string
}) {
  const [isPending, startTransition] = useTransition()

  const run = (action: (id: string) => Promise<void>) => () => {
    startTransition(async () => {
      await action(workflowId)
    })
  }

  return (
    <Popover>
      <PopoverTrigger
        aria-label="Change thumbnail"
        className={cn(cardActionButtonClassName)}
        render={<Button variant="outline" size="icon-sm" />}
      >
        <ImagePlus />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64">
        <PopoverDescription>
          Add a file from your device or select one from your library
        </PopoverDescription>
        <div className="flex flex-col gap-2">
          <Button
            variant="outline"
            size="lg"
            disabled={isPending}
            onClick={run(selectWorkflowThumbnailAsset)}
          >
            <ImageIcon data-icon="inline-start" />
            Select Asset
          </Button>
          <Button
            size="lg"
            disabled={isPending}
            onClick={run(uploadWorkflowThumbnail)}
          >
            <Upload data-icon="inline-start" />
            Upload
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
