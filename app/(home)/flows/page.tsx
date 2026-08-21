import { auth } from "@clerk/nextjs/server"

import { FlowsView } from "@/features/flows/ui/flows-view"

export default async function FlowsPage() {
  await auth.protect()

  return <FlowsView />
}
