import { SignInButton, SignUpButton } from "@clerk/nextjs"
import { auth } from "@clerk/nextjs/server"
import { redirect } from "next/navigation"

import { Button } from "@/components/ui/button"

export default async function Page() {
  // Signed-out landing page only. Clerk sends users back here after sign-in
  // (`redirect_url` points at whatever page the button was clicked from), so
  // this is what actually forwards them on to `/chat`.
  const { isAuthenticated } = await auth()
  if (isAuthenticated) redirect("/chat")

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 p-6">
      <h1 className="text-4xl font-semibold tracking-tight">Vorpal</h1>
      <div className="flex items-center gap-3">
        <SignInButton>
          <Button variant="outline">Sign in</Button>
        </SignInButton>
        <SignUpButton>
          <Button>Sign up</Button>
        </SignUpButton>
      </div>
    </div>
  )
}
