"use client"

import { memo, useMemo, useState } from "react"
import type { Node, NodeProps } from "@xyflow/react"

import { cn } from "@/lib/utils"
import { useNodeIssue } from "@/features/flows/execution/ui/graph-validation"
import {
  useLatestResponse,
  useNodeRunView,
  type LatestResponse,
} from "@/features/flows/execution/ui/run-provider"
import { RESPONSE_NODE_TYPE } from "../../definitions/response"
import {
  colorOf,
  isOpenSlot,
  nodeRegistry,
  resolveNode,
  type NodeInstanceData,
  type ResolvedInputPort,
} from "../../registries"
import { Spinner } from "@/components/ui/spinner"
import { AssetPreview, extractAssetRefs } from "../asset-preview"
import { CopyButton } from "../copy-button"
import { NodeHeader } from "../node-header"
import { NodeShell } from "../node-shell"
import { PortHandle } from "../port-handle"
import {
  useTargetUpstreamMap,
  useUpstreamPortValue,
  type UpstreamPort,
} from "../use-upstream-value"

/**
 * Response — the flow's exit.
 *
 * Deliberately does not use `PortRow`. Every other node's row is label-then-
 * editor with the handle pinned to the card's own edge; a result field is a
 * bordered card inset from that edge, so reusing the row would put the handle
 * on the *card* border and leave every edge stopping a few pixels short of the
 * node. The card and the dot are this node's layout; `NodeShell`, `NodeHeader`
 * and `PortHandle` are still shared.
 *
 * There is no "+" and no per-field delete. A field exists because something is
 * wired into it and stops existing when that wire goes, which the canvas's
 * connection rule owns — see `useConnectionRules`.
 */

export type ResponseNodeType = Node<NodeInstanceData, typeof RESPONSE_NODE_TYPE>

function ResponseNodeImpl({ id, data, selected }: NodeProps<ResponseNodeType>) {
  const definition = nodeRegistry.get(data?.type ?? RESPONSE_NODE_TYPE)

  // The latest run's state for this node, from the realtime subscription. It
  // takes precedence over `data.run`, which is local-only and never written.
  const liveRun = useNodeRunView(id)
  const issue = useNodeIssue(id)
  // The answer itself. The node computes nothing, so its values only ever
  // exist on the run: `data.outputs` is never written for a Response node.
  const response = useLatestResponse()

  /**
   * The stored graph is an unvalidated jsonb blob, so a node saved before a
   * field existed can arrive without it. Filling the gaps here keeps a stale
   * row rendering instead of throwing inside resolution.
   */
  const instance = useMemo<NodeInstanceData>(
    () => ({
      type: data?.type ?? RESPONSE_NODE_TYPE,
      schemaVersion: data?.schemaVersion ?? 1,
      values: data?.values ?? {},
      dynamicPorts: data?.dynamicPorts ?? [],
      run: liveRun ?? data?.run ?? { state: "idle" },
      outputs: data?.outputs,
      label: data?.label,
    }),
    [data, liveRun]
  )

  const resolved = useMemo(
    () => (definition ? resolveNode(definition, instance) : null),
    [definition, instance]
  )

  const upstreamOf = useTargetUpstreamMap(id)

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

  // Resolution appends the open socket to the same list as the real fields, so
  // they are separated here rather than rendered alike: one is a result, the
  // other is an invitation.
  const fields = resolved.inputs.filter((port) => !isOpenSlot(port.id))
  const slot = resolved.inputs.find((port) => isOpenSlot(port.id))

  return (
    <NodeShell
      selected={selected}
      runState={resolved.run.state}
      issue={issue?.message}
    >
      <NodeHeader title={resolved.label} description={definition.description} />

      {fields.length > 0 ? (
        <div className="py-1">
          {fields.map((port) => (
            <ResultField
              key={port.id}
              port={port}
              upstream={upstreamOf.get(port.id)}
              // The run keys its answer by field label; see `LatestResponse`.
              value={
                response.status === "succeeded"
                  ? response.values[port.label]
                  : undefined
              }
              response={response}
            />
          ))}
        </div>
      ) : null}

      {/*
        The socket is a handle with no row of its own. When the node is empty it
        shares its line with the explanation, so the one thing on screen and the
        one place to drop are the same place.
      */}
      {slot ? (
        <div
          className={cn("relative", fields.length === 0 ? "px-4 py-5" : "h-5")}
        >
          <PortHandle
            portId={slot.id}
            types={slot.types}
            direction="input"
            className="!absolute !top-1/2 !left-0 !-translate-x-1/2 !-translate-y-1/2"
          />
          {fields.length === 0 ? (
            <p className="text-xs text-pretty text-muted-foreground">
              Wire an output into this node to add a result field.
            </p>
          ) : null}
        </div>
      ) : null}
    </NodeShell>
  )
}

type ResultFieldProps = {
  port: ResolvedInputPort
  upstream: UpstreamPort | undefined
  value: unknown
  response: LatestResponse
}

function ResultFieldImpl({
  port,
  upstream,
  value,
  response,
}: ResultFieldProps) {
  const canPreviewUpstream =
    value === undefined &&
    response.status !== "running" &&
    response.status !== "failed"

  const upstreamResolved = useUpstreamPortValue(
    upstream,
    canPreviewUpstream,
    port.id
  )
  const effectiveValue =
    value !== undefined ? value : upstreamResolved.value

  const assets = extractAssetRefs(effectiveValue)

  return (
    <div className="relative px-3 py-1.5">
      {/* Pinned to the node's edge rather than the card's, so an edge lands on
          the border the eye reads as the node's outline. */}
      <PortHandle
        portId={port.id}
        types={port.types}
        direction="input"
        className="!absolute !top-1/2 !left-0 !-translate-x-1/2 !-translate-y-1/2"
      />

      <div className="rounded-lg border border-border p-2.5">
        <div className="flex items-center gap-1.5">
          {/* Repeats the handle's colour inside the card. The handle sits on the
              node's edge where a wire covers it, so this is what actually tells
              you what kind of value the field holds. */}
          <span
            className="size-2 shrink-0 rounded-full"
            style={{ background: colorOf(port) }}
            aria-hidden
          />
          <span className="min-w-0 truncate text-xs font-medium text-foreground">
            {port.label}
          </span>
        </div>

        {assets.length > 0 ? (
          <AssetPreview assets={assets} className="mt-1.5" />
        ) : effectiveValue === undefined ||
          effectiveValue === null ||
          effectiveValue === "" ? (
          <div className="mt-1.5 flex items-center gap-1.5 rounded-md bg-muted/40 px-2 py-1.5 text-xs text-muted-foreground/70">
            {response.status === "running" ? (
              <>
                <Spinner className="size-3" />
                Running…
              </>
            ) : response.status === "failed" ? (
              <span className="text-destructive/80">
                The last run failed before producing this.
              </span>
            ) : (
              "No output yet"
            )}
          </div>
        ) : (
          <ResultValue
            text={
              typeof effectiveValue === "string"
                ? effectiveValue
                : JSON.stringify(effectiveValue, null, 2)
            }
          />
        )}
      </div>
    </div>
  )
}

/**
 * A result can be one word or a ten-page paper. Collapsed it previews a few
 * lines so the node keeps a sane height on the canvas; expanded it scrolls
 * inside itself. `nowheel` keeps that scroll from zooming the canvas, and
 * `nodrag` lets text be selected without dragging the node.
 */
function ResultValue({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  const long = text.length > 240 || text.split("\n").length > 4

  return (
    <div className="mt-1.5 rounded-md bg-muted/40 text-xs">
      <div
        className={cn(
          "nodrag nowheel cursor-text px-2 py-1.5 break-words whitespace-pre-wrap text-foreground select-text",
          expanded
            ? "max-h-80 overflow-y-auto"
            : long && "line-clamp-4 overflow-hidden"
        )}
      >
        {text}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 px-2 py-1">
        {long ? (
          <button
            type="button"
            onClick={() => setExpanded((open) => !open)}
            className="nodrag text-[11px] font-medium text-muted-foreground hover:text-foreground"
          >
            {expanded ? "Show less" : "Show all"}
          </button>
        ) : (
          <span />
        )}
        <CopyButton value={text} label="Copy result" />
      </div>
    </div>
  )
}

const ResultField = memo(ResultFieldImpl)

export const ResponseNode = memo(ResponseNodeImpl)
