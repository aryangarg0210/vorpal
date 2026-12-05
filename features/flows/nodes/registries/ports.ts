/**
 * Ports: the typed sockets a node exposes, and the values that travel through
 * them.
 *
 * A port is data — id, types, arity, an editor description and validation
 * bounds. It carries no behaviour, because the same declaration has to satisfy
 * three readers that share no runtime: React Flow renders a handle from it, the
 * canvas validates a connection against it, and a Trigger.dev worker validates
 * the payload it receives against the very same bounds.
 */

import {
  defaultControlFor,
  type ControlDescriptor,
  type ControlOption,
} from "./controls"
import { acceptedMimePrefixes, portColor, type PortTypeId } from "./port-types"

export type PortId = string

/** Where a port sits relative to the node. Also decides the React Flow handle. */
export type PortDirection = "input" | "output"

/**
 * `single` holds one value; `list` holds an ordered array and renders the "+"
 * affordance that grows it. Arity is about the *shape of the value*, not about
 * how many edges may land on the port — a `single` input still takes exactly
 * one edge, and a `list` input takes one edge carrying an array.
 */
export type PortArity = "single" | "list"

/**
 * What the executor does when an array arrives at this input.
 *
 * `broadcast` — the node runs once and receives the whole array. Every edge out
 * of a list output carries the full array, which is why five connections off an
 * n-image port move 5n images: five payloads, five runs, n images each.
 *
 * `map` — the node runs once per item, in parallel, and every output of the
 * node collects into an array of the same length and order. This is the hook
 * the parallel Trigger.dev executor pulls on; a node opts in per port because
 * only the node author knows whether "all the images" or "each image" is the
 * meaningful unit of work.
 */
export type FanOutMode = "broadcast" | "map"

/* -------------------------------------------------------------------------- */
/* Values                                                                     */
/* -------------------------------------------------------------------------- */

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/**
 * A binary value is always passed by reference, never inlined. Uploading to
 * object storage first is what keeps a fan-out over twenty videos from hitting
 * the task payload ceiling, and it lets two runs share one upload.
 */
export type AssetRef = {
  /** Stable id in our object store; the join key for dedupe and cleanup. */
  id: string
  /** Fetchable URL. Signed and short-lived for tenant assets. */
  url: string
  mimeType: string
  name?: string
  bytes?: number
  width?: number
  height?: number
  durationMs?: number
  /** Set once a thumbnail has been derived, so the canvas need not fetch the original. */
  thumbnailUrl?: string
}

export type ScalarPortValue =
  string | number | boolean | AssetRef | JsonValue | null

/** What a port holds. An array whenever the port's arity is `list`. */
export type PortValue = ScalarPortValue | ScalarPortValue[]

/* -------------------------------------------------------------------------- */
/* Validation                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Declarative bounds, checked by `validatePortValue` on both sides of the wire.
 * Data rather than a predicate so a definition stays serializable — a
 * validation function in here would be the first thing to break the day these
 * definitions are cached as JSON or handed to a non-TS runtime.
 */
export type PortValidation = {
  minLength?: number
  maxLength?: number
  /** Serialized RegExp source, compiled at check time. */
  pattern?: string
  min?: number
  max?: number
  step?: number
  integer?: boolean
  /** Exact MIME types, narrower than the prefixes the port's types imply. */
  mimeTypes?: readonly string[]
  maxBytes?: number
  minItems?: number
  maxItems?: number
  enum?: readonly string[]
}

export type PortIssue = {
  portId: PortId
  code:
    | "required"
    | "type"
    | "range"
    | "length"
    | "pattern"
    | "mime"
    | "size"
    | "items"
    | "enum"
  message: string
}

/* -------------------------------------------------------------------------- */
/* Port shapes                                                                */
/* -------------------------------------------------------------------------- */

type PortBase = {
  id: PortId
  label: string
  /**
   * The union this port speaks. One entry in the common case; several for a
   * port that genuinely takes an image *or* a video. Assignability against the
   * union lives in `port-types.ts`.
   */
  types: readonly PortTypeId[]
  description?: string
  /** Renders behind the ⓘ next to the label. */
  tooltip?: string
  arity: PortArity
  /**
   * Id of a `PortGroup` on the definition. Groups are what fold the Gemini
   * node's sampling knobs behind the collapsed "Settings" disclosure; a port
   * with no group sits in the node's main body.
   */
  group?: string
  /** Ascending. Ports without one keep declaration order, after the ordered ones. */
  order?: number
  /** Rendered but not wirable. A handle is omitted entirely. */
  connectable: boolean
  /** Kept out of the node body; still resolvable and still executable. */
  hidden?: boolean
  /**
   * Ports sharing a template id resolve to one concrete type once any of them
   * is wired — how a pass-through utility says "whatever goes in comes out"
   * without collapsing to `any` and losing connect-time checking.
   */
  typeTemplate?: string
}

export type InputPort = PortBase & {
  direction: "input"
  required: boolean
  /** The editor shown while the port is unwired. Defaults from the port's type. */
  control: ControlDescriptor
  defaultValue?: PortValue
  validation?: PortValidation
  fanOut: FanOutMode
  /**
   * Whether wiring the port takes its editor away. True for essentially every
   * port — an input cannot have both an upstream value and a local one — and
   * false only for a port whose local value *configures* the incoming data
   * rather than replacing it.
   */
  lockWhenConnected: boolean
}

export type OutputPort = PortBase & {
  direction: "output"
  /**
   * A read-only viewer for the produced value, rendered in the node body: the
   * "Response" box under the Gemini node, the "Output Image" box under Crop.
   * Omit for a port that only exists to be wired.
   */
  preview?: ControlDescriptor
}

export type Port = InputPort | OutputPort

/** A collapsible section of the node body. */
export type PortGroup = {
  id: string
  label: string
  /** Starts folded. The Gemini node's "Settings" does. */
  collapsed?: boolean
  order?: number
}

/* -------------------------------------------------------------------------- */
/* Builders                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Every field a node author may set, with the defaults applied by the builders
 * below. Keeping the defaults here rather than in each builder means a new
 * field lands in one place and every port type picks it up.
 */
type InputOptions = {
  label?: string
  types?: readonly PortTypeId[]
  description?: string
  tooltip?: string
  required?: boolean
  arity?: PortArity
  group?: string
  order?: number
  connectable?: boolean
  hidden?: boolean
  typeTemplate?: string
  control?: ControlDescriptor
  defaultValue?: PortValue
  validation?: PortValidation
  fanOut?: FanOutMode
  lockWhenConnected?: boolean
}

type OutputOptions = {
  label?: string
  types?: readonly PortTypeId[]
  description?: string
  tooltip?: string
  arity?: PortArity
  group?: string
  order?: number
  connectable?: boolean
  hidden?: boolean
  typeTemplate?: string
  preview?: ControlDescriptor
}

function titleCase(id: PortId): string {
  return id
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function makeInput(
  id: PortId,
  fallbackTypes: readonly PortTypeId[],
  options: InputOptions = {}
): InputPort {
  const types = options.types ?? fallbackTypes
  return {
    direction: "input",
    id,
    label: options.label ?? titleCase(id),
    types,
    description: options.description,
    tooltip: options.tooltip,
    required: options.required ?? false,
    arity: options.arity ?? "single",
    group: options.group,
    order: options.order,
    connectable: options.connectable ?? true,
    hidden: options.hidden,
    typeTemplate: options.typeTemplate,
    control: options.control ?? defaultControlFor(types),
    defaultValue: options.defaultValue,
    validation: options.validation,
    fanOut: options.fanOut ?? "broadcast",
    lockWhenConnected: options.lockWhenConnected ?? true,
  }
}

function makeOutput(
  id: PortId,
  fallbackTypes: readonly PortTypeId[],
  options: OutputOptions = {}
): OutputPort {
  const types = options.types ?? fallbackTypes
  return {
    direction: "output",
    id,
    label: options.label ?? titleCase(id),
    types,
    description: options.description,
    tooltip: options.tooltip,
    arity: options.arity ?? "single",
    group: options.group,
    order: options.order,
    connectable: options.connectable ?? true,
    hidden: options.hidden,
    typeTemplate: options.typeTemplate,
    preview: options.preview,
  }
}

/**
 * Input builders, one per port type plus the two shapes that are a type with a
 * particular editor (`select`, `slider`). Node definitions read as a list of
 * these, which keeps the shape of a definition obvious at a glance.
 */
export const input = {
  text: (id: PortId, o?: InputOptions) => makeInput(id, ["text"], o),
  number: (id: PortId, o?: InputOptions) => makeInput(id, ["number"], o),
  boolean: (id: PortId, o?: InputOptions) => makeInput(id, ["boolean"], o),
  json: (id: PortId, o?: InputOptions) => makeInput(id, ["json"], o),
  image: (id: PortId, o?: InputOptions) => makeInput(id, ["image"], o),
  video: (id: PortId, o?: InputOptions) => makeInput(id, ["video"], o),
  audio: (id: PortId, o?: InputOptions) => makeInput(id, ["audio"], o),
  document: (id: PortId, o?: InputOptions) => makeInput(id, ["document"], o),
  media: (id: PortId, o?: InputOptions) => makeInput(id, ["media"], o),
  file: (id: PortId, o?: InputOptions) => makeInput(id, ["file"], o),
  any: (id: PortId, o?: InputOptions) => makeInput(id, ["any"], o),

  /** A text port rendered as a dropdown. Model pickers are the main caller. */
  select: (
    id: PortId,
    options: readonly ControlOption[],
    o?: Omit<InputOptions, "control">
  ) =>
    makeInput(id, ["text"], {
      ...o,
      control: { kind: "select", options, searchable: options.length > 8 },
      validation: {
        ...o?.validation,
        enum: options.map((option) => option.value),
      },
    }),

  /** A number port rendered as a track. Bounds are required, hence the split. */
  slider: (
    id: PortId,
    bounds: { min: number; max: number; step?: number; precision?: number },
    o?: Omit<InputOptions, "control">
  ) =>
    makeInput(id, ["number"], {
      ...o,
      control: { kind: "slider", ...bounds, showValue: true },
      validation: { ...o?.validation, min: bounds.min, max: bounds.max },
    }),
}

export const output = {
  text: (id: PortId, o?: OutputOptions) => makeOutput(id, ["text"], o),
  number: (id: PortId, o?: OutputOptions) => makeOutput(id, ["number"], o),
  boolean: (id: PortId, o?: OutputOptions) => makeOutput(id, ["boolean"], o),
  json: (id: PortId, o?: OutputOptions) => makeOutput(id, ["json"], o),
  image: (id: PortId, o?: OutputOptions) => makeOutput(id, ["image"], o),
  video: (id: PortId, o?: OutputOptions) => makeOutput(id, ["video"], o),
  audio: (id: PortId, o?: OutputOptions) => makeOutput(id, ["audio"], o),
  document: (id: PortId, o?: OutputOptions) => makeOutput(id, ["document"], o),
  media: (id: PortId, o?: OutputOptions) => makeOutput(id, ["media"], o),
  file: (id: PortId, o?: OutputOptions) => makeOutput(id, ["file"], o),
  any: (id: PortId, o?: OutputOptions) => makeOutput(id, ["any"], o),
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

export function isInputPort(port: Port): port is InputPort {
  return port.direction === "input"
}

export function isOutputPort(port: Port): port is OutputPort {
  return port.direction === "output"
}

/** The handle colour for a port, derived from its declared union. */
export function colorOf(port: Port): string {
  return portColor(port.types)
}

/**
 * Ports in render order: explicit `order` first, then declaration order. A
 * stable sort keyed on the original index rather than `Array#sort` alone,
 * because ports without an order must not shuffle between renders.
 */
export function sortPorts<T extends Port>(ports: readonly T[]): T[] {
  return ports
    .map((port, index) => ({ port, index }))
    .sort((a, b) => {
      const ao = a.port.order ?? Number.MAX_SAFE_INTEGER
      const bo = b.port.order ?? Number.MAX_SAFE_INTEGER
      return ao === bo ? a.index - b.index : ao - bo
    })
    .map((entry) => entry.port)
}

export function isAssetRef(value: unknown): value is AssetRef {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AssetRef).url === "string" &&
    typeof (value as AssetRef).mimeType === "string"
  )
}

/**
 * Whether a runtime value is plausibly of the declared type. Structural, not
 * exhaustive: it separates "a video where a number belongs" from a well-formed
 * value, and leaves semantic checks to the node's own executor.
 */
function matchesType(type: PortTypeId, value: unknown): boolean {
  switch (type) {
    case "text":
      return typeof value === "string"
    case "number":
      return typeof value === "number" && Number.isFinite(value)
    case "boolean":
      return typeof value === "boolean"
    case "json":
      return value !== undefined
    case "any":
      return true
    default:
      // Every remaining type is binary and therefore passed by reference.
      return isAssetRef(value)
  }
}

/**
 * Checks a value against a port's declaration. Runs unchanged in the browser
 * and in a worker: the canvas uses it to mark a node un-runnable before the
 * user pays for a run, and the worker uses it as the trust boundary, because a
 * graph arriving from a client is user input no matter which client sent it.
 */
export function validatePortValue(
  port: InputPort,
  value: PortValue | undefined
): PortIssue[] {
  const issues: PortIssue[] = []
  const fail = (code: PortIssue["code"], message: string) =>
    issues.push({ portId: port.id, code, message })

  const isEmpty =
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)

  if (isEmpty) {
    if (port.required) fail("required", `${port.label} is required.`)
    return issues
  }

  const items = Array.isArray(value) ? value : [value]

  if (port.arity === "single" && Array.isArray(value)) {
    // Reachable only through a `map` fan-out, where the executor is expected to
    // have split the array before the value ever reaches the node.
    fail("items", `${port.label} takes a single value.`)
    return issues
  }

  const rules = port.validation
  const minItems = rules?.minItems
  const maxItems = rules?.maxItems
  if (minItems !== undefined && items.length < minItems) {
    fail("items", `${port.label} needs at least ${minItems} items.`)
  }
  if (maxItems !== undefined && items.length > maxItems) {
    fail("items", `${port.label} takes at most ${maxItems} items.`)
  }

  const mimePrefixes = acceptedMimePrefixes(port.types)

  for (const item of items) {
    if (!port.types.some((type) => matchesType(type, item))) {
      fail("type", `${port.label} expects ${port.types.join(" or ")}.`)
      continue
    }

    if (typeof item === "string") {
      if (rules?.minLength !== undefined && item.length < rules.minLength) {
        fail("length", `${port.label} needs ${rules.minLength} characters.`)
      }
      if (rules?.maxLength !== undefined && item.length > rules.maxLength) {
        fail(
          "length",
          `${port.label} is limited to ${rules.maxLength} characters.`
        )
      }
      if (rules?.pattern && !new RegExp(rules.pattern).test(item)) {
        fail("pattern", `${port.label} is not in the expected format.`)
      }
      if (rules?.enum && !rules.enum.includes(item)) {
        fail("enum", `${port.label} is not one of the allowed values.`)
      }
    }

    if (typeof item === "number") {
      if (rules?.min !== undefined && item < rules.min) {
        fail("range", `${port.label} must be at least ${rules.min}.`)
      }
      if (rules?.max !== undefined && item > rules.max) {
        fail("range", `${port.label} must be at most ${rules.max}.`)
      }
      if (rules?.integer && !Number.isInteger(item)) {
        fail("range", `${port.label} must be a whole number.`)
      }
    }

    if (isAssetRef(item)) {
      const allowed = rules?.mimeTypes
      if (allowed && !allowed.includes(item.mimeType)) {
        fail("mime", `${port.label} does not accept ${item.mimeType} files.`)
      } else if (
        !allowed &&
        mimePrefixes.length > 0 &&
        !mimePrefixes.some((prefix) => item.mimeType.startsWith(prefix))
      ) {
        fail("mime", `${port.label} does not accept ${item.mimeType} files.`)
      }
      if (
        rules?.maxBytes !== undefined &&
        item.bytes !== undefined &&
        item.bytes > rules.maxBytes
      ) {
        fail("size", `${port.label} is limited to ${rules.maxBytes} bytes.`)
      }
    }
  }

  return issues
}
