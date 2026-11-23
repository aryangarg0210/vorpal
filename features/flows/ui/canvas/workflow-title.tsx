"use client"

import { useRef, useState, useTransition } from "react"
import Link from "next/link"
import { Panel } from "@xyflow/react"
import { ArrowLeft } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { renameWorkflowAction } from "@/features/flows/lib/actions"
import { WORKFLOW_NAME_MAX_LENGTH } from "@/features/flows/lib/validation"

export function WorkflowTitle({
  workflowId,
  name,
  editable,
}: {
  workflowId: string
  name: string
  editable: boolean
}) {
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
      {editable ? (
        <TitleInput workflowId={workflowId} name={name} />
      ) : (
        <h1 className="truncate px-1.5 text-sm font-medium" title={name}>
          {name}
        </h1>
      )}
    </Panel>
  )
}

function TitleInput({
  workflowId,
  name,
}: {
  workflowId: string
  name: string
}) {
  const [draft, setDraft] = useState(name)
  const [saved, setSaved] = useState(name)
  const [seenName, setSeenName] = useState(name)
  const [focused, setFocused] = useState(false)
  const [, startSaving] = useTransition()
  const cancelled = useRef(false)

  // Adopt a rename that arrives from the server while the field isn't in use.
  if (!focused && name !== seenName) {
    setSeenName(name)
    setSaved(name)
    setDraft(name)
  }

  function commit() {
    const next = draft.trim().replace(/\s+/g, " ")
    if (next.length === 0 || next === saved) {
      setDraft(saved)
      return
    }
    const previous = saved
    setSaved(next)
    setDraft(next)
    startSaving(async () => {
      const result = await renameWorkflowAction(workflowId, next)
      if (!result.ok) {
        setSaved(previous)
        setDraft(previous)
        toast.add({
          title: "Couldn't rename the workflow",
          description: result.error,
          type: "error",
        })
      }
    })
  }

  return (
    // The hidden twin in the same grid cell sizes the input to its text.
    <label
      className="relative inline-grid min-w-0 text-sm font-medium after:invisible after:col-start-1 after:row-start-1 after:overflow-hidden after:px-1.5 after:whitespace-pre after:content-[attr(data-value)]"
      data-value={draft || " "}
    >
      <span className="sr-only">Workflow name</span>
      <input
        value={draft}
        maxLength={WORKFLOW_NAME_MAX_LENGTH}
        spellCheck={false}
        title={focused ? undefined : "Rename"}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => {
          setFocused(true)
          event.currentTarget.select()
        }}
        onBlur={() => {
          setFocused(false)
          if (cancelled.current) {
            cancelled.current = false
            setDraft(saved)
            return
          }
          commit()
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            event.currentTarget.blur()
          } else if (event.key === "Escape") {
            event.preventDefault()
            cancelled.current = true
            event.currentTarget.blur()
          }
        }}
        className={cn(
          "col-start-1 row-start-1 h-7 w-full min-w-8 truncate rounded-md border border-transparent bg-transparent px-1.5 outline-none",
          "hover:border-border focus:border-transparent"
        )}
      />
    </label>
  )
}
