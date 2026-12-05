import { auth } from "@clerk/nextjs/server"
import { NextResponse } from "next/server"

import { AssetError } from "./asset-service"
import { StorageConfigError, StorageObjectError } from "./port"

export type ApiActor = { orgId: string; userId: string }

export async function requireApiActor(): Promise<
  { ok: true; actor: ApiActor } | { ok: false; response: NextResponse }
> {
  const { userId, orgId } = await auth()

  if (!userId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Sign in to continue." },
        { status: 401 }
      ),
    }
  }

  if (!orgId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Select an organization to continue." },
        { status: 403 }
      ),
    }
  }

  return { ok: true, actor: { orgId, userId } }
}

const ASSET_ERROR_STATUS: Record<AssetError["code"], number> = {
  validation: 400,
  forbidden: 403,
  not_found: 404,
  quota_exceeded: 413,
}

export function handleStorageRouteError(error: unknown): NextResponse {
  if (error instanceof AssetError) {
    return NextResponse.json(
      { error: error.message },
      { status: ASSET_ERROR_STATUS[error.code] }
    )
  }

  if (error instanceof SyntaxError) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  if (error instanceof StorageConfigError) {
    console.error("[storage] configuration error", error.message)
    return NextResponse.json(
      { error: "Asset storage is not configured." },
      { status: 503 }
    )
  }

  if (error instanceof StorageObjectError) {
    console.error("[storage] upstream error", error.message)
    return NextResponse.json(
      { error: "Storage service error. Please try again." },
      { status: 502 }
    )
  }

  console.error("[storage] unexpected error", error)
  return NextResponse.json(
    { error: "Something went wrong. Please try again." },
    { status: 500 }
  )
}
