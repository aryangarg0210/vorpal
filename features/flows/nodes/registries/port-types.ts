/**
 * The type lattice every port is drawn from.
 *
 * This is the one place a data type is described. A type is added by appending
 * one entry to `PORT_TYPES` — assignability, handle colour, the palette shown
 * behind a Request node's "+" menu and the default editor all fall out of that
 * entry, so nothing else in the registry has to be touched.
 *
 * Pure data on purpose: this module is imported by the canvas, by Server
 * Actions and by Trigger.dev workers, so it may not reach for React, the DOM,
 * or anything in `features/flows/ui`.
 */

export const PORT_TYPE_IDS = [
  "text",
  "number",
  "boolean",
  "json",
  "image",
  "video",
  "audio",
  "document",
  "media",
  "file",
  "any",
] as const

export type PortTypeId = (typeof PORT_TYPE_IDS)[number]

/**
 * How a value of this type is carried between nodes. The executor uses this to
 * decide whether a port value can be inlined into a task payload or has to be
 * uploaded to object storage first and passed by reference.
 *
 * `binary` values are never inlined: a Trigger.dev payload holding a base64
 * video is the fastest way to blow the payload limit and the run's memory.
 */
export type PortValueShape = "scalar" | "structured" | "binary"

export type PortTypeSpec = {
  id: PortTypeId
  label: string
  /**
   * Key into the icon map that the UI layer owns. A string rather than a
   * component because this module has to stay renderer-agnostic.
   */
  icon: string
  /**
   * The handle colour, as a literal token rather than a Tailwind class. React
   * Flow paints handles inline and the executor's run log wants the same
   * colour, so a raw value travels further than `bg-blue-500` would. Chosen
   * from the Tailwind 500 ramp, which holds contrast on both themes.
   */
  color: string
  valueShape: PortValueShape
  /**
   * Types this one may be assigned *to*, beyond itself. Declared one level up
   * only — `image` says `media`, `media` says `file` — and closed transitively
   * at module init, so the lattice stays a short list of local facts instead of
   * a matrix that has to be re-audited whenever a type lands.
   */
  supertypes: readonly PortTypeId[]
  /**
   * Whether a user may pick this type from a "+" menu when adding a port by
   * hand. Abstract types are connectable but not authorable: there is no
   * sensible editor for "some media", only for an image or a video.
   */
  userAuthorable: boolean
  /**
   * Accepted MIME prefixes for binary types, used both by the upload control
   * and by server-side validation. Empty for non-binary types.
   */
  mimePrefixes: readonly string[]
}

const SPECS = {
  text: {
    id: "text",
    label: "Text",
    icon: "type",
    color: "#f97316",
    valueShape: "scalar",
    supertypes: [],
    userAuthorable: true,
    mimePrefixes: [],
  },
  number: {
    id: "number",
    label: "Number",
    icon: "hash",
    color: "#ec4899",
    valueShape: "scalar",
    supertypes: [],
    userAuthorable: true,
    mimePrefixes: [],
  },
  boolean: {
    id: "boolean",
    label: "Boolean",
    icon: "toggle-left",
    color: "#eab308",
    valueShape: "scalar",
    supertypes: [],
    userAuthorable: true,
    mimePrefixes: [],
  },
  json: {
    id: "json",
    label: "JSON",
    icon: "braces",
    color: "#78716c",
    valueShape: "structured",
    supertypes: [],
    userAuthorable: true,
    mimePrefixes: [],
  },
  image: {
    id: "image",
    label: "Image",
    icon: "image",
    color: "#3b82f6",
    valueShape: "binary",
    supertypes: ["media"],
    userAuthorable: true,
    mimePrefixes: ["image/"],
  },
  video: {
    id: "video",
    label: "Video",
    icon: "video",
    color: "#22c55e",
    valueShape: "binary",
    supertypes: ["media"],
    userAuthorable: true,
    mimePrefixes: ["video/"],
  },
  audio: {
    id: "audio",
    label: "Audio",
    icon: "audio-lines",
    color: "#06b6d4",
    valueShape: "binary",
    supertypes: ["media"],
    userAuthorable: true,
    mimePrefixes: ["audio/"],
  },
  document: {
    id: "document",
    label: "Document",
    icon: "file-text",
    color: "#a855f7",
    valueShape: "binary",
    supertypes: ["file"],
    userAuthorable: true,
    mimePrefixes: ["application/", "text/"],
  },
  /** Abstract: an image, a video or an audio clip. */
  media: {
    id: "media",
    label: "Media",
    icon: "clapperboard",
    color: "#6366f1",
    valueShape: "binary",
    supertypes: ["file"],
    userAuthorable: true,
    mimePrefixes: ["image/", "video/", "audio/"],
  },
  /** Abstract: any uploaded blob, media or otherwise. */
  file: {
    id: "file",
    label: "File",
    icon: "paperclip",
    color: "#8b5cf6",
    valueShape: "binary",
    supertypes: [],
    userAuthorable: true,
    mimePrefixes: [],
  },
  /**
   * The top of the lattice. Only the Response node's open slot and explicit
   * pass-through utilities should use it — an `any` input on a node that
   * actually needs an image turns a connect-time error into a run-time one.
   */
  any: {
    id: "any",
    label: "Any",
    icon: "asterisk",
    color: "#94a3b8",
    valueShape: "structured",
    supertypes: [],
    userAuthorable: false,
    mimePrefixes: [],
  },
} as const satisfies Record<PortTypeId, PortTypeSpec>

export const PORT_TYPES: Readonly<Record<PortTypeId, PortTypeSpec>> = SPECS

/**
 * `supertypes` closed transitively, so `isAssignable` is a set lookup rather
 * than a graph walk. Built once at module load: the lattice is static, and the
 * canvas asks this question on every pointer move during a connection drag.
 */
const ASSIGNABLE_TO: Readonly<Record<PortTypeId, ReadonlySet<PortTypeId>>> =
  buildAssignabilityClosure()

function buildAssignabilityClosure() {
  const closure = {} as Record<PortTypeId, Set<PortTypeId>>

  for (const id of PORT_TYPE_IDS) {
    closure[id] = new Set<PortTypeId>([id])
  }

  // Depth-first from each type. The lattice is a DAG of a dozen nodes, so the
  // repeated walks cost nothing and the `seen` guard keeps a mistaken cycle in
  // a future entry from hanging the module rather than throwing.
  for (const id of PORT_TYPE_IDS) {
    const stack: PortTypeId[] = [...PORT_TYPES[id].supertypes]
    while (stack.length > 0) {
      const next = stack.pop()!
      if (closure[id].has(next)) continue
      closure[id].add(next)
      stack.push(...PORT_TYPES[next].supertypes)
    }
  }

  return closure
}

export function isPortTypeId(value: unknown): value is PortTypeId {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(PORT_TYPES, value)
  )
}

export function portType(id: PortTypeId): PortTypeSpec {
  return PORT_TYPES[id]
}

/**
 * Can a value produced by `source` be fed into a port declared as `target`?
 *
 * Deliberately asymmetric. An `image` satisfies a `media` input because every
 * image is media; a `media` output does not satisfy an `image` input, because
 * the value might turn out to be a video and the node would fail at run time.
 * `any` on the target side accepts everything — that is what makes the
 * Response node's open slot work — but `any` on the source side satisfies only
 * another `any`.
 */
export function isAssignable(source: PortTypeId, target: PortTypeId): boolean {
  if (target === "any") return true
  return ASSIGNABLE_TO[source].has(target)
}

/**
 * Assignability against a set of accepted types, which is what a multi-typed
 * port declares. Returns the type that matched so the edge can be painted with
 * the concrete colour rather than the union's.
 */
export function resolveAssignableType(
  source: PortTypeId,
  targets: readonly PortTypeId[]
): PortTypeId | null {
  for (const target of targets) {
    if (isAssignable(source, target)) return target
  }
  return null
}

/** Every type a user may pick from a "+" menu, in menu order. */
export const AUTHORABLE_PORT_TYPES: readonly PortTypeId[] =
  PORT_TYPE_IDS.filter((id) => PORT_TYPES[id].userAuthorable)

/**
 * The colour a handle or edge should paint for a port. Multi-typed ports fall
 * back to the union colour so the handle does not lie about what it accepts.
 */
export function portColor(types: readonly PortTypeId[]): string {
  if (types.length === 1) return PORT_TYPES[types[0]].color
  return PORT_TYPES.any.color
}

/** MIME prefixes accepted by a port, deduplicated across its types. */
export function acceptedMimePrefixes(
  types: readonly PortTypeId[]
): readonly string[] {
  const prefixes = new Set<string>()
  for (const type of types) {
    for (const prefix of PORT_TYPES[type].mimePrefixes) prefixes.add(prefix)
  }
  return [...prefixes]
}
