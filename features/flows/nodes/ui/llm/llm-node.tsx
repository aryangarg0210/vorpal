"use client"

import { memo, useCallback, useMemo } from "react"
import type { Node, NodeProps } from "@xyflow/react"
import { CircleAlert, Lock } from "lucide-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import type {
  NodeRunValues,
  NodeValueSource,
} from "@/features/flows/execution/node-values"
import { useNodeIssue } from "@/features/flows/execution/ui/graph-validation"
import { NodeRunControls } from "@/features/flows/execution/ui/node-run-controls"
import {
  useNodeRunValues,
  useNodeRunView,
} from "@/features/flows/execution/ui/run-provider"
import {
  useFullValue,
  type FullValue,
} from "@/features/flows/execution/ui/use-full-value"
import { IMAGE_CROP_NODE_TYPE } from "../../definitions/image-crop"
import { LLM_CHAT_NODE_TYPE } from "../../definitions/llm-chat"
import {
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
import { extractAssetRefs } from "../asset-preview"
import { ImageCropPreview, type CropRect } from "../crop-preview"
import { NodeGroup } from "../node-group"
import { NodeHeader } from "../node-header"
import { NodeMenu } from "../node-menu"
import { NodeShell } from "../node-shell"
import { PortRow } from "../port-row"
import {
  useTargetUpstreamMap,
  useUpstreamPortValue,
  type UpstreamPort,
} from "../use-upstream-value"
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

function LlmNodeImpl({
  id,
  data,
  selected,
  draggable,
}: NodeProps<LlmNodeType>) {
  const locked = draggable === false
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
  const upstreamOf = useTargetUpstreamMap(id)
  const wiredInputs = useMemo(
    () => new Set(upstreamOf.keys()),
    [upstreamOf]
  )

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

  const handleCommitCrop = useCallback(
    (rect: CropRect) => {
      actions.setValues(rect)
    },
    [actions]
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

  const runError =
    resolved.run.state === "failed"
      ? (liveRun?.error ?? "This step failed.")
      : null

  const cropRect =
    definition.type === IMAGE_CROP_NODE_TYPE
      ? {
          x: typeof instance.values.x === "number" ? instance.values.x : undefined,
          y: typeof instance.values.y === "number" ? instance.values.y : undefined,
          width:
            typeof instance.values.width === "number"
              ? instance.values.width
              : undefined,
          height:
            typeof instance.values.height === "number"
              ? instance.values.height
              : undefined,
        }
      : undefined

  const renderInput = (port: ResolvedInputPort) => (
    <InputRow
      key={port.id}
      port={port}
      upstream={upstreamOf.get(port.id)}
      runValues={runValues}
      cropRect={port.id === "image" ? cropRect : undefined}
      onCommitCrop={port.id === "image" && cropRect ? handleCommitCrop : undefined}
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
            {locked ? (
              <Lock
                className="size-3.5 shrink-0 text-muted-foreground/70"
                aria-label="Locked"
              />
            ) : null}
            <NodeRunControls nodeId={id} />
            <NodeMenu nodeId={id} locked={locked} />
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

type InputRowProps = {
  port: ResolvedInputPort
  upstream: UpstreamPort | undefined
  runValues: NodeRunValues | undefined
  cropRect?: {
    x: number | undefined
    y: number | undefined
    width: number | undefined
    height: number | undefined
  }
  onCommitCrop?: (rect: CropRect) => void
  onCommit: (portId: PortId, value: PortValue) => void
}

function InputRowImpl({
  port,
  upstream,
  runValues,
  cropRect,
  onCommitCrop,
  onCommit,
}: InputRowProps) {
  const commit = useCallback(
    (value: PortValue) => onCommit(port.id, value),
    [onCommit, port.id]
  )

  const wired = port.binding === "wired"
  const upstreamResolved = useUpstreamPortValue(upstream, wired, port.id)
  const hasUpstreamValue = upstreamResolved.source !== null

  const lastRun = useFullValue(
    wired && !hasUpstreamValue ? runValues?.inputs[port.id] : undefined,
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
    if (upstreamResolved.source === "request") {
      value = upstreamResolved.value as PortValue
      hint = "From Request"
    } else if (upstreamResolved.source === "upstream") {
      value = displayable(upstreamResolved.value, port.control)
      hint = "From upstream"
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
  const status = statusPlaceholder(
    upstreamResolved.source === "upstream" ||
      upstreamResolved.full.status !== "ready"
      ? upstreamResolved.full
      : lastRun
  )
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

  const cropAsset =
    cropRect && onCommitCrop ? extractAssetRefs(value)[0] : undefined

  return (
    <>
      <PortRow
        portId={port.id}
        label={port.required ? `${port.label}*` : port.label}
        types={port.types}
        arity={port.arity}
        validation={port.validation}
        description={port.tooltip ?? port.description}
        direction="input"
        control={control}
        value={value}
        readOnly={!port.editable}
        hint={hint}
        onCommit={commit}
        showHandle={port.connectable}
      />
      {cropAsset && cropRect && onCommitCrop ? (
        <ImageCropPreview
          asset={cropAsset}
          x={cropRect.x}
          y={cropRect.y}
          width={cropRect.width}
          height={cropRect.height}
          onCommitRect={onCommitCrop}
        />
      ) : null}
    </>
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
      status ??
      port.preview.connectedPlaceholder ??
      port.preview.placeholder ??
      "No output yet"
    return { ...port.preview, placeholder, connectedPlaceholder: placeholder }
  }, [port.preview, status])

  return (
    <PortRow
      portId={port.id}
      label={port.label}
      types={port.types}
      arity={port.arity}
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

export const LlmNode = memo(LlmNodeImpl)
