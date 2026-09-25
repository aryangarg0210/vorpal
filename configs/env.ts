import { z } from "zod"

/**
 * The server's required environment, checked once at boot.
 *
 * `configs/config.ts` reads variables lazily and falls back to "", so a missing
 * key surfaces as a confusing failure on the first request that happens to
 * need it — a Neon "invalid connection string", a Clerk 401. Checking here
 * turns that into one error at startup that names every missing variable.
 *
 * Trigger.dev workers read their own environment from the Trigger.dev
 * dashboard and are not covered here; `GEMINI_API_KEY` is only needed there.
 */
const serverEnvSchema = z
  .object({
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z.string().startsWith("pk_"),
    CLERK_SECRET_KEY: z.string().startsWith("sk_"),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    TRIGGER_SECRET_KEY: z.string().startsWith("tr_"),
    LIVEBLOCKS_SECRET_KEY: z.string().startsWith("sk_").optional(),
    // Set by `liveblocks dev`; replaces the secret key locally.
    LIVEBLOCKS_BASE_URL: z.url().optional(),
  })
  .refine((env) => env.LIVEBLOCKS_SECRET_KEY || env.LIVEBLOCKS_BASE_URL, {
    path: ["LIVEBLOCKS_SECRET_KEY"],
    message: "required unless running against the Liveblocks dev server",
  })

export function assertServerEnv(): void {
  const result = serverEnvSchema.safeParse(process.env)
  if (result.success) return

  // Names and reasons only — never values, which are secrets.
  const problems = result.error.issues
    .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
    .join("\n")
  throw new Error(`Invalid server environment:\n${problems}`)
}
