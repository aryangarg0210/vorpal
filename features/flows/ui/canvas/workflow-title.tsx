"use client"

import { useOptimistic, useTransition } from "react"
import Link from "next/link"
import { Panel } from "@xyflow/react"
import { ArrowLeft } from "lucide-react"

import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { renameWorkflowAction } from "@/features/flows/lib/actions"
import { normalizeWorkflowName } from "@/features/flows/lib/validation"
import { InlineRename } from "@/features/flows/nodes/ui/inline-rename"

export function WorkflowTitle({
  workflowId,
  name,
  editable,
}: {
  workflowId: string
  name: string
  editable: boolean
}) {
  const [optimisticName, setOptimisticName] = useOptimistic(name)
  const [, startTransition] = useTransition()

  function rename(next: string) {
    let normalized: string
    try {
      normalized = normalizeWorkflowName(next)
    } catch {
      return
    }
    if (normalized === name) return

    startTransition(async () => {
      setOptimisticName(normalized)
      const result = await renameWorkflowAction(workflowId, normalized)
      if (!result.ok) {
        toast.add({
          title: "Couldn't rename the workflow",
          description: result.error,
          type: "error",
        })
      }
    })
  }

  return (
    <Panel
      position="top-left"
      className="flex max-w-96 items-center gap-1 rounded-xl border bg-background py-1 pr-2 pl-1 shadow-md"
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label="Back to flows"
        nativeButton={false}
        render={<Link href="/flows" />}
      >
        <ArrowLeft />
      </Button>
      <InlineRename
        value={optimisticName}
        onCommit={rename}
        disabled={!editable}
        className="field-sizing-content h-7 w-auto max-w-80 rounded-md px-1.5 text-sm"
        buttonClassName={
          editable
            ? "border border-transparent bg-transparent hover:border-border hover:bg-transparent focus-visible:ring-0"
            : "border border-transparent bg-transparent"
        }
        inputClassName="border-input bg-background focus:border-ring focus:ring-2 focus:ring-ring/50"
      />
    </Panel>
  )
}
