"use client"

import { memo } from "react"
import { Plus } from "lucide-react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { PORT_TYPES, type PortTypeId } from "../../registries"
import { Icon } from "../icons"

/**
 * The "+" in the header, and the type menu behind it.
 *
 * The menu is not written out here — it is `policy.allowedTypes` in the order
 * the definition declared them, with each row's label and icon read from the
 * type's registry entry. Adding a type to the Request node is therefore an edit
 * to its definition, and this file never changes.
 */

type AddFieldMenuProps = {
  types: readonly PortTypeId[]
  onSelect: (type: PortTypeId) => void
  disabled?: boolean
}

function AddFieldMenuImpl({ types, onSelect, disabled }: AddFieldMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        // `nodrag` or opening the menu drags the node out from under it.
        className="nodrag grid size-7 shrink-0 place-items-center rounded-md border border-border bg-background text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
        disabled={disabled}
        aria-label="Add input field"
        title={disabled ? "Field limit reached" : "Add input field"}
      >
        <Plus className="size-4" />
      </DropdownMenuTrigger>

      {/* The shared menu sizes itself to its anchor, which here is a 28px
          button — so the width is overridden or every label wraps to one
          character per line. */}
      <DropdownMenuContent align="end" className="w-auto min-w-40">
        {types.map((type) => {
          const spec = PORT_TYPES[type]
          return (
            <DropdownMenuItem
              key={type}
              onClick={() => onSelect(type)}
              className="gap-2.5 text-sm"
            >
              <Icon name={spec.icon} className="size-4 text-muted-foreground" />
              {spec.label}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export const AddFieldMenu = memo(AddFieldMenuImpl)
