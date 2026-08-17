import {
  ClerkProvider,
  OrganizationSwitcher,
  Show,
  SignInButton,
  SignUpButton,
  UserButton,
} from "@clerk/nextjs"
import { shadcn } from "@clerk/ui/themes"
import { Geist, Geist_Mono } from "next/font/google"
import Link from "next/link"

import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Toaster } from "@/components/ui/toast"
import { cn } from "@/lib/utils"

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" })

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        "antialiased",
        fontMono.variable,
        "font-sans",
        geist.variable
      )}
    >
      <body>
        <ClerkProvider appearance={{ theme: shadcn }}>
          <ThemeProvider>
            <Toaster>
              <div className="flex min-h-svh flex-col">
                <header className="flex h-14 items-center justify-between gap-4 border-b px-6">
                  <Link href="/" className="text-sm font-medium">
                    Vorpal
                  </Link>
                  <nav className="flex items-center gap-2">
                    <Show when="signed-out">
                      <SignInButton>
                        <Button variant="ghost" size="sm">
                          Sign in
                        </Button>
                      </SignInButton>
                      <SignUpButton>
                        <Button size="sm">Sign up</Button>
                      </SignUpButton>
                    </Show>
                    <Show when="signed-in">
                      {/* Org slugs are disabled on this instance, so these
                          redirect URLs must not use the `:slug` token. */}
                      <OrganizationSwitcher
                        afterCreateOrganizationUrl="/"
                        afterSelectOrganizationUrl="/"
                        afterLeaveOrganizationUrl="/"
                      />
                      <UserButton />
                    </Show>
                  </nav>
                </header>
                <main className="flex-1">{children}</main>
              </div>
            </Toaster>
          </ThemeProvider>
        </ClerkProvider>
      </body>
    </html>
  )
}
