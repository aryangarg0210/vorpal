import type { NextConfig } from "next"

/**
 * Baseline security headers for every route.
 *
 * No full Content-Security-Policy yet: Clerk, Liveblocks and Trigger.dev's
 * realtime each need their script, frame and socket origins allow-listed, and
 * a wrong guess there breaks sign-in. `frame-ancestors` is the one directive
 * that restricts nothing the app itself loads, so it ships now.
 */
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  // `X-Frame-Options` for browsers that predate `frame-ancestors`.
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Without `preload`: joining the preload list is hard to undo, and should
  // be a deliberate decision once every subdomain is known to serve HTTPS.
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
]

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }]
  },
}

export default nextConfig
