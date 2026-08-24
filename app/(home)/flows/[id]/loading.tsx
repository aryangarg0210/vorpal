import { Spinner } from "@/components/ui/spinner"

export default function WorkflowLoading() {
  return (
    <div className="grid flex-1 place-items-center">
      <Spinner className="size-5 text-muted-foreground" />
    </div>
  )
}
