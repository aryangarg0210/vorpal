import Link from "next/link"

import { NotFoundState } from "@/components/not-found-state"
import { Button } from "@/components/ui/button"

export default function NotFound() {
  return (
    <NotFoundState
      action={<Button render={<Link href="/" />}>Go home</Button>}
    />
  )
}
