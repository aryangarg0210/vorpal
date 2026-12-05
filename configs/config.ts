import type { MediaOperationKind } from "@/lib/media/types"

const DEFAULT_MEDIA_ORDER: readonly string[] = ["sharp", "transloadit"]

function env(name: string, fallback = ""): string {
  return process.env[name] ?? fallback
}

function normalizeStringList(items: readonly unknown[]): string[] {
  return items
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
}

function parseProviderList(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      return Array.isArray(parsed) ? normalizeStringList(parsed) : []
    } catch {
      return []
    }
  }
  return normalizeStringList(trimmed.split(","))
}

function parseMediaRoutes(
  raw: string
): Partial<Record<MediaOperationKind, readonly string[]>> {
  const trimmed = raw.trim()
  if (!trimmed) return {}
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {}
    }
    const routes: Record<string, readonly string[]> = {}
    for (const [kind, value] of Object.entries(parsed)) {
      const providers = Array.isArray(value)
        ? normalizeStringList(value)
        : typeof value === "string"
          ? parseProviderList(value)
          : []
      if (providers.length > 0) {
        routes[kind] = providers
      }
    }
    return routes
  } catch {
    return {}
  }
}

export const config = {
  clerk: {
    get publishableKey() {
      return env("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY")
    },
    get secretKey() {
      return env("CLERK_SECRET_KEY")
    },
    get signInUrl() {
      return env("NEXT_PUBLIC_CLERK_SIGN_IN_URL", "/sign-in")
    },
    get signUpUrl() {
      return env("NEXT_PUBLIC_CLERK_SIGN_UP_URL", "/sign-up")
    },
    get signInFallbackRedirectUrl() {
      return env("NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL", "/")
    },
    get signUpFallbackRedirectUrl() {
      return env("NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL", "/")
    },
  },
  database: {
    get url() {
      return env("DATABASE_URL")
    },
    get urlUnpooled() {
      return env("DATABASE_URL_UNPOOLED")
    },
  },
  neon: {
    get branch() {
      return env("NEON_BRANCH", "dev-drizzle-setup")
    },
  },
  trigger: {
    get secretKey() {
      return env("TRIGGER_SECRET_KEY")
    },
  },
  r2: {
    get accountId() {
      return env("R2_ACCOUNT_ID")
    },
    get accessKeyId() {
      return env("R2_ACCESS_KEY_ID")
    },
    get secretAccessKey() {
      return env("R2_SECRET_ACCESS_KEY")
    },
    get bucket() {
      return env("R2_BUCKET")
    },
    get endpoint() {
      const explicit = env("R2_S3_ENDPOINT")
      if (explicit) return explicit
      const accountId = env("R2_ACCOUNT_ID")
      return accountId ? `https://${accountId}.r2.cloudflarestorage.com` : ""
    },
  },
  transloadit: {
    get key() {
      return env("TRANSLOADIT_KEY")
    },
    get secret() {
      return env("TRANSLOADIT_SECRET")
    },
    get exportCredentials() {
      return env("TRANSLOADIT_EXPORT_CREDENTIALS")
    },
    get webhookSecret() {
      return env("TRANSLOADIT_WEBHOOK_SECRET")
    },
    get webhookBaseUrl() {
      return env("TRANSLOADIT_WEBHOOK_BASE_URL") || env("APP_URL")
    },
  },
  media: {
    get defaultOrder(): readonly string[] {
      const parsed = parseProviderList(env("MEDIA_DEFAULT_ORDER"))
      return parsed.length > 0 ? parsed : DEFAULT_MEDIA_ORDER
    },
    get routeOverrides(): Partial<
      Record<MediaOperationKind, readonly string[]>
    > {
      return parseMediaRoutes(env("MEDIA_ROUTES"))
    },
  },
} as const
