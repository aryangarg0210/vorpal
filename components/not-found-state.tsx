import type { ReactNode } from "react"
import { SearchX } from "lucide-react"

import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { cn } from "@/lib/utils"

type NotFoundStateProps = {
  title?: string
  description?: string
  /** Defaults to a generic icon; pass one that matches the missing resource. */
  icon?: ReactNode
  /** Usually a link back to somewhere that does exist. */
  action?: ReactNode
  className?: string
}

/**
 * The page-level 404 body. A Server Component with no interactivity of its
 * own, so `not-found.tsx` files that use it stay static.
 */
export function NotFoundState({
  title = "Not found",
  description = "This page doesn't exist, or it moved somewhere else.",
  icon = <SearchX />,
  action,
  className,
}: NotFoundStateProps) {
  return (
    <div className={cn("grid flex-1 place-items-center p-6", className)}>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">{icon}</EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
        {action ? <EmptyContent>{action}</EmptyContent> : null}
      </Empty>
    </div>
  )
}
