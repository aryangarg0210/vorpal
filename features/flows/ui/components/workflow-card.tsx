import Link from "next/link"
import { Workflow as WorkflowIcon } from "lucide-react"

import type { WorkflowSummary } from "@/features/flows/lib/types"

import { WorkflowCardMenu } from "./workflow-card-menu"
import { WorkflowCardName } from "./workflow-card-name"
import { WorkflowThumbnailPicker } from "./workflow-thumbnail-picker"

/**
 * Server component. The thumbnail is rendered on the server; only the title
 * (which doubles as the rename control) and the overlay affordances hydrate.
 */
export function WorkflowCard({ workflow }: { workflow: WorkflowSummary }) {
  const href = `/flows/${workflow.id}`
  // `isSystem` rides along on the list projection, so the card decides its own
  // affordances instead of every caller threading a flag down.
  const editable = !workflow.isSystem

  return (
    <div className="group/card relative">
      <Link
        href={href}
        aria-label={`Open ${workflow.name}`}
        className="block w-full rounded-xl text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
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
      </Link>

      {/* Outside the link: a text input nested in an anchor would swallow
            clicks meant for the caret. */}
      <WorkflowCardName workflow={workflow} />

      {/*
          Siblings of the link rather than children — a button nested in an
          anchor is invalid HTML. The strip is `pointer-events-none` so clicks
          between the two icons fall through to the link underneath.
        */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-2">
        {editable ? <WorkflowThumbnailPicker workflowId={workflow.id} /> : <span />}
        <WorkflowCardMenu workflow={workflow} href={href} />
      </div>
    </div>
  )
}
