"use client"

import { ImageIcon, ImagePlus, Upload } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTrigger,
} from "@/components/ui/popover"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"

import { cardActionButtonClassName } from "./card-action-styles"

/**
 * Still a placeholder, and deliberately so: both paths need an asset host, and
 * there isn't one yet. The server side is ready — `setWorkflowThumbnailAction`
 * takes a URL — so this becomes real the moment blob storage lands, at which
 * point it takes the workflow id back as a prop.
 */
const comingSoon = (what: string) => () => {
  toast.add({
    title: `${what} isn't available yet`,
    description:
      "Workflow thumbnails need asset storage, which isn't wired up.",
  })
}

export function WorkflowThumbnailPicker() {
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
          <Button variant="outline" size="lg" onClick={comingSoon("Assets")}>
            <ImageIcon data-icon="inline-start" />
            Select Asset
          </Button>
          <Button size="lg" onClick={comingSoon("Upload")}>
            <Upload data-icon="inline-start" />
            Upload
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
