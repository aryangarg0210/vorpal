"use client"

import { useReactFlow } from "@xyflow/react"
import { CircleAlert, CircleCheck } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"

import { useGraphValidation } from "./graph-validation"

/**
 * Whether the canvas can run, beside the Run button.
 *
 * Updates as wires are connected and removed. When something blocks a run it
 * opens to the list of reasons, and each reason with a node behind it pans the
 * canvas to that node.
 */
export function WorkflowValidationStatus() {
  const { errors, warnings, ready } = useGraphValidation()
  const { fitView } = useReactFlow()

  if (!ready) return null

  const issues = [...errors, ...warnings]

  if (issues.length === 0) {
    return (
      <span className="flex items-center gap-1 px-2 text-xs text-muted-foreground">
        <CircleCheck className="size-3.5 text-emerald-500" />
        Ready to run
      </span>
    )
  }

  const label =
    errors.length > 0
      ? `${errors.length} ${errors.length === 1 ? "issue" : "issues"}`
      : `${warnings.length} ${warnings.length === 1 ? "warning" : "warnings"}`

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className={errors.length > 0 ? "text-destructive" : undefined}
          />
        }
      >
        <CircleAlert data-icon="inline-start" />
        {label}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverTitle>
          {errors.length > 0 ? "This workflow can't run yet" : "Heads up"}
        </PopoverTitle>
        <PopoverDescription>
          Checked every time you connect or change a node.
        </PopoverDescription>
        <ul className="flex flex-col gap-1">
          {issues.map((issue, index) => (
            <li key={`${issue.code}-${issue.nodeId ?? ""}-${index}`}>
              <button
                type="button"
                disabled={!issue.nodeId}
                onClick={() =>
                  issue.nodeId &&
                  fitView({
                    nodes: [{ id: issue.nodeId }],
                    duration: 300,
                    maxZoom: 1.2,
                  })
                }
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:hover:bg-transparent"
              >
                <CircleAlert
                  className={
                    issue.severity === "error"
                      ? "mt-0.5 size-3.5 shrink-0 text-destructive"
                      : "mt-0.5 size-3.5 shrink-0 text-amber-500"
                  }
                />
                <span>{issue.message}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
