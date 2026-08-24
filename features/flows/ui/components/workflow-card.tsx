import { Workflow as WorkflowIcon } from "lucide-react"

import { formatEditedAt } from "@/features/flows/lib/format"
import type { Workflow } from "@/features/flows/lib/types"

import { WorkflowCardMenu } from "./workflow-card-menu"
import { WorkflowCardOpenTrigger } from "./workflow-card-open-trigger"
import { WorkflowThumbnailPicker } from "./workflow-thumbnail-picker"

/**
 * Server component. The thumbnail and labels are rendered on the server; only
 * the open trigger and the two overlay affordances hydrate on the client.
 */
export function WorkflowCard({ workflow }: { workflow: Workflow }) {
  return (
    <div className="group/card relative">
      <WorkflowCardOpenTrigger workflowId={workflow.id} name={workflow.name}>
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border bg-muted">
          {workflow.thumbnailUrl ? (
            // Thumbnails live on an as-yet-undecided asset host, so `next/image`
            // has no `remotePatterns` entry to match. Switch once storage lands.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={workflow.thumbnailUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
            />
          ) : (
            <div className="grid size-full place-items-center text-muted-foreground">
              <WorkflowIcon className="size-6" />
            </div>
          )}
        </div>

        <div className="mt-2.5 px-0.5">
          <p className="truncate text-sm font-semibold">{workflow.name}</p>
          <time
            dateTime={workflow.editedAt}
            className="mt-0.5 block truncate text-xs text-muted-foreground"
          >
            {formatEditedAt(workflow.editedAt)}
          </time>
        </div>
      </WorkflowCardOpenTrigger>

      {/*
        Siblings of the open trigger rather than children — a button nested in a
        button is invalid HTML. The strip is `pointer-events-none` so clicks
        between the two icons fall through to the open trigger underneath.
      */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-2">
        <WorkflowThumbnailPicker workflowId={workflow.id} />
        <WorkflowCardMenu workflowId={workflow.id} />
      </div>
    </div>
  )
}
