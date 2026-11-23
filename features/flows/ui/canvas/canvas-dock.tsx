"use client"

import { useRef, useState } from "react"
import { Panel } from "@xyflow/react"
import { FileText, Plus } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { AddNodeMenu, MENU_SURFACE_CLASS } from "./add-node/add-node-menu"
import { useAddNode } from "./add-node/use-add-node"

export function CanvasDock() {
  return (
    <Panel
      position="bottom-center"
      className="flex items-center gap-1 rounded-xl border bg-background p-1 shadow-md"
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Button variant="ghost" size="icon" aria-label="Add note">
              <FileText />
            </Button>
          }
        />
        <TooltipContent>Add note</TooltipContent>
      </Tooltip>

      <AddNodeButton />
    </Panel>
  )
}

function AddNodeButton() {
  const [open, setOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const addNode = useAddNode()

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Add node"
                  data-state={open ? "open" : undefined}
                  className="data-[state=open]:bg-accent"
                >
                  <Plus />
                </Button>
              }
            />
          }
        />
        <TooltipContent>Add node</TooltipContent>
      </Tooltip>

      <PopoverContent
        side="top"
        sideOffset={10}
        initialFocus={inputRef}
        className={`w-80 gap-0 overflow-visible rounded-2xl p-0 ${MENU_SURFACE_CLASS}`}
      >
        <AddNodeMenu
          inputRef={inputRef}
          onClose={() => setOpen(false)}
          onPick={(entry) => {
            if (addNode(entry)) setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
