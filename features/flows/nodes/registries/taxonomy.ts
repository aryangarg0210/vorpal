/**
 * How a node is classified: what it does to the graph (`behavior`), what kind
 * of work it is (`domain`), and where it appears in the add-node menu
 * (`category`).
 *
 * These three are kept apart because they answer to different owners. Behavior
 * is a hard graph rule the connection validator enforces. Domain is the node's
 * accent colour and its share of a concurrency budget. Category is a curated
 * menu that product changes without touching a single node's semantics.
 */

/**
 * What role a node plays in a flow, and therefore which handles it may have.
 *
 * `trigger` — the flow starts here. Source handles only; nothing may connect
 *   into it. The Request node is the canonical one.
 * `action`  — the ordinary middle of a flow: consumes inputs, produces outputs.
 * `terminal`— the flow ends here. Target handles only; it produces nothing for
 *   anything downstream. The Response node is the canonical one.
 */
export type NodeBehavior = "trigger" | "action" | "terminal"

export type HandlePolicy = {
  /** Whether target handles are rendered at all. */
  acceptsInputs: boolean
  /** Whether source handles are rendered at all. */
  emitsOutputs: boolean
}

/**
 * Derived rather than declared, so "a Request node has no target" is one fact
 * in one place. A definition that needs to break the rule declares a behavior
 * that means it — a new behavior here, not an override on the node.
 */
export function handlePolicyFor(behavior: NodeBehavior): HandlePolicy {
  switch (behavior) {
    case "trigger":
      return { acceptsInputs: false, emitsOutputs: true }
    case "terminal":
      return { acceptsInputs: true, emitsOutputs: false }
    case "action":
      return { acceptsInputs: true, emitsOutputs: true }
  }
}

/**
 * The nature of the work, which decides the node's accent and its slice of the
 * per-org concurrency budget — a flow fanning out over sixty images should not
 * be able to starve every text node in the tenant.
 */
export const NODE_DOMAIN_IDS = [
  "io",
  "text",
  "image",
  "video",
  "audio",
  "utility",
  "automation",
] as const

export type NodeDomainId = (typeof NODE_DOMAIN_IDS)[number]

export type NodeDomainSpec = {
  id: NodeDomainId
  label: string
  /** Icon key resolved by the UI layer. */
  icon: string
  /** Accent token, same reasoning as `PortTypeSpec.color`. */
  accent: string
}

export const NODE_DOMAINS: Readonly<Record<NodeDomainId, NodeDomainSpec>> = {
  io: { id: "io", label: "Input / Output", icon: "log-in", accent: "#64748b" },
  text: { id: "text", label: "Text", icon: "type", accent: "#f97316" },
  image: { id: "image", label: "Image", icon: "image", accent: "#3b82f6" },
  video: { id: "video", label: "Video", icon: "video", accent: "#22c55e" },
  audio: {
    id: "audio",
    label: "Audio",
    icon: "audio-lines",
    accent: "#06b6d4",
  },
  utility: {
    id: "utility",
    label: "Utility",
    icon: "wrench",
    accent: "#8b5cf6",
  },
  // Reserved for the Browserbase work: a node handed a URL that drives a real
  // browser. It is a domain rather than a category because those runs are long,
  // session-bound and need their own concurrency ceiling.
  automation: {
    id: "automation",
    label: "Automation",
    icon: "mouse-pointer-click",
    accent: "#d946ef",
  },
}

/**
 * Release state. `experimental` and `deprecated` still resolve and still run —
 * a graph someone saved last month must keep opening — but the palette treats
 * them differently, and `hidden` keeps a node out of the menu entirely while
 * leaving it addressable by type.
 */
export type NodeStatus = "stable" | "experimental" | "deprecated" | "hidden"

/* -------------------------------------------------------------------------- */
/* Palette                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Top-level bands of the add-node menu. `label: null` renders the band's groups
 * without a header, which is how Input / Utility / LLM Call sit flush at the
 * top of the menu while IMAGE, VIDEO and AUDIO carry captions.
 */
export type PaletteSection = {
  id: string
  label: string | null
  order: number
}

export const PALETTE_SECTIONS: readonly PaletteSection[] = [
  { id: "core", label: null, order: 0 },
  { id: "image", label: "Image", order: 10 },
  { id: "video", label: "Video", order: 20 },
  { id: "audio", label: "Audio", order: 30 },
  { id: "automation", label: "Automation", order: 40 },
  // Anything whose group is unknown lands here rather than vanishing from the
  // menu. A node the user cannot find is a worse failure than an untidy menu.
  { id: "other", label: "Other", order: 100 },
]

export const OTHER_SECTION_ID = "other"

/**
 * A row in the menu, which opens a submenu of the nodes and variants filed
 * under it. Curated on purpose: this list is the product's information
 * architecture, not a projection of whatever nodes happen to be registered.
 */
export type PaletteGroup = {
  id: string
  label: string
  section: string
  order: number
  icon?: string
}

const GROUPS = [
  { id: "input", label: "Input", section: "core", order: 0, icon: "log-in" },
  {
    id: "utility",
    label: "Utility",
    section: "core",
    order: 1,
    icon: "wrench",
  },
  {
    id: "llm-call",
    label: "LLM Call",
    section: "core",
    order: 2,
    icon: "sparkles",
  },
  { id: "generate-image", label: "Generate Image", section: "image", order: 0 },
  { id: "edit-image", label: "Edit Image", section: "image", order: 1 },
  { id: "three-d", label: "3D", section: "image", order: 2 },
  { id: "generate-video", label: "Generate Video", section: "video", order: 0 },
  { id: "enhance-video", label: "Enhance Video", section: "video", order: 1 },
  { id: "bg-remover", label: "BG Remover", section: "video", order: 2 },
  { id: "text-to-speech", label: "Text to Speech", section: "audio", order: 0 },
  {
    id: "music-generation",
    label: "Music Generation",
    section: "audio",
    order: 1,
  },
  { id: "sound-effects", label: "Sound Effects", section: "audio", order: 2 },
  { id: "other-audio", label: "Other Audio Tools", section: "audio", order: 3 },
  { id: "browser", label: "Browser", section: "automation", order: 0 },
] as const satisfies readonly PaletteGroup[]

export const PALETTE_GROUPS: readonly PaletteGroup[] = GROUPS

/**
 * Autocompletes the curated ids without closing the set. A node shipped by a
 * future plugin can name a group we have never heard of and still be findable,
 * because unknown groups are synthesised into the "Other" section.
 */
export type PaletteGroupId = (typeof GROUPS)[number]["id"] | (string & {})

export function findPaletteGroup(id: PaletteGroupId): PaletteGroup | undefined {
  return PALETTE_GROUPS.find((group) => group.id === id)
}

export function findPaletteSection(id: string): PaletteSection | undefined {
  return PALETTE_SECTIONS.find((section) => section.id === id)
}
