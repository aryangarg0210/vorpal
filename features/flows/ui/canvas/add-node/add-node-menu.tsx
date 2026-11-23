"use client"

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react"
import { ChevronRight, Clock, Search, X } from "lucide-react"

import { cn } from "@/lib/utils"
import { Icon } from "@/features/flows/nodes/ui/icons"
import {
  findPaletteGroup,
  nodeRegistry,
  paletteEntriesFor,
  PALETTE_GROUPS,
  PALETTE_SECTIONS,
  type PaletteEntry,
  type PaletteGroup,
  type PaletteSection,
} from "@/features/flows/nodes/registries"
import { useRecentNodes, type RecentNode } from "./recent-nodes"

type MenuGroup = { group: PaletteGroup; entries: readonly PaletteEntry[] }
type MenuSection = { section: PaletteSection; groups: readonly MenuGroup[] }

const ITEM_ATTR = "data-add-node-item"

type AddNodeMenuProps = {
  onPick: (entry: PaletteEntry) => void
  onClose: () => void
  inputRef: RefObject<HTMLInputElement | null>
}

export function AddNodeMenu({ onPick, onClose, inputRef }: AddNodeMenuProps) {
  const [query, setQuery] = useState("")
  const [openGroup, setOpenGroup] = useState<{
    id: string
    row: HTMLElement
  } | null>(null)

  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const [sections] = useState(buildSections)
  const recent = useRecentEntries()

  const trimmed = query.trim()
  const results = useMemo(
    () => (trimmed ? nodeRegistry.search(trimmed) : []),
    [trimmed]
  )

  const activeGroup = openGroup
    ? sections
        .flatMap((section) => section.groups)
        .find((view) => view.group.id === openGroup.id)
    : undefined

  function focusFirstItem() {
    listRef.current?.querySelector<HTMLElement>(`[${ITEM_ATTR}]`)?.focus()
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      focusFirstItem()
    } else if (event.key === "Enter" && results[0]) {
      event.preventDefault()
      onPick(results[0])
    }
  }

  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const moved = moveFocus(
        event.currentTarget,
        event.key === "ArrowDown" ? 1 : -1
      )
      if (!moved && event.key === "ArrowUp") inputRef.current?.focus()
    }
  }

  return (
    <div ref={rootRef} className="relative flex flex-col">
      <div className="flex items-center gap-2 border-b px-3">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setOpenGroup(null)
          }}
          onKeyDown={onInputKeyDown}
          placeholder="Search nodes or models…"
          aria-label="Search nodes or models"
          className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        <button
          type="button"
          onClick={() => {
            if (query) {
              setQuery("")
              inputRef.current?.focus()
            } else {
              onClose()
            }
          }}
          aria-label={query ? "Clear search" : "Close"}
          className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      <div
        ref={listRef}
        role="menu"
        aria-label="Add a node"
        onKeyDown={onListKeyDown}
        className="max-h-[min(26rem,60vh)] overflow-y-auto overscroll-contain p-1.5"
        onScroll={() => setOpenGroup(null)}
      >
        {trimmed ? (
          <SearchResults query={trimmed} results={results} onPick={onPick} />
        ) : (
          <>
            {recent.length > 0 ? (
              <Section label="Recent" icon={<Clock aria-hidden />}>
                {recent.map((entry) => (
                  <EntryRow
                    key={entryKey(entry)}
                    entry={entry}
                    onPick={onPick}
                    onPointerEnter={() => setOpenGroup(null)}
                    showIcon
                  />
                ))}
              </Section>
            ) : null}

            {sections.map(({ section, groups }) => (
              <Section
                key={section.id}
                label={section.label}
                icon={<Icon name={section.icon} />}
              >
                {groups.map((view) => (
                  <GroupRow
                    key={view.group.id}
                    view={view}
                    open={openGroup?.id === view.group.id}
                    onOpen={(row) => setOpenGroup({ id: view.group.id, row })}
                  />
                ))}
              </Section>
            ))}
          </>
        )}
      </div>

      {activeGroup && openGroup && !trimmed ? (
        <Submenu
          view={activeGroup}
          row={openGroup.row}
          rootRef={rootRef}
          onPick={onPick}
          onBack={() => {
            openGroup.row.focus()
            setOpenGroup(null)
          }}
        />
      ) : null}
    </div>
  )
}

const ROW_CLASS =
  "flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none transition-colors select-none hover:bg-accent focus-visible:bg-accent data-[open=true]:bg-accent [&_svg]:size-4 [&_svg]:shrink-0"

function Section({
  label,
  icon,
  children,
}: {
  label: string | null
  icon?: ReactNode
  children: ReactNode
}) {
  return (
    <div role="group" aria-label={label ?? undefined} className="pb-1">
      {label ? (
        <div className="flex items-center gap-1.5 px-2 pt-2 pb-1 text-[11px] font-medium tracking-wider text-muted-foreground uppercase [&_svg]:size-3.5">
          {icon}
          {label}
        </div>
      ) : null}
      {children}
    </div>
  )
}

function EntryRow({
  entry,
  onPick,
  onPointerEnter,
  showIcon = false,
  trailing,
}: {
  entry: PaletteEntry
  onPick: (entry: PaletteEntry) => void
  onPointerEnter?: () => void
  showIcon?: boolean
  trailing?: ReactNode
}) {
  return (
    <button
      type="button"
      role="menuitem"
      {...{ [ITEM_ATTR]: "" }}
      onClick={() => onPick(entry)}
      onPointerEnter={onPointerEnter}
      title={entry.description}
      className={ROW_CLASS}
    >
      {showIcon ? (
        <Icon name={entry.icon} className="text-muted-foreground" />
      ) : null}
      <span className="min-w-0 flex-1 truncate">{entry.label}</span>
      {entry.badge ? <Badge>{entry.badge}</Badge> : null}
      {trailing}
    </button>
  )
}

function GroupRow({
  view,
  open,
  onOpen,
}: {
  view: MenuGroup
  open: boolean
  onOpen: (row: HTMLElement) => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={open}
      data-open={open}
      {...{ [ITEM_ATTR]: "" }}
      onPointerEnter={(event) => onOpen(event.currentTarget)}
      onClick={(event) => onOpen(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" || event.key === "Enter") {
          event.preventDefault()
          onOpen(event.currentTarget)
          requestAnimationFrame(() =>
            document
              .querySelector<HTMLElement>(
                `[data-add-node-submenu] [${ITEM_ATTR}]`
              )
              ?.focus()
          )
        }
      }}
      className={cn(
        ROW_CLASS,
        view.entries.length === 0 && "text-muted-foreground"
      )}
    >
      <span className="min-w-0 flex-1 truncate">{view.group.label}</span>
      <ChevronRight className="text-muted-foreground" aria-hidden />
    </button>
  )
}

function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-sm bg-muted px-1.5 py-px text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
      {children}
    </span>
  )
}

const SUBMENU_GAP = 8
const VIEWPORT_MARGIN = 8

// Not portalled: a click in a portalled submenu would close the popover.
function Submenu({
  view,
  row,
  rootRef,
  onPick,
  onBack,
}: {
  view: MenuGroup
  row: HTMLElement
  rootRef: RefObject<HTMLDivElement | null>
  onPick: (entry: PaletteEntry) => void
  onBack: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState<number | null>(null)

  useLayoutEffect(() => {
    const root = rootRef.current
    const menu = ref.current
    if (!root || !menu) return
    const rootTop = root.getBoundingClientRect().top
    const rowTop = row.getBoundingClientRect().top
    const wanted = rowTop - rootTop - 6
    const maxTop =
      window.innerHeight - VIEWPORT_MARGIN - menu.offsetHeight - rootTop
    setTop(Math.max(-rootTop + VIEWPORT_MARGIN, Math.min(wanted, maxTop)))
  }, [row, rootRef, view])

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={view.group.label}
      data-add-node-submenu=""
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault()
          moveFocus(event.currentTarget, event.key === "ArrowDown" ? 1 : -1)
        } else if (event.key === "ArrowLeft" || event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          onBack()
        }
      }}
      style={{
        top: top ?? 0,
        left: `calc(100% + ${SUBMENU_GAP}px)`,
        visibility: top === null ? "hidden" : undefined,
      }}
      className={cn(
        "absolute w-56 rounded-xl bg-popover p-1.5 text-popover-foreground",
        MENU_SURFACE_CLASS
      )}
    >
      <div className="px-2 pt-1 pb-1 text-sm font-semibold">
        {view.group.label}
      </div>
      {view.entries.length > 0 ? (
        view.entries.map((entry) => (
          <EntryRow key={entryKey(entry)} entry={entry} onPick={onPick} />
        ))
      ) : (
        <div className="px-2 py-1.5 text-sm text-muted-foreground">
          Coming soon
        </div>
      )}
    </div>
  )
}

export const MENU_SURFACE_CLASS =
  "shadow-[0_24px_56px_-12px_rgb(0_0_0/0.28),0_8px_20px_-8px_rgb(0_0_0/0.16)] ring-1 ring-black/[0.07] dark:shadow-[0_24px_56px_-12px_rgb(0_0_0/0.75),0_8px_20px_-8px_rgb(0_0_0/0.5)] dark:ring-white/10"

function SearchResults({
  query,
  results,
  onPick,
}: {
  query: string
  results: readonly PaletteEntry[]
  onPick: (entry: PaletteEntry) => void
}) {
  if (results.length === 0) {
    return (
      <div className="px-2 py-6 text-center text-sm text-muted-foreground">
        No nodes match “{query}”
      </div>
    )
  }

  return (
    <div role="group" aria-label="Results">
      {results.map((entry) => (
        <EntryRow
          key={entryKey(entry)}
          entry={entry}
          onPick={onPick}
          showIcon
          trailing={
            <span className="shrink-0 text-xs text-muted-foreground">
              {groupLabelOf(entry)}
            </span>
          }
        />
      ))}
    </div>
  )
}

function buildSections(): readonly MenuSection[] {
  const registered = new Map(
    nodeRegistry
      .palette()
      .flatMap((section) => section.groups)
      .map((view) => [view.group.id, view])
  )

  const groups: MenuGroup[] = PALETTE_GROUPS.map((group) => ({
    group,
    entries: registered.get(group.id)?.entries ?? [],
  }))
  for (const [id, view] of registered) {
    if (!findPaletteGroup(id)) groups.push(view)
  }

  return [...PALETTE_SECTIONS]
    .sort((a, b) => a.order - b.order)
    .map((section) => ({
      section,
      groups: groups
        .filter((view) => view.group.section === section.id)
        .sort((a, b) => a.group.order - b.group.order),
    }))
    .filter((view) => view.groups.length > 0)
}

function useRecentEntries(): readonly PaletteEntry[] {
  const recent = useRecentNodes()
  return useMemo(
    () =>
      recent
        .map(resolveRecent)
        .filter((entry): entry is PaletteEntry => entry !== undefined),
    [recent]
  )
}

function resolveRecent(node: RecentNode): PaletteEntry | undefined {
  const definition = nodeRegistry.get(node.type)
  if (!definition) return undefined
  return paletteEntriesFor(definition).find(
    (entry) => entry.variantId === node.variantId
  )
}

function groupLabelOf(entry: PaletteEntry): string | undefined {
  const groupId = nodeRegistry.get(entry.type)?.category.group
  return groupId ? findPaletteGroup(groupId)?.label : undefined
}

function entryKey(entry: PaletteEntry): string {
  return `${entry.type}:${entry.variantId ?? ""}`
}

function moveFocus(container: HTMLElement, step: 1 | -1): boolean {
  const items = [...container.querySelectorAll<HTMLElement>(`[${ITEM_ATTR}]`)]
  const index = items.indexOf(document.activeElement as HTMLElement)
  const next = items[index + step]
  if (index === -1) {
    items[step === 1 ? 0 : items.length - 1]?.focus()
    return items.length > 0
  }
  if (!next) return false
  next.focus()
  return true
}
