import { clerkMiddleware } from "@clerk/nextjs/server"

const PUBLIC_ROUTES = ["/", "/sign-in(.*)", "/sign-up(.*)", "/api/webhook/clerk"]

export default clerkMiddleware({
  publicRoutes: PUBLIC_ROUTES,
})

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/:path*",
  ],
}
