"use client"

import type { ReactNode } from "react"
import { TriangleAlert } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { cn } from "@/lib/utils"

type ErrorStateProps = {
  title?: string
  description?: string
  icon?: ReactNode
  /**
   * The boundary's `reset`. Rendered as a retry button when present — omit it
   * for failures that retrying cannot fix.
   */
  reset?: () => void
  /**
   * `error.digest` from the boundary. In production the real message is
   * stripped, and this id is the only thing that ties what the user saw to a
   * server log line — so it is worth showing.
   */
  digest?: string
  action?: ReactNode
  className?: string
}

/** The page-level error body, for use from an `error.tsx` boundary. */
export function ErrorState({
  title = "Something went wrong",
  description = "We hit an unexpected problem. Try again in a moment.",
  icon = <TriangleAlert />,
  reset,
  digest,
  action,
  className,
}: ErrorStateProps) {
  return (
    <div className={cn("grid flex-1 place-items-center p-6", className)}>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">{icon}</EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
        {reset || action ? (
          <EmptyContent>
            {action ?? <Button onClick={reset}>Try again</Button>}
          </EmptyContent>
        ) : null}
        {digest ? (
          <p className="text-xs text-muted-foreground">
            Reference: <code className="font-mono">{digest}</code>
          </p>
        ) : null}
      </Empty>
    </div>
  )
}
