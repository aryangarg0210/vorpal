"use client"

import { useState } from "react"
import { MiniMap, Panel } from "@xyflow/react"
import { Map as MapIcon, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export function MinimapToggle() {
  const [open, setOpen] = useState(false)

  return (
    // Inline: `.react-flow__panel` margin is unlayered CSS and beats Tailwind.
    <Panel position="bottom-right" style={{ marginBottom: 72 }}>
      {open ? (
        <div className="relative overflow-hidden rounded-xl border shadow-lg">
          {/* Pull MiniMap's own absolute panel into this wrapper. */}
          <MiniMap
            pannable
            zoomable
            style={{ position: "relative", margin: 0, display: "block" }}
          />
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="secondary"
                  size="icon-xs"
                  aria-label="Close minimap"
                  onClick={() => setOpen(false)}
                  // Above the minimap panel's own `z-index: 5`.
                  className="absolute top-1.5 right-1.5 z-10 shadow-sm"
                >
                  <X />
                </Button>
              }
            />
            <TooltipContent>Close minimap</TooltipContent>
          </Tooltip>
        </div>
      ) : (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="outline"
                size="icon-lg"
                aria-label="Show minimap"
                onClick={() => setOpen(true)}
                className="rounded-xl bg-background shadow-md"
              >
                <MapIcon />
              </Button>
            }
          />
          <TooltipContent>Show minimap</TooltipContent>
        </Tooltip>
      )}
    </Panel>
  )
}
