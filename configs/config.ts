function env(name: string, fallback = ""): string {
  return process.env[name] ?? fallback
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
} as const
