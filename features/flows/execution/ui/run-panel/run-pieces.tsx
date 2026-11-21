"use client"

import { useEffect, useState } from "react"
import { Check, CircleSlash, Minus, X } from "lucide-react"

import { cn } from "@/lib/utils"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
// Registers every node type, so a tile resolves its icon and accent even when
// nothing else on the page has touched the registry yet.
import "@/features/flows/nodes/definitions"
import {
  NODE_DOMAINS,
  NODE_RUN_STATE_SPECS,
  nodeRegistry,
  type NodeRunState,
} from "@/features/flows/nodes/registries"
import { Icon } from "@/features/flows/nodes/ui/icons"

import type { RunActor, RunStatus } from "../../history/types"
import {
  formatDuration,
  formatRelative,
  formatTimestamp,
  RUN_STATUS_SPECS,
} from "./format"

/** The node's icon on its domain accent, as the palette and canvas show it. */
export function NodeTile({
  nodeType,
  icon,
  state,
  live,
  className,
}: {
  nodeType: string
  icon?: string
  state: NodeRunState
  /** Spin only while the run itself is live; a run that ended stops spinning. */
  live: boolean
  className?: string
}) {
  const definition = nodeRegistry.get(nodeType)
  const accent = definition ? NODE_DOMAINS[definition.domain].accent : "#71717a"
  // A run marks its whole graph `queued` the moment it starts, so `queued`
  // means "waiting its turn" and reads as dimmed — only real work spins.
  const spinning = live && state === "running"
  const reached = state !== "idle" && state !== "queued"

  return (
    <span
      className={cn(
        "relative flex size-7 shrink-0 items-center justify-center rounded-md text-white transition-opacity",
        !reached && "opacity-40",
        className
      )}
      style={{ backgroundColor: accent }}
    >
      {spinning ? (
        <Spinner className="size-3.5" />
      ) : (
        <Icon name={icon ?? definition?.icon} className="size-3.5" />
      )}
      <StateMark state={state} live={live} />
    </span>
  )
}

/** A small corner mark: the outcome at a glance, without reading the row. */
function StateMark({ state, live }: { state: NodeRunState; live: boolean }) {
  const mark =
    state === "succeeded" ? (
      <Check className="size-2.5" strokeWidth={3} />
    ) : state === "failed" ? (
      <X className="size-2.5" strokeWidth={3} />
    ) : state === "stopped" ? (
      <CircleSlash className="size-2.5" strokeWidth={3} />
    ) : state === "skipped" ? (
      <Minus className="size-2.5" strokeWidth={3} />
    ) : null

  if (!mark || (live && state === "running")) return null

  return (
    <span
      className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full text-white ring-2 ring-sidebar"
      style={{ backgroundColor: NODE_RUN_STATE_SPECS[state].color }}
      aria-label={NODE_RUN_STATE_SPECS[state].label}
    >
      {mark}
    </span>
  )
}

export function RunStatusBadge({
  status,
  className,
}: {
  status: RunStatus
  className?: string
}) {
  const spec = RUN_STATUS_SPECS[status]
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium",
        className
      )}
      style={{
        color: spec.color,
        borderColor: `${spec.color}40`,
        backgroundColor: `${spec.color}14`,
      }}
    >
      <span
        className={cn("size-1.5 rounded-full", spec.live && "animate-pulse")}
        style={{ backgroundColor: spec.color }}
      />
      {spec.label}
    </span>
  )
}

export function ActorAvatar({
  actor,
  className,
}: {
  actor: RunActor | null
  className?: string
}) {
  const name = actor?.name ?? "Automation"
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Avatar className={cn("size-5", className)}>
            {actor?.avatar ? <AvatarImage src={actor.avatar} alt="" /> : null}
            <AvatarFallback className="text-[9px]">
              {initialsOf(name)}
            </AvatarFallback>
          </Avatar>
        }
      />
      <TooltipContent>Run by {name}</TooltipContent>
    </Tooltip>
  )
}

function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  )
}

/**
 * A run's duration that keeps counting while the run is live, then settles on
 * the recorded value. Ticks once a second, only while live.
 */
export function RunDuration({
  startedAt,
  durationMs,
  live,
  fallback = null,
}: {
  startedAt: Date | null | undefined
  durationMs: number | null | undefined
  live: boolean
  /** Shown while there is nothing to time yet, e.g. a run still queued. */
  fallback?: string | null
}) {
  const now = useNow(live && Boolean(startedAt))
  const ms =
    live && startedAt ? now - new Date(startedAt).getTime() : durationMs
  const text = formatDuration(ms)
  return text ? <span className="tabular-nums">{text}</span> : fallback
}

/** "3m ago", kept fresh, with the exact time on hover. */
export function RelativeTime({
  date,
  className,
}: {
  date: Date
  className?: string
}) {
  // Re-render every 30s so "just now" does not stay "just now" all afternoon.
  useNow(true, 30_000)
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <time dateTime={new Date(date).toISOString()} className={className}>
            {formatRelative(date)}
          </time>
        }
      />
      <TooltipContent>{formatTimestamp(date)}</TooltipContent>
    </Tooltip>
  )
}

function useNow(active: boolean, intervalMs = 1_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [active, intervalMs])
  return now
}
