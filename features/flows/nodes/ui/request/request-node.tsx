"use client"

import { memo, useCallback, useMemo } from "react"
import type { Node, NodeProps } from "@xyflow/react"
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { GripVertical, Trash2 } from "lucide-react"

import { cn } from "@/lib/utils"
import { useNodeIssue } from "@/features/flows/execution/ui/graph-validation"
import { useNodeRunView } from "@/features/flows/execution/ui/run-provider"
import { REQUEST_NODE_TYPE } from "../../definitions/request"
import {
  defaultControlFor,
  nodeRegistry,
  resolveNode,
  PORT_TYPES,
  type NodeInstanceData,
  type PortId,
  type PortTypeId,
  type PortValue,
  type UserTypedPolicy,
} from "../../registries"
import { CopyButton } from "../copy-button"
import { NodeHeader } from "../node-header"
import { NodeShell } from "../node-shell"
import { PortRow } from "../port-row"
import { AddFieldMenu } from "./add-field-menu"
import { useRequestFields } from "./use-request-fields"

/**
 * Request-Inputs — the flow's entrypoint.
 *
 * Composes the shared chrome and nothing else: `NodeShell` for the card and
 * glow, `NodeHeader` for the title row, `PortRow` for each field. What is
 * specific to this node is the *behaviour* wrapped around those — fields you
 * add, rename, reorder and remove — which is why none of it leaks into the
 * generic pieces.
 */

export type RequestNodeType = Node<NodeInstanceData, typeof REQUEST_NODE_TYPE>

/**
 * What the ⓘ on each field says. Keyed by type because a Request field carries
 * no author-written description — it is a parameter someone created a moment
 * ago, and the useful thing to say is what a caller must send for it.
 */
const FIELD_DESCRIPTIONS: Record<PortTypeId, string> = {
  text: "A text value the caller sends with the request.",
  number: "A numeric value the caller sends with the request.",
  boolean: "A true or false value the caller sends with the request.",
  json: "A JSON object the caller sends with the request.",
  image: "An image the caller uploads with the request.",
  video: "A video the caller uploads with the request.",
  audio: "An audio file the caller uploads with the request.",
  document: "A document the caller uploads with the request.",
  media: "An image, video or audio file the caller uploads with the request.",
  file: "Any file the caller uploads with the request.",
  any: "A value of any type.",
}

function RequestNodeImpl({ id, data, selected }: NodeProps<RequestNodeType>) {
  const definition = nodeRegistry.get(data?.type ?? REQUEST_NODE_TYPE)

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
      type: data?.type ?? REQUEST_NODE_TYPE,
      schemaVersion: data?.schemaVersion ?? 1,
      values: data?.values ?? {},
      dynamicPorts: data?.dynamicPorts ?? [],
      run: liveRun ?? data?.run ?? { state: "idle" },
      label: data?.label,
      outputs: data?.outputs,
    }),
    [data, liveRun]
  )

  // Resolution allocates per call, and this runs for every node on every
  // render of the canvas. Memoising it is what keeps a hundred nodes cheap.
  const resolved = useMemo(
    () => (definition ? resolveNode(definition, instance) : null),
    [definition, instance]
  )

  const policy = definition?.dynamicPorts[0] as UserTypedPolicy | undefined

  const actions = useRequestFields(
    id,
    // Safe: the hook is only reachable once `definition` and `policy` are
    // known, which the early return below guarantees.
    definition!,
    policy!,
    instance.dynamicPorts
  )

  const sensors = useSensors(
    // A few pixels of travel before a drag begins, or every click on the grip
    // is interpreted as a one-pixel reorder.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event
      if (!over || active.id === over.id) return
      actions.reorderFields(String(active.id), String(over.id))
    },
    [actions]
  )

  const handleAdd = useCallback(
    (type: PortTypeId) => {
      actions.addField(type)
    },
    [actions]
  )

  if (!definition || !resolved || !policy) {
    return (
      <NodeShell selected={selected} runState="idle">
        <NodeHeader
          title="Unknown node"
          description={`No definition is registered for "${data?.type ?? "?"}".`}
        />
      </NodeShell>
    )
  }

  const fieldIds = resolved.outputs.map((port) => port.id)

  return (
    <NodeShell
      selected={selected}
      runState={resolved.run.state}
      issue={issue?.message}
    >
      <NodeHeader
        title={resolved.label}
        description={definition.description}
        actions={
          <AddFieldMenu
            types={policy.allowedTypes ?? []}
            onSelect={handleAdd}
            disabled={!actions.canAddMore}
          />
        }
      />

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={fieldIds}
          strategy={verticalListSortingStrategy}
        >
          <div className="py-1">
            {resolved.outputs.map((port) => (
              <SortableFieldRow
                key={port.id}
                portId={port.id}
                label={port.label}
                types={port.types}
                value={instance.values[port.id]}
                canRemove={actions.canRemove}
                onRename={actions.renameField}
                onRemove={actions.removeField}
                onCommit={actions.setValue}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </NodeShell>
  )
}

type SortableFieldRowProps = {
  portId: PortId
  label: string
  types: readonly PortTypeId[]
  value: PortValue | undefined
  canRemove: boolean
  onRename: (portId: PortId, label: string) => void
  onRemove: (portId: PortId) => void
  onCommit: (portId: PortId, value: PortValue) => void
}

/**
 * Binds one field to dnd-kit and hands the result to the generic `PortRow`.
 *
 * This wrapper is why `PortRow` has no idea dnd-kit exists: reordering is a
 * Request-node affordance, so the grip arrives already wired through the
 * `leading` slot and every other node gets the same row without the library.
 */
function SortableFieldRowImpl({
  portId,
  label,
  types,
  value,
  canRemove,
  onRename,
  onRemove,
  onCommit,
}: SortableFieldRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: portId })

  // X is zeroed rather than pulling in the modifiers package: the list is
  // vertical, and a row that drifts sideways under the cursor reads as broken.
  const style = {
    transform: transform
      ? CSS.Transform.toString({ ...transform, x: 0, scaleX: 1, scaleY: 1 })
      : undefined,
    transition,
  }

  const control = defaultControlFor(types)
  const isUpload = control.kind === "upload"

  const handleRename = useCallback(
    (next: string) => onRename(portId, next),
    [onRename, portId]
  )
  const handleCommit = useCallback(
    (next: PortValue) => {
      if (isUpload && Array.isArray(next)) {
        // Keep 1 uploaded item as a single AssetRef so single-arity downstream nodes still accept it.
        const normalized =
          next.length === 0 ? null : next.length === 1 ? next[0]! : next
        onCommit(portId, normalized)
        return
      }
      onCommit(portId, next)
    },
    [isUpload, onCommit, portId]
  )

  const spec = PORT_TYPES[types[0]]

  return (
    <PortRow
      ref={setNodeRef}
      style={style}
      isDragging={isDragging}
      portId={portId}
      label={label}
      types={types}
      arity={isUpload ? "list" : "single"}
      description={FIELD_DESCRIPTIONS[types[0]] ?? spec?.label}
      direction="output"
      // A Request field is an output the *caller* fills in, so it renders the
      // editor its type would get on an input rather than a read-only preview.
      control={control}
      value={value}
      onCommit={handleCommit}
      renamable
      onRename={handleRename}
      leading={
        <button
          type="button"
          // `nodrag` hands the gesture to dnd-kit; without it React Flow starts
          // dragging the whole node the moment the grip is pressed.
          className={cn(
            "nodrag shrink-0 rounded-sm text-muted-foreground/50 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
            isDragging ? "cursor-grabbing" : "cursor-grab"
          )}
          aria-label={`Reorder ${label}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-3.5" />
        </button>
      }
      actions={
        <>
          <CopyButton value={label} label={`Copy field name "${label}"`} />
          {/* Hidden at one field rather than disabled: a control you can never
              use is noise, and the row is already dense. */}
          {canRemove ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onRemove(portId)
              }}
              aria-label={`Remove ${label}`}
              title={`Remove ${label}`}
              className="nodrag shrink-0 rounded-sm text-muted-foreground/70 transition-colors outline-none hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Trash2 className="size-3.5" />
            </button>
          ) : null}
        </>
      }
    />
  )
}

const SortableFieldRow = memo(SortableFieldRowImpl)

export const RequestNode = memo(RequestNodeImpl)
