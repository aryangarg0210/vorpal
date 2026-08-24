"use client"

import { useRef, useState, useTransition, type FormEvent } from "react"

import { Input } from "@/components/ui/input"
import { toast } from "@/components/ui/toast"
import { renameWorkflowAction } from "@/features/flows/lib/actions"
import { formatEditedAt } from "@/features/flows/lib/format"
import type { WorkflowSummary } from "@/features/flows/lib/types"
import { WORKFLOW_NAME_MAX_LENGTH } from "@/features/flows/lib/validation"
import { useIsRenaming, useRenameActions } from "@/features/flows/stores"

/**
 * The card title, which doubles as the rename control: pick Rename in the card
 * menu (or double-click the title) and it becomes an input in place. Which
 * card is being renamed lives in the flows store, so the menu can start a
 * rename the title performs without either knowing about the other.
 */
export function WorkflowCardName({ workflow }: { workflow: WorkflowSummary }) {
  const isRenaming = useIsRenaming(workflow.id)
  const { startRename, stopRename } = useRenameActions()
  const [isPending, startTransition] = useTransition()
  const [name, setName] = useState(workflow.name)
  const inputRef = useRef<HTMLInputElement>(null)

  const editable = !workflow.isSystem

  // The server is the source of truth: once a refresh lands a new name, drop
  // whatever we were showing optimistically.
  const [lastServerName, setLastServerName] = useState(workflow.name)
  if (workflow.name !== lastServerName) {
    setLastServerName(workflow.name)
    setName(workflow.name)
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    const nextName = inputRef.current?.value.trim() ?? ""
    stopRename()

    if (nextName.length === 0 || nextName === name) {
      setName(workflow.name)
      return
    }

    // Show the new name immediately; revert it if the server says no.
    setName(nextName)
    startTransition(async () => {
      const result = await renameWorkflowAction(workflow.id, nextName)
      if (!result.ok) {
        setName(workflow.name)
        toast.add({
          title: "Couldn't rename workflow",
          description: result.error,
          type: "error",
        })
        return
      }
      setName(result.data.name)
    })
  }

  if (editable && isRenaming) {
    return (
      <div className="mt-2.5 px-0.5">
        <form onSubmit={submit}>
          <Input
            ref={inputRef}
            autoFocus
            defaultValue={name}
            maxLength={WORKFLOW_NAME_MAX_LENGTH}
            aria-label={`Rename ${workflow.name}`}
            className="h-7 text-sm font-semibold"
            onBlur={(event) => event.currentTarget.form?.requestSubmit()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault()
                stopRename()
              }
            }}
          />
        </form>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          Press Enter to save, Escape to cancel
        </p>
      </div>
    )
  }

  return (
    <div className="mt-2.5 px-0.5">
      <p
        className="truncate text-sm font-semibold"
        title={name}
        aria-busy={isPending || undefined}
        onDoubleClick={editable ? () => startRename(workflow.id) : undefined}
      >
        {name}
      </p>
      <time
        dateTime={workflow.editedAt}
        className="mt-0.5 block truncate text-xs text-muted-foreground"
      >
        {formatEditedAt(workflow.editedAt)}
      </time>
    </div>
  )
}
