"use client"

import { useSyncExternalStore } from "react"

export type RecentNode = { type: string; variantId?: string }

const STORAGE_KEY = "vorpal.add-node.recent"
export const MAX_RECENT_NODES = 3

const EMPTY: readonly RecentNode[] = []
const listeners = new Set<() => void>()

let cachedRaw: string | null = null
let cachedList: readonly RecentNode[] = EMPTY

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

function parse(raw: string | null): readonly RecentNode[] {
  if (!raw) return EMPTY
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return EMPTY
    return value
      .filter(
        (item): item is RecentNode =>
          typeof item === "object" &&
          item !== null &&
          typeof item.type === "string" &&
          (item.variantId === undefined || typeof item.variantId === "string")
      )
      .slice(0, MAX_RECENT_NODES)
  } catch {
    return EMPTY
  }
}

function getSnapshot(): readonly RecentNode[] {
  const raw = readRaw()
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cachedList = parse(raw)
  }
  return cachedList
}

function getServerSnapshot(): readonly RecentNode[] {
  return EMPTY
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener()
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

export function useRecentNodes(): readonly RecentNode[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

export function rememberRecentNode(node: RecentNode): void {
  const next = [
    node,
    ...getSnapshot().filter(
      (item) => item.type !== node.type || item.variantId !== node.variantId
    ),
  ].slice(0, MAX_RECENT_NODES)

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    return
  }
  for (const listener of listeners) listener()
}
