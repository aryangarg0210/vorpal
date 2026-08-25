/**
 * Editors an input port shows while it is *not* wired to an upstream node.
 *
 * A control is a description, never a component. The UI keeps its own map from
 * `kind` to a React renderer, which is what lets this module be imported by a
 * Trigger.dev worker that has to validate the same value the browser collected.
 *
 * Open for extension in two directions: a genuinely new editor that several
 * nodes will share gets a member in `ControlDescriptor`; a one-off editor for a
 * single node (the crop rectangle, a 3D viewport) uses `custom` and is resolved
 * by id in the UI's control map, with no change to this file.
 */

import type { PortTypeId } from "./port-types"

export type ControlKind = ControlDescriptor["kind"]

/** Options for a select-style control. Also drives model pickers. */
export type ControlOption = {
  value: string
  label: string
  description?: string
  /** Icon key resolved by the UI layer; see `PortTypeSpec.icon`. */
  icon?: string
  /** Renders greyed out and refuses selection — used for gated models. */
  disabled?: boolean
  /** Short trailing badge, e.g. "beta", "new". */
  badge?: string
  /** Optional grouping header inside the menu. */
  group?: string
}

type ControlBase = {
  /** Placeholder shown when the value is empty. */
  placeholder?: string
  /**
   * Shown instead of `placeholder` once the port is wired. The screenshots use
   * "Prompt supplied by wired input…" — the control is disabled at that point,
   * so this is the only thing the user reads.
   */
  connectedPlaceholder?: string
}

export type TextControl = ControlBase & {
  kind: "text"
  multiline?: false
}

export type TextAreaControl = ControlBase & {
  kind: "textarea"
  /** Rows at rest. The node itself is resizable, so this is a floor. */
  rows?: number
  /** Enables the expand-to-modal affordance in the corner. */
  expandable?: boolean
}

export type NumberControl = ControlBase & {
  kind: "number"
  min?: number
  max?: number
  step?: number
  /** Digits shown after the decimal point. */
  precision?: number
  /** Trailing unit label, e.g. "%", "tokens". */
  unit?: string
}

export type SliderControl = ControlBase & {
  kind: "slider"
  min: number
  max: number
  step?: number
  precision?: number
  unit?: string
  /** Renders the numeric box beside the track, as in the Gemini node. */
  showValue?: boolean
}

export type SwitchControl = ControlBase & {
  kind: "switch"
  /** Labels flanking the toggle, e.g. ["False", "True"]. */
  labels?: [string, string]
}

/**
 * A box you tick, with the state spelled out beside it. Distinct from `switch`
 * on purpose: a switch reads as "turn this feature on", a checkbox as "this
 * value is true", and a Request field declaring a boolean parameter means the
 * latter.
 */
export type CheckboxControl = ControlBase & {
  kind: "checkbox"
  /** Label beside the box, picked by the current state. */
  labels?: [string, string]
}

export type SelectControl = ControlBase & {
  kind: "select"
  options: readonly ControlOption[]
  /** Adds a filter box once the list is long — model catalogues get big. */
  searchable?: boolean
  multiple?: boolean
}

/**
 * A select whose options are fetched at render time rather than declared.
 * The registry stays static while voice lists, fine-tunes and bucket contents
 * stay fresh; `endpoint` is resolved by the UI's data layer, not by this file.
 */
export type RemoteSelectControl = ControlBase & {
  kind: "remote-select"
  endpoint: string
  /** Inputs whose values are sent with the request and invalidate its cache. */
  dependsOn?: readonly string[]
  searchable?: boolean
  multiple?: boolean
}

export type UploadControl = ControlBase & {
  kind: "upload"
  /**
   * Overrides the MIME prefixes derived from the port's types. Set it only to
   * narrow, e.g. an image port that accepts PNG alone.
   */
  accept?: readonly string[]
  maxBytes?: number
  /** Draws a thumbnail strip beneath the drop zone. */
  preview?: boolean
}

export type TagsControl = ControlBase & {
  kind: "tags"
  /** Delimiters that commit the current token, e.g. Enter and comma. */
  separators?: readonly string[]
  maxTags?: number
}

export type CodeControl = ControlBase & {
  kind: "code"
  language: "json" | "javascript" | "python" | "sql" | "markdown"
  rows?: number
}

export type ColorControl = ControlBase & { kind: "color" }

/**
 * Escape hatch. `id` is looked up in the UI's control map; `config` is opaque
 * here and typed by the renderer that claims the id. Reach for it when an
 * editor is specific to one node — promoting it to a first-class kind above is
 * a mechanical change once a second node wants it.
 */
export type CustomControl = ControlBase & {
  kind: "custom"
  id: string
  config?: Readonly<Record<string, unknown>>
}

export type ControlDescriptor =
  | TextControl
  | TextAreaControl
  | NumberControl
  | SliderControl
  | SwitchControl
  | CheckboxControl
  | SelectControl
  | RemoteSelectControl
  | UploadControl
  | TagsControl
  | CodeControl
  | ColorControl
  | CustomControl

/**
 * The editor a port gets when its definition does not name one. Keeps node
 * authors from restating the obvious — an `image` port wants an uploader — and
 * keeps the fallback in one place when a new type lands.
 */
const DEFAULT_CONTROLS: Record<PortTypeId, ControlDescriptor> = {
  text: { kind: "textarea", rows: 3, expandable: true },
  number: { kind: "number" },
  boolean: { kind: "checkbox", labels: ["False", "True"] },
  json: { kind: "code", language: "json", rows: 4 },
  image: { kind: "upload", preview: true, placeholder: "Upload Image" },
  video: { kind: "upload", preview: true, placeholder: "Upload Video" },
  audio: { kind: "upload", placeholder: "Upload Audio" },
  document: { kind: "upload", placeholder: "Upload File" },
  media: { kind: "upload", preview: true, placeholder: "Upload Media" },
  file: { kind: "upload", placeholder: "Upload File" },
  // An `any` port is a wiring target, not something a person fills in. Giving
  // it an editor would invite a value the downstream node cannot type-check.
  any: { kind: "custom", id: "none" },
}

export function defaultControlFor(
  types: readonly PortTypeId[]
): ControlDescriptor {
  // A multi-typed port has no single sensible editor, so it falls back to the
  // first declared type — node authors are expected to name one explicitly.
  return DEFAULT_CONTROLS[types[0] ?? "any"]
}

/** True when the control has no editable surface and should render read-only. */
export function isInertControl(control: ControlDescriptor): boolean {
  return control.kind === "custom" && control.id === "none"
}
