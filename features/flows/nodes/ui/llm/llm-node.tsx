"use client"

import { memo, useCallback, useMemo } from "react"
import {
  useNodeConnections,
  useNodesData,
  type Node,
  type NodeProps,
} from "@xyflow/react"
import { CircleAlert, MoreHorizontal, Play, RotateCcw } from "lucide-react"

import { cn } from "@/lib/utils"

import { Alert, AlertDescription } from "@/components/ui/alert"
import type {
  NodeRunValues,
  NodeValueSource,
} from "@/features/flows/execution/node-values"
import { useNodeIssue } from "@/features/flows/execution/ui/graph-validation"
import {
  useNodeRunValues,
  useNodeRunView,
} from "@/features/flows/execution/ui/run-provider"
import {
  useFullValue,
  type FullValue,
} from "@/features/flows/execution/ui/use-full-value"
import { LLM_CHAT_NODE_TYPE } from "../../definitions/llm-chat"
import { REQUEST_NODE_TYPE } from "../../definitions/request"
import {
  isRunning,
  nodeRegistry,
  type ControlDescriptor,
  resolveNode,
  type NodeInstanceData,
  type PortGroup,
  type PortId,
  type PortValue,
  type ResolvedInputPort,
  type ResolvedOutputPort,
} from "../../registries"
import { NodeGroup } from "../node-group"
import { NodeHeader } from "../node-header"
import { NodeShell } from "../node-shell"
import { PortRow } from "../port-row"
import { useLlmNode } from "./use-llm-node"

/**
 * LLM Call — the Gemini node.
 *
 * Composes the shared chrome and adds no layout of its own: `NodeShell` for the
 * card and run glow, `NodeHeader` for the title row, `NodeGroup` for the folded
 * Settings section, `PortRow` for every field. `port-row.tsx` was written
 * against this node before it existed, so a settings knob is that row with the
 * affordances the Request node uses simply left off.
 *
 * What is specific to this node is one behaviour: the title tracks the selected
 * model. That falls out of `resolveNode`, which reads the label from the active
 * variant — the work is in `useLlmNode.setModel`, which keeps `variantId` and
 * the selector port's value in step.
 */

export type LlmNodeType = Node<NodeInstanceData, typeof LLM_CHAT_NODE_TYPE>

function LlmNodeImpl({ id, data, selected }: NodeProps<LlmNodeType>) {
  const definition = nodeRegistry.get(data?.type ?? LLM_CHAT_NODE_TYPE)

  // The latest run's state for this node, from the realtime subscription. It
  // takes precedence over `data.run`, which is local-only and never written.
  const liveRun = useNodeRunView(id)
  const issue = useNodeIssue(id)
  // What this node received and produced in the latest run, from its trace.
  const runValues = useNodeRunValues(id)

  /**
   * The stored graph is an unvalidated jsonb blob, so a node saved before a
   * field existed can arrive without it. Filling the gaps here keeps a stale
   * row rendering instead of throwing inside resolution.
   */
  const instance = useMemo<NodeInstanceData>(
    () => ({
      type: data?.type ?? LLM_CHAT_NODE_TYPE,
      schemaVersion: data?.schemaVersion ?? 1,
      variantId: data?.variantId,
      values: data?.values ?? {},
      dynamicPorts: data?.dynamicPorts ?? [],
      run: liveRun ?? data?.run ?? { state: "idle" },
      outputs: data?.outputs,
      label: data?.label,
      ui: data?.ui,
    }),
    [data, liveRun]
  )

  // Which inputs have an edge landing on them. Resolution needs this to lock a
  // wired port's editor and swap its placeholder for `connectedPlaceholder`.
  const connections = useNodeConnections({ id, handleType: "target" })
  const wiredInputs = useMemo(
    () =>
      new Set(
        connections
          .map((connection) => connection.targetHandle)
          .filter((handle): handle is string => handle != null)
      ),
    [connections]
  )
  // Which upstream port feeds each wired input, so the row can show the value
  // arriving there instead of whatever was typed before the wire went in.
  const upstreamOf = useMemo(() => {
    const map = new Map<PortId, Upstream>()
    for (const connection of connections) {
      if (connection.targetHandle && connection.sourceHandle) {
        map.set(connection.targetHandle, {
          nodeId: connection.source,
          portId: connection.sourceHandle,
        })
      }
    }
    return map
  }, [connections])

  // Resolution allocates per call and this runs for every node on every render
  // of the canvas, so memoising it is what keeps a hundred nodes cheap.
  const resolved = useMemo(
    () =>
      definition ? resolveNode(definition, instance, { wiredInputs }) : null,
    [definition, instance, wiredInputs]
  )

  // Called before the early return below, as hooks must be. Safe: the hook only
  // reads `definition` inside callbacks, which cannot fire while it is missing.
  const actions = useLlmNode(id, definition!)

  const selectorPortId = definition?.variants?.portId

  const handleCommit = useCallback(
    (portId: PortId, value: PortValue) => {
      // The model dropdown is an ordinary port, but committing it has to move
      // `variantId` too — otherwise the node keeps the old model's ports.
      if (portId === selectorPortId && typeof value === "string") {
        actions.setModel(value)
        return
      }
      actions.setValue(portId, value)
    },
    [actions, selectorPortId]
  )

  if (!definition || !resolved) {
    return (
      <NodeShell selected={selected} runState="idle">
        <NodeHeader
          title="Unknown node"
          description={`No definition is registered for "${data?.type ?? "?"}".`}
        />
      </NodeShell>
    )
  }

  const ungrouped = resolved.inputs.filter((port) => !port.group)

  // A group is rendered only when it has ports and a label. The registry
  // synthesises an unlabelled group per dynamic-port policy; this node declares
  // none, and skipping them keeps that true if it ever gains one.
  const groups = resolved.groups
    .filter((group) => group.label !== "")
    .map((group) => ({
      group,
      ports: resolved.inputs.filter((port) => port.group === group.id),
    }))
    .filter((entry) => entry.ports.length > 0)

  const running = isRunning(resolved.run.state)
  const runError =
    resolved.run.state === "failed"
      ? (liveRun?.error ?? "This step failed.")
      : null

  const renderInput = (port: ResolvedInputPort) => (
    <InputRow
      key={port.id}
      port={port}
      upstream={upstreamOf.get(port.id)}
      runValues={runValues}
      onCommit={handleCommit}
    />
  )

  return (
    <NodeShell
      selected={selected}
      runState={resolved.run.state}
      issue={issue?.message}
    >
      <NodeHeader
        title={resolved.label}
        description={resolved.variant?.description ?? definition.description}
        actions={
          <>
            {/* Inert this pass: nothing dispatches a run yet. Rendered anyway
                so the header's final shape is settled before the executor
                lands, rather than reflowing the card later. */}
            <HeaderButton label="Reset" disabled>
              <RotateCcw className="size-3.5" />
            </HeaderButton>
            <RunButton disabled running={running} />
            <HeaderButton label="More actions" disabled>
              <MoreHorizontal className="size-3.5" />
            </HeaderButton>
          </>
        }
      />

      {runError ? (
        <div className="px-3 pt-2">
          {/* The validation outline says a run would be refused; this says why
              the last one failed — a quota error, an empty reply — which is
              otherwise only in the run panel. */}
          <Alert variant="destructive" className="py-1.5" title={runError}>
            <CircleAlert />
            <AlertDescription className="line-clamp-3 text-xs break-words">
              {runError}
            </AlertDescription>
          </Alert>
        </div>
      ) : null}

      <div className="py-1">{ungrouped.map(renderInput)}</div>

      {groups.map(({ group, ports }) => (
        <NodeGroup
          key={group.id}
          label={group.label}
          open={isGroupOpen(group, instance)}
          onOpenChange={(open) => actions.setGroupOpen(group.id, open)}
        >
          <div className="pb-1">{ports.map(renderInput)}</div>
        </NodeGroup>
      ))}

      <div className="border-t border-border py-1">
        {resolved.outputs.map((port) => (
          <OutputRow key={port.id} port={port} runValues={runValues} />
        ))}
      </div>
    </NodeShell>
  )
}

/**
 * Whether a section is open.
 *
 * The instance's list wins once it exists — that is the record of what the user
 * chose. Until then the definition's `collapsed` decides, which is what opens a
 * fresh node with Settings already folded away.
 */
function isGroupOpen(group: PortGroup, instance: NodeInstanceData): boolean {
  const stored = instance.ui?.collapsedGroups
  if (stored) return !stored.includes(group.id)
  return !group.collapsed
}

function noop() {}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === ""
}

function sourcesOf(
  source: NodeValueSource | undefined
): readonly NodeValueSource[] | undefined {
  return source ? [source] : undefined
}

/** The placeholder that explains a value still on its way, or not coming. */
function statusPlaceholder(full: FullValue): string | undefined {
  if (full.status === "loading") return "Loading the full value…"
  if (full.status === "error") return full.error
  return undefined
}

/**
 * A run value shaped for a text box. A fan-out produces a list — one reply per
 * image — and a textarea renders anything that is not a string as empty, so
 * the list is numbered into one block of text instead.
 */
function displayable(
  value: unknown,
  control: ControlDescriptor | null
): PortValue {
  const textual = control?.kind === "textarea" || control?.kind === "text"
  if (!textual || typeof value === "string") return value as PortValue
  if (
    Array.isArray(value) &&
    value.every((entry) => typeof entry !== "object" || entry === null)
  ) {
    return value
      .map((entry, index) => `[${index + 1}] ${entry ?? "—"}`)
      .join("\n\n")
  }
  return JSON.stringify(value, null, 2)
}

type Upstream = { nodeId: string; portId: PortId }

type InputRowProps = {
  port: ResolvedInputPort
  upstream: Upstream | undefined
  runValues: NodeRunValues | undefined
  onCommit: (portId: PortId, value: PortValue) => void
}

function InputRowImpl({ port, upstream, runValues, onCommit }: InputRowProps) {
  const commit = useCallback(
    (value: PortValue) => onCommit(port.id, value),
    [onCommit, port.id]
  )

  const wired = port.binding === "wired"

  // A Request field's value is already in the document, so it can be shown
  // before anything runs. Anything computed only exists once it has run.
  const upstreamNode = useNodesData<Node<NodeInstanceData>>(
    upstream?.nodeId ?? ""
  )
  const fromRequest =
    wired && upstream && upstreamNode?.data?.type === REQUEST_NODE_TYPE
      ? upstreamNode.data.values?.[upstream.portId]
      : undefined
  const hasRequestValue = !isEmpty(fromRequest)

  const lastRun = useFullValue(
    wired && !hasRequestValue ? runValues?.inputs[port.id] : undefined,
    sourcesOf(runValues?.inputSources[port.id]),
    "inputs",
    port.id
  )
  const lastRunValue = lastRun.status === "ready" ? lastRun.value : undefined

  let value: PortValue | undefined = port.value
  let hint: string | undefined
  if (wired) {
    // Never the stored manual value: the run ignores it once a wire lands, so
    // showing it would put words in the box the model never sees.
    if (hasRequestValue) {
      value = fromRequest
      hint = "From Request"
    } else if (!isEmpty(lastRunValue)) {
      value = displayable(lastRunValue, port.control)
      hint = "From last run"
    } else {
      value = undefined
    }
  }

  // A wired port's editor is disabled, so `connectedPlaceholder` is the only
  // text the user reads on that row — swap it in rather than leaving the
  // "Enter your prompt…" invitation under a control nobody can type into.
  const status = statusPlaceholder(lastRun)
  const control = useMemo(() => {
    if (port.control === null) return null
    if (!wired) return port.control
    if (status) {
      return {
        ...port.control,
        placeholder: status,
        connectedPlaceholder: status,
      }
    }
    if (!port.control.connectedPlaceholder) return port.control
    return { ...port.control, placeholder: port.control.connectedPlaceholder }
  }, [port.control, wired, status])

  return (
    <PortRow
      portId={port.id}
      label={port.required ? `${port.label}*` : port.label}
      types={port.types}
      description={port.tooltip ?? port.description}
      direction="input"
      control={control}
      value={value}
      readOnly={!port.editable}
      hint={hint}
      onCommit={commit}
      showHandle={port.connectable}
    />
  )
}

const InputRow = memo(InputRowImpl)

function OutputRowImpl({
  port,
  runValues,
}: {
  port: ResolvedOutputPort
  runValues: NodeRunValues | undefined
}) {
  // The latest run's value, read from its trace — `data.outputs` is never
  // written, because run results stay out of the shared document.
  const full = useFullValue(
    runValues?.outputs[port.id],
    runValues?.outputSources[port.id],
    "outputs",
    port.id
  )
  const value =
    full.status === "ready" && !isEmpty(full.value)
      ? displayable(full.value, port.preview ?? null)
      : port.value

  /**
   * A preview renders disabled, because an output is produced rather than typed
   * into — but the controls read `disabled` as "this port is wired", and the
   * textarea falls back to "Supplied by wired input…" when it is. On an output
   * that sentence is simply false. Mirroring the placeholder into
   * `connectedPlaceholder` makes both branches say the same true thing.
   *
   * The real fix is for `ControlProps` to separate "read-only" from "wired";
   * doing it here keeps that refactor out of a node's way until a second node
   * needs it.
   */
  const status = statusPlaceholder(full)
  const control = useMemo(() => {
    if (!port.preview) return null
    const placeholder =
      status ?? port.preview.connectedPlaceholder ?? port.preview.placeholder
    return { ...port.preview, placeholder, connectedPlaceholder: placeholder }
  }, [port.preview, status])

  return (
    <PortRow
      portId={port.id}
      label={port.label}
      types={port.types}
      description={port.tooltip ?? port.description}
      direction="output"
      control={control}
      value={value}
      readOnly
      // Required by the row, and unreachable: the control is disabled.
      onCommit={noop}
      showHandle={port.connectable}
    />
  )
}

const OutputRow = memo(OutputRowImpl)

type HeaderButtonProps = {
  label: string
  disabled?: boolean
  onClick?: () => void
  children: React.ReactNode
  className?: string
}

function HeaderButton({
  label,
  disabled,
  onClick,
  children,
  className,
}: HeaderButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "nodrag shrink-0 rounded-sm text-muted-foreground/70 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40",
        className
      )}
    >
      {children}
    </button>
  )
}

function RunButton({
  disabled,
  running,
  onClick,
}: {
  disabled?: boolean
  running: boolean
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      aria-label={running ? "Running" : "Run this node"}
      title={running ? "Running" : "Run this node"}
      disabled={disabled}
      onClick={onClick}
      className="nodrag flex shrink-0 items-center gap-1 rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-600 transition-colors outline-none hover:bg-emerald-500/20 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40 dark:text-emerald-400"
    >
      <Play className="size-3 fill-current" />
      {running ? "Running" : "Run"}
    </button>
  )
}

export const LlmNode = memo(LlmNodeImpl)
