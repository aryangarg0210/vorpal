"use client"

import { memo, type ComponentType } from "react"

import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import type { ControlKind } from "../../registries"
import { CheckboxControl } from "./checkbox-control"
import { InertControl } from "./inert-control"
import { NumberControl } from "./number-control"
import { SelectControl } from "./select-control"
import { SliderControl } from "./slider-control"
import { TagsControl } from "./tags-control"
import { TextAreaControl } from "./textarea-control"
import { TextControl } from "./text-control"
import { UploadControl } from "./upload-control"
import type { ControlProps } from "./types"

/**
 * The other half of `registries/controls.ts`.
 *
 * The registry describes an editor as data — `{ kind: "textarea", rows: 3 }` —
 * so a definition stays serializable and importable from a worker. This map is
 * where a `kind` becomes a component, and it is the only thing that has to
 * change when a control kind is added.
 */

/** A toggle, for nodes that mean "turn this feature on" rather than "this is true". */
function SwitchControlImpl({
  id,
  control,
  value,
  disabled,
  onChange,
}: ControlProps) {
  const labels =
    control.kind === "switch" || control.kind === "checkbox"
      ? (control.labels ?? ["False", "True"])
      : ["False", "True"]
  const checked = value === true

  return (
    <div
      className={cn(
        "nodrag flex items-center gap-2 text-xs",
        disabled && "cursor-not-allowed opacity-60"
      )}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <span
        className={cn(
          !checked && "text-foreground",
          checked && "text-muted-foreground"
        )}
      >
        {labels[0]}
      </span>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true, { commit: true })}
      />
      <span
        className={cn(
          checked && "text-foreground",
          !checked && "text-muted-foreground"
        )}
      >
        {labels[1]}
      </span>
    </div>
  )
}

const SwitchControl = memo(SwitchControlImpl)

/**
 * Every kind maps to something. Kinds whose editors have not been built yet
 * fall back to the inert renderer rather than being absent from the map, so
 * dispatch is total and a node using one renders a labelled row with a handle
 * instead of crashing.
 */
const CONTROL_RENDERERS: Record<ControlKind, ComponentType<ControlProps>> = {
  text: TextControl,
  textarea: TextAreaControl,
  number: NumberControl,
  checkbox: CheckboxControl,
  switch: SwitchControl,
  upload: UploadControl,
  slider: SliderControl,
  select: SelectControl,
  tags: TagsControl,
  // Not yet built — they arrive with the nodes that need them.
  "remote-select": InertControl,
  code: InertControl,
  color: InertControl,
  custom: InertControl,
}

/**
 * Renders the editor a port declared.
 *
 * A `custom` control is looked up by its own id — this is the escape hatch for
 * a one-off editor like Crop's drag rectangle, which no other node will ever
 * want and which therefore should not become a first-class kind.
 */
function ControlRendererImpl(props: ControlProps) {
  const { control } = props

  if (control.kind === "custom") {
    const Custom = CUSTOM_CONTROLS[control.id]
    return Custom ? <Custom {...props} /> : <InertControl {...props} />
  }

  const Control = CONTROL_RENDERERS[control.kind] ?? InertControl
  return <Control {...props} />
}

/**
 * Node-specific editors, keyed by `CustomControl.id`. Empty until a node needs
 * one; `"none"` is deliberately absent because an unknown id already falls
 * through to the inert renderer.
 */
const CUSTOM_CONTROLS: Record<string, ComponentType<ControlProps>> = {}

export const ControlRenderer = memo(ControlRendererImpl)
export type { ControlProps }
