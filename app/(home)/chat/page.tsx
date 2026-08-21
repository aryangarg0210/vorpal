import { UserButton } from "@clerk/nextjs"
import { auth } from "@clerk/nextjs/server"

export default async function HomePage() {
  // Auth is checked per-page, not in `proxy.ts`: Clerk v7 deprecates
  // `createRouteMatcher`, so every page that needs a session opts in here.
  // Anything without this check (like `/`) is public.
  await auth.protect()

  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <UserButton />
    </div>
  )
}
