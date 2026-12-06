/**
 * The catalogue: every node the product knows about, plus the two projections
 * of it the UI asks for — the add-node menu and search.
 *
 * A class rather than a bare module map so tests, and one day a per-tenant
 * catalogue, can build an isolated registry instead of mutating a global. The
 * shared `nodeRegistry` singleton is the ordinary path; it exists because a
 * definition file registering itself on import is what keeps adding a node to
 * one file rather than to one file plus a barrel plus a switch.
 */

import type { NodeDefinition, NodeTypeId, NodeVariant } from "./definition"
import {
  findPaletteGroup,
  findPaletteSection,
  OTHER_SECTION_ID,
  PALETTE_GROUPS,
  PALETTE_SECTIONS,
  type NodeDomainId,
  type NodeStatus,
  type PaletteGroup,
  type PaletteSection,
} from "./taxonomy"

export class NodeRegistryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "NodeRegistryError"
  }
}

/** One row in the add-node menu: a node, or one of its variants. */
export type PaletteEntry = {
  type: NodeTypeId
  /** Absent for a node without variants, or one that lists only its base. */
  variantId?: string
  label: string
  description: string
  icon: string
  badge?: string
  status: NodeStatus
  domain: NodeDomainId
  keywords: readonly string[]
}

export type PaletteGroupView = {
  group: PaletteGroup
  entries: readonly PaletteEntry[]
}

export type PaletteSectionView = {
  section: PaletteSection
  groups: readonly PaletteGroupView[]
}

export type ListFilter = {
  domain?: NodeDomainId
  group?: string
  /** Defaults to everything but `hidden`. */
  status?: readonly NodeStatus[]
}

const VISIBLE_STATUSES: readonly NodeStatus[] = [
  "stable",
  "experimental",
  "deprecated",
]

export class NodeRegistry {
  private readonly definitions = new Map<NodeTypeId, NodeDefinition>()

  /**
   * Both projections are derived from the same immutable definitions, so they
   * are computed once and thrown away only when something registers. Without
   * this the palette rebuilds on every keystroke in the search box, for every
   * user, on every render.
   */
  private paletteCache: readonly PaletteSectionView[] | null = null
  private fullPaletteCache: readonly PaletteSectionView[] | null = null
  private searchCache: readonly SearchRecord[] | null = null

  register(definition: NodeDefinition): this {
    const existing = this.definitions.get(definition.type)
    if (
      existing &&
      existing !== definition &&
      process.env.NODE_ENV === "production"
    ) {
      // Two *different* definitions claiming one type is a duplicated file or a
      // copy-paste that lost its rename. Silently keeping one would mean a node
      // whose behaviour depends on module import order.
      //
      // Outside production the newer definition replaces the older instead.
      // Editing a definition file makes HMR re-run it against a registry that
      // survived the reload, so the edited file arrives as a new object under
      // the same type — and throwing there broke the editor on every save.
      // Re-registering the identical object was already a no-op.
      throw new NodeRegistryError(
        `Node type "${definition.type}" is already registered.`
      )
    }
    this.definitions.set(definition.type, definition)
    this.invalidate()
    return this
  }

  registerAll(definitions: readonly NodeDefinition[]): this {
    for (const definition of definitions) this.register(definition)
    return this
  }

  has(type: NodeTypeId): boolean {
    return this.definitions.has(type)
  }

  get(type: NodeTypeId): NodeDefinition | undefined {
    return this.definitions.get(type)
  }

  /**
   * For call sites that cannot proceed without the definition. A saved graph
   * naming an unknown type is a real possibility — a node removed between
   * deploys — so the canvas should use `get` and render a placeholder, while
   * the executor uses this and refuses the run.
   */
  require(type: NodeTypeId): NodeDefinition {
    const definition = this.definitions.get(type)
    if (!definition) {
      throw new NodeRegistryError(`Unknown node type "${type}".`)
    }
    return definition
  }

  all(): readonly NodeDefinition[] {
    return [...this.definitions.values()]
  }

  list(filter: ListFilter = {}): readonly NodeDefinition[] {
    const statuses = filter.status ?? VISIBLE_STATUSES
    return this.all().filter((definition) => {
      if (!statuses.includes(definition.status)) return false
      if (filter.domain && definition.domain !== filter.domain) return false
      if (filter.group && definition.category.group !== filter.group)
        return false
      return true
    })
  }

  /**
   * The add-node menu, sections and groups in curated order. With
   * `includeEmptyGroups`, curated groups nothing is registered under yet are
   * listed too.
   */
  palette(
    options: { includeEmptyGroups?: boolean } = {}
  ): readonly PaletteSectionView[] {
    if (options.includeEmptyGroups) {
      this.fullPaletteCache ??= this.buildPalette(true)
      return this.fullPaletteCache
    }
    this.paletteCache ??= this.buildPalette(false)
    return this.paletteCache
  }

  /**
   * Ranked lookup over labels, keywords and descriptions. A prefix match on the
   * label outranks a keyword hit, which outranks a description hit — so typing
   * "gem" surfaces Gemini rather than every node whose description happens to
   * mention it.
   */
  search(query: string, limit = 20): readonly PaletteEntry[] {
    const needle = query.trim().toLowerCase()
    if (needle.length === 0) return []

    if (!this.searchCache) this.searchCache = this.buildSearchIndex()

    const hits: { entry: PaletteEntry; score: number }[] = []
    for (const record of this.searchCache) {
      const score = scoreRecord(record, needle)
      if (score > 0) hits.push({ entry: record.entry, score })
    }

    return hits
      .sort(
        (a, b) =>
          b.score - a.score || a.entry.label.localeCompare(b.entry.label)
      )
      .slice(0, limit)
      .map((hit) => hit.entry)
  }

  private invalidate(): void {
    this.paletteCache = null
    this.fullPaletteCache = null
    this.searchCache = null
  }

  private buildPalette(
    includeEmptyGroups: boolean
  ): readonly PaletteSectionView[] {
    const byGroup = new Map<string, PaletteEntry[]>()

    for (const definition of this.list()) {
      const entries = paletteEntriesFor(definition)
      if (entries.length === 0) continue
      const groupId = definition.category.group
      const bucket = byGroup.get(groupId)
      if (bucket) bucket.push(...entries)
      else byGroup.set(groupId, [...entries])
    }

    const groupViews: PaletteGroupView[] = []
    for (const [groupId, entries] of byGroup) {
      // An unknown group still gets a row, synthesised into "Other", so a node
      // shipped ahead of its menu entry is findable rather than invisible.
      const group = findPaletteGroup(groupId) ?? {
        id: groupId,
        label: groupId,
        section: OTHER_SECTION_ID,
        order: Number.MAX_SAFE_INTEGER,
      }
      groupViews.push({ group, entries })
    }
    if (includeEmptyGroups) {
      for (const group of PALETTE_GROUPS) {
        if (!byGroup.has(group.id)) groupViews.push({ group, entries: [] })
      }
    }

    return PALETTE_SECTIONS.map((section) => ({
      section,
      groups: groupViews
        .filter((view) => view.group.section === section.id)
        .sort((a, b) => a.group.order - b.group.order),
    })).filter((view) => view.groups.length > 0)
  }

  private buildSearchIndex(): readonly SearchRecord[] {
    const records: SearchRecord[] = []
    for (const definition of this.list()) {
      for (const entry of paletteEntriesFor(definition)) {
        records.push({
          entry,
          label: entry.label.toLowerCase(),
          keywords: entry.keywords.map((keyword) => keyword.toLowerCase()),
          description: entry.description.toLowerCase(),
        })
      }
    }
    return records
  }
}

type SearchRecord = {
  entry: PaletteEntry
  label: string
  keywords: readonly string[]
  description: string
}

function scoreRecord(record: SearchRecord, needle: string): number {
  if (record.label === needle) return 100
  if (record.label.startsWith(needle)) return 80
  if (record.label.includes(needle)) return 60
  if (record.keywords.some((keyword) => keyword.startsWith(needle))) return 40
  if (record.keywords.some((keyword) => keyword.includes(needle))) return 30
  if (record.description.includes(needle)) return 10
  return 0
}

/**
 * A node's rows in the menu.
 *
 * A node whose variants are listed contributes one row per variant and none for
 * itself — nobody looks for "LLM Call", they look for "Gemini 3.5 Flash". A
 * node without listed variants contributes exactly one row.
 */
export function paletteEntriesFor(
  definition: NodeDefinition
): readonly PaletteEntry[] {
  const base: Omit<PaletteEntry, "label" | "description" | "icon"> = {
    type: definition.type,
    status: definition.status,
    domain: definition.domain,
    keywords: definition.keywords,
  }

  const variants = definition.variants
  if (!variants?.listInPalette) {
    return [
      {
        ...base,
        label: definition.label,
        description: definition.description,
        icon: definition.icon,
      },
    ]
  }

  return variants.options
    .filter((variant) => (variant.status ?? definition.status) !== "hidden")
    .map((variant) => ({
      ...base,
      variantId: variant.id,
      label: variant.label,
      description: variant.description ?? definition.description,
      icon: variant.icon ?? definition.icon,
      badge: variant.badge,
      status: variant.status ?? definition.status,
      // A variant is found by its own name, its node's keywords, and its
      // capability tags — "vision" should surface the models that have it.
      keywords: [
        ...definition.keywords,
        ...(variant.keywords ?? []),
        ...(variant.capabilities ?? []),
        variant.id,
      ],
    }))
}

/** Convenience for a palette entry the user picked, back to what to place. */
export function variantOf(
  definition: NodeDefinition,
  entry: PaletteEntry
): NodeVariant | undefined {
  return definition.variants?.options.find(
    (variant) => variant.id === entry.variantId
  )
}

/**
 * The process-wide catalogue. Definition modules call `nodeRegistry.register`
 * at import time; `nodes/index.ts` importing them all is what populates it.
 */
export const nodeRegistry = new NodeRegistry()

/** Re-exported so a palette consumer needs one import, not three. */
export {
  PALETTE_GROUPS,
  PALETTE_SECTIONS,
  findPaletteGroup,
  findPaletteSection,
}
