import { auth } from "@clerk/nextjs/server"

export default async function BrowserPage() {
  await auth.protect()

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <p className="text-muted-foreground">Browser</p>
    </div>
  )
}
