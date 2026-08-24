import { auth } from "@clerk/nextjs/server"

import { FlowsView } from "@/features/flows/ui/flows-view"

export default async function FlowsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>
}) {
  await auth.protect()

  const { q } = await searchParams

  return <FlowsView search={q?.trim() || null} />
}
