"use client"

import { ErrorState } from "@/components/error-state"

export default function WorkflowErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <ErrorState
      title="This workflow could not be loaded"
      description="Something went wrong on our side. Try again in a moment."
      reset={reset}
      digest={error.digest}
    />
  )
}
