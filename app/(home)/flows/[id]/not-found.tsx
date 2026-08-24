import Link from "next/link"
import { Workflow } from "lucide-react"

import { NotFoundState } from "@/components/not-found-state"
import { Button } from "@/components/ui/button"

export default function WorkflowNotFound() {
  return (
    <NotFoundState
      icon={<Workflow />}
      title="Workflow not found"
      description="It may have been deleted, or it belongs to a different organization."
      action={<Button render={<Link href="/flows" />}>Back to Flow</Button>}
    />
  )
}
