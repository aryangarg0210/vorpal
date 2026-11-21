"use client"

import { memo, useMemo } from "react"
import type { Node, NodeProps } from "@xyflow/react"

import { cn } from "@/lib/utils"
import { useNodeIssue } from "@/features/flows/execution/ui/graph-validation"
import { useNodeRunView } from "@/features/flows/execution/ui/run-provider"
import { RESPONSE_NODE_TYPE } from "../../definitions/response"
import {
  colorOf,
  isOpenSlot,
  nodeRegistry,
  resolveNode,
  type NodeInstanceData,
  type PortValue,
  type ResolvedInputPort,
} from "../../registries"
import { NodeHeader } from "../node-header"
import { NodeShell } from "../node-shell"
import { PortHandle } from "../port-handle"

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
              value={instance.outputs?.[port.id]}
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
  value: PortValue | undefined
}

function ResultFieldImpl({ port, value }: ResultFieldProps) {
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

        {/*
          A flat read-only box rather than a `ControlRenderer`. The controls are
          editors keyed to a type, and a result may be an image or an audio clip
          as easily as text — a disabled textarea holding "[object Object]" is
          worse than nothing. Per-type result previews arrive with the executor,
          which is also when a value first exists to preview.
        */}
        <div className="mt-1.5 rounded-md bg-muted/40 px-2 py-1.5 text-xs">
          {value === undefined || value === null || value === "" ? (
            <span className="text-muted-foreground/70">No output yet</span>
          ) : (
            <span className="line-clamp-3 break-words text-foreground">
              {typeof value === "string" ? value : JSON.stringify(value)}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

const ResultField = memo(ResultFieldImpl)

export const ResponseNode = memo(ResponseNodeImpl)
