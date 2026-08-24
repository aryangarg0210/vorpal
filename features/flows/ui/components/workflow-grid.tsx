import type { ReactNode } from "react"

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import type { WorkflowSummary } from "@/features/flows/lib/types"

import { WorkflowCard } from "./workflow-card"

type WorkflowGridEmptyProps = {
  icon: ReactNode
  title: string
  description: string
}

/** Empty state for a workflow grid, extracted so both sections share it. */
export function WorkflowGridEmpty({
  icon,
  title,
  description,
}: WorkflowGridEmptyProps) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

type WorkflowGridProps = {
  workflows: WorkflowSummary[]
  empty: ReactNode
}

export function WorkflowGrid({ workflows, empty }: WorkflowGridProps) {
  if (workflows.length === 0) return empty

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {workflows.map((workflow) => (
        <WorkflowCard key={workflow.id} workflow={workflow} />
      ))}
    </div>
  )
}
