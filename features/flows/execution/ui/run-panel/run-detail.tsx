"use client"

import { useMemo, useState } from "react"
import { AlertCircle, ChevronRight } from "lucide-react"

import { cn } from "@/lib/utils"
import { Skeleton } from "@/components/ui/skeleton"
import {
  NODE_RUN_STATE_SPECS,
  type NodeRunState,
} from "@/features/flows/nodes/registries"
import type { RunStep } from "@/trigger/workflow-run"

import type {
  NodeExecution,
  RunStatus,
  RunSummary,
  RunTrace,
  RunTraceStep,
} from "../../history/types"
import {
  realtimeRunStatus,
  stepsOf,
  useRealtimeRunFor,
  type WorkflowRun,
} from "../run-provider"
import { formatCost, formatDuration } from "./format"
import {
  ActorAvatar,
  NodeTile,
  RelativeTime,
  RunDuration,
  RunStatusBadge,
} from "./run-pieces"
import { useRunTrace } from "./use-run-data"
import { PortValues, Section } from "./value-view"

/**
 * Everything one run did, live or stored.
 *
 * Two sources, each authoritative for something different:
 *
 * - **Realtime** (the Trigger.dev subscription) is the only one that moves
 *   while the run is in flight: node states, durations, fan-out progress. It
 *   carries no values — metadata is capped at 256KB.
 * - **The trace** (Postgres, via `getRunTraceAction`) has every input, output
 *   and error, and is the record once the run ends. A canceled run's realtime
 *   steps are frozen mid-flight; its trace rows were closed as `stopped`.
 *
 * So: realtime state while live, trace state after, trace values always. The
 * trace is refetched whenever realtime says a node changed, which is how an
 * output appears under its node moments after the node finishes.
 */
export function RunDetail({
  workflowId,
  runId,
  summary,
}: {
  workflowId: string
  /** `workflow_runs.id`. */
  runId: string
  /** What the caller already knows, so the header renders before the trace. */
  summary?: Partial<RunSummary>
}) {
  const realtime = useRealtimeRunFor(runId)
  const realtimeStatus = realtime ? realtimeRunStatus(realtime) : undefined
  const live = realtimeStatus === "queued" || realtimeStatus === "running"

  // Moves on every node transition, and once more when the run settles, so
  // the trace refetch tracks the run without polling.
  const traceVersion = useMemo(
    () =>
      realtime
        ? `${realtimeStatus}|${stepsOf(realtime)
            .map((step) => step.state)
            .join(",")}`
        : "",
    [realtime, realtimeStatus]
  )
  const traceState = useRunTrace(workflowId, runId, traceVersion)
  const trace = "trace" in traceState ? traceState.trace : undefined

  // The trace is the record once a run ends — except when Trigger.dev already
  // knows it ended and the row has not caught up: a run that expired in the
  // queue, crashed, or was stopped from another tab stays `queued`/`running`
  // in Postgres until the stale-run sweep closes it. A run is never shown as
  // live once realtime says it is over.
  const storedStatus = trace?.run.status ?? summary?.status
  const storedLive = storedStatus === "queued" || storedStatus === "running"
  const status: RunStatus | undefined =
    live || (realtimeStatus && (storedLive || !storedStatus))
      ? realtimeStatus
      : storedStatus
  const steps = useMemo(
    () => mergeSteps(trace, realtime, live),
    [trace, realtime, live]
  )

  const run = trace?.run ?? summary
  const startedAt = realtime?.startedAt ?? run?.startedAt
  const error = trace?.run.error ?? (live ? undefined : summary?.error)

  return (
    <div className="flex flex-col gap-4">
      <RunHeader
        status={status}
        live={live}
        createdAt={run?.createdAt ?? realtime?.createdAt}
        startedAt={startedAt}
        durationMs={run?.durationMs}
        costUsdMicros={run?.costUsdMicros}
        actor={run?.actor}
      />

      {error && !live ? (
        <div
          role="alert"
          className="flex gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <p className="min-w-0 break-words whitespace-pre-wrap">{error}</p>
        </div>
      ) : null}

      <section className="flex flex-col gap-1" aria-label="Steps">
        <h3 className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
          Steps
        </h3>
        {steps.length === 0 ? (
          traceState.status === "error" ? (
            <p className="px-1 text-xs text-destructive">{traceState.error}</p>
          ) : traceState.status === "ready" ? (
            <p className="px-1 text-xs text-muted-foreground">
              This run never reached any nodes.
            </p>
          ) : (
            <StepsSkeleton />
          )
        ) : (
          <ol className="flex flex-col gap-0.5">
            {steps.map((step) => (
              <StepRow key={step.nodeId} step={step} live={live} />
            ))}
          </ol>
        )}
      </section>

      {trace && !live ? (
        <>
          {trace.run.input && Object.keys(trace.run.input).length > 0 ? (
            <Section title="Run input" defaultOpen={false}>
              <PortValues
                values={trace.run.input}
                emptyText="No input."
                codeKeys
              />
            </Section>
          ) : null}
          {trace.run.output && Object.keys(trace.run.output).length > 0 ? (
            <Section title="Run output">
              <PortValues
                values={trace.run.output}
                emptyText="No output."
                codeKeys
              />
            </Section>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

function RunHeader({
  status,
  live,
  createdAt,
  startedAt,
  durationMs,
  costUsdMicros,
  actor,
}: {
  status?: RunStatus
  live: boolean
  createdAt?: Date
  startedAt?: Date | null
  durationMs?: number | null
  costUsdMicros?: number | null
  actor?: RunSummary["actor"]
}) {
  const cost = formatCost(costUsdMicros)
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-background/40 p-3">
      <div className="flex items-center justify-between gap-2">
        {status ? (
          <RunStatusBadge status={status} />
        ) : (
          <Skeleton className="h-5 w-20" />
        )}
        {actor !== undefined ? <ActorAvatar actor={actor} /> : null}
      </div>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <Stat label="Started">
          {createdAt ? <RelativeTime date={createdAt} /> : "—"}
        </Stat>
        <Stat label="Duration">
          <RunDuration
            startedAt={startedAt}
            durationMs={durationMs}
            live={live}
            fallback="—"
          />
        </Stat>
        <Stat label="Cost">{cost ?? "—"}</Stat>
      </dl>
    </div>
  )
}

function Stat({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="truncate font-medium">{children}</dd>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Steps                                                                      */
/* -------------------------------------------------------------------------- */

type StepView = {
  nodeId: string
  nodeType: string
  label: string
  icon?: string
  state: NodeRunState
  durationMs?: number
  error?: string
  progress?: { completed: number; total: number }
  portLabels: Record<string, string>
  /** Undefined until the trace has loaded. */
  executions?: NodeExecution[]
}

function mergeSteps(
  trace: RunTrace | undefined,
  realtime: WorkflowRun | undefined,
  live: boolean
): StepView[] {
  const realtimeSteps = realtime ? stepsOf(realtime) : []
  const byNode = new Map<string, RunStep>(
    realtimeSteps.map((step) => [step.nodeId, step])
  )

  if (!trace) {
    // Realtime only: the trace is still loading. Labels and states are enough
    // to paint the list; values arrive with the trace.
    return realtimeSteps.map((step) => ({
      nodeId: step.nodeId,
      nodeType: step.nodeType,
      label: step.label,
      state: step.state,
      durationMs: step.durationMs,
      error: step.error,
      progress: progressOf(realtime, step),
      portLabels: {},
    }))
  }

  return trace.steps.map((step) => {
    const stored = storedOutcome(step)
    const now = live ? byNode.get(step.nodeId) : undefined
    return {
      nodeId: step.nodeId,
      nodeType: step.nodeType,
      label: step.label,
      icon: step.icon,
      state: now?.state ?? stored.state,
      durationMs: now?.durationMs ?? stored.durationMs,
      error: now?.error ?? stored.error,
      progress: now ? progressOf(realtime, now) : undefined,
      portLabels: step.portLabels,
      executions: step.executions,
    }
  })
}

/** Live fan-out progress: the step carries the total, metadata the count. */
function progressOf(run: WorkflowRun | undefined, step: RunStep) {
  const completed = run?.metadata?.[`progress:${step.nodeId}`]
  return step.progress && typeof completed === "number"
    ? { completed, total: step.progress.total }
    : step.progress
}

/** One node's outcome from its trace rows; a fan-out folds into one state. */
function storedOutcome(step: RunTraceStep): {
  state: NodeRunState
  durationMs?: number
  error?: string
} {
  const runs = step.executions
  if (runs.length === 0) return { state: "idle" }
  if (runs.length === 1) {
    const [only] = runs
    return {
      state: only.state,
      durationMs: only.durationMs ?? undefined,
      error: only.error ?? undefined,
    }
  }

  const states = new Set(runs.map((run) => run.state))
  const state: NodeRunState = states.has("failed")
    ? "failed"
    : states.has("running") || states.has("queued")
      ? "running"
      : states.has("stopped")
        ? "stopped"
        : "succeeded"

  // Items run in parallel, so the node took as long as its slowest item.
  const durationMs = Math.max(0, ...runs.map((run) => run.durationMs ?? 0))
  const failed = runs.filter((run) => run.state === "failed")
  return {
    state,
    durationMs: durationMs || undefined,
    error: failed.length
      ? `${failed.length} of ${runs.length} items failed. ${failed[0].error ?? ""}`.trim()
      : undefined,
  }
}

function StepRow({ step, live }: { step: StepView; live: boolean }) {
  const [open, setOpen] = useState(false)
  const spec = NODE_RUN_STATE_SPECS[step.state]
  // Every node is `queued` from the moment the run starts; only `running` is
  // work in progress. Queued reads as waiting, dimmed, like a node not reached.
  const running = live && step.state === "running"
  const waiting = live && step.state === "queued"
  const reached = step.state !== "idle" && step.state !== "queued"
  const duration = formatDuration(step.durationMs)

  return (
    <li className="flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className={cn(
          "group flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-accent",
          open && "bg-accent"
        )}
      >
        <NodeTile
          nodeType={step.nodeType}
          icon={step.icon}
          state={step.state}
          live={live}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            className={cn(
              "truncate text-sm font-medium",
              !reached && "text-muted-foreground",
              step.state === "failed" && "text-destructive"
            )}
          >
            {step.label}
          </span>
          {running && step.progress ? (
            <ProgressBar progress={step.progress} />
          ) : (
            <span className="truncate text-[11px] text-muted-foreground">
              {running
                ? "Running…"
                : waiting
                  ? "Waiting"
                  : reached
                    ? spec.label
                    : "Not run"}
            </span>
          )}
        </span>
        {duration ? (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {duration}
          </span>
        ) : null}
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100",
            open && "rotate-90 opacity-100"
          )}
        />
      </button>
      {open ? <StepDetail step={step} live={live} /> : null}
    </li>
  )
}

function ProgressBar({
  progress,
}: {
  progress: { completed: number; total: number }
}) {
  const percent = progress.total
    ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
    : 0
  return (
    <span className="mt-1 flex items-center gap-2">
      <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
        <span
          className="block h-full rounded-full bg-blue-500 transition-[width] duration-300"
          style={{ width: `${percent}%` }}
        />
      </span>
      <span className="text-[11px] text-muted-foreground tabular-nums">
        {progress.completed}/{progress.total}
      </span>
    </span>
  )
}

function StepDetail({ step, live }: { step: StepView; live: boolean }) {
  const executions = step.executions
  const [item, setItem] = useState(0)

  if (!executions) {
    return (
      <div className="ml-10 flex flex-col gap-2 py-2 pr-1">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-12 w-full" />
      </div>
    )
  }

  if (executions.length === 0) {
    return (
      <p className="ml-10 py-2 pr-1 text-xs text-muted-foreground">
        {live
          ? "This node has not started yet."
          : "This node did not run. A node it depends on stopped first."}
      </p>
    )
  }

  const selected = executions[Math.min(item, executions.length - 1)]
  const outputs = selected.outputs ?? {}
  const hasOutputs = Object.keys(outputs).length > 0
  const pending = selected.state === "queued" || selected.state === "running"
  const cost = formatCost(selected.costUsdMicros)
  const duration = formatDuration(selected.durationMs)

  return (
    <div className="ml-10 flex flex-col gap-3 border-l py-2 pr-1 pl-3">
      {executions.length > 1 ? (
        <ItemPicker
          executions={executions}
          selected={item}
          onSelect={setItem}
        />
      ) : null}

      {selected.error ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-xs break-words whitespace-pre-wrap text-destructive">
          {selected.error}
        </div>
      ) : null}

      {pending && live ? (
        <p className="text-xs text-muted-foreground">Waiting for output…</p>
      ) : hasOutputs ? (
        <Section title="Output">
          <PortValues
            values={outputs}
            labels={step.portLabels}
            emptyText="No output."
          />
        </Section>
      ) : null}

      <Section title="Input" defaultOpen={!hasOutputs && !selected.error}>
        <PortValues
          values={selected.inputs}
          labels={step.portLabels}
          emptyText="This node takes no input."
        />
      </Section>

      {duration || cost || selected.attempt > 1 ? (
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {duration ? <span>Took {duration}</span> : null}
          {cost ? <span>Cost {cost}</span> : null}
          {selected.attempt > 1 ? (
            <span>Attempt {selected.attempt}</span>
          ) : null}
        </p>
      ) : null}
    </div>
  )
}

function ItemPicker({
  executions,
  selected,
  onSelect,
}: {
  executions: NodeExecution[]
  selected: number
  onSelect: (index: number) => void
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[11px] text-muted-foreground">
        Ran once per item · {executions.length} items
      </p>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Items">
        {executions.map((execution, index) => (
          <button
            key={execution.id}
            type="button"
            aria-pressed={index === selected}
            aria-label={`Item ${(execution.itemIndex ?? index) + 1}, ${NODE_RUN_STATE_SPECS[execution.state].label}`}
            onClick={() => onSelect(index)}
            className={cn(
              "flex h-6 min-w-6 items-center justify-center gap-1 rounded border px-1.5 text-[11px] tabular-nums transition-colors hover:bg-accent",
              index === selected && "border-foreground/40 bg-accent"
            )}
          >
            <span
              className="size-1.5 rounded-full"
              style={{
                backgroundColor: NODE_RUN_STATE_SPECS[execution.state].color,
              }}
            />
            {(execution.itemIndex ?? index) + 1}
          </button>
        ))}
      </div>
    </div>
  )
}

function StepsSkeleton() {
  return (
    <div className="flex flex-col gap-1.5 px-1.5 py-1">
      {[0, 1, 2].map((key) => (
        <div key={key} className="flex items-center gap-2.5">
          <Skeleton className="size-7 rounded-md" />
          <div className="flex flex-1 flex-col gap-1">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-2.5 w-14" />
          </div>
        </div>
      ))}
    </div>
  )
}
