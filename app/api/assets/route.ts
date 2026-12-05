import { NextResponse, type NextRequest } from "next/server"

import { listOrgImageAssets } from "@/lib/storage/asset-service"
import { handleStorageRouteError, requireApiActor } from "@/lib/storage/http"

export const runtime = "nodejs"

export async function GET(request: NextRequest) {
  const authResult = await requireApiActor()
  if (!authResult.ok) return authResult.response

  try {
    const rawLimit = Number(request.nextUrl.searchParams.get("limit") ?? "24")
    const limit = Number.isFinite(rawLimit) ? rawLimit : 24
    const assets = await listOrgImageAssets(authResult.actor.orgId, limit)
    return NextResponse.json({ assets })
  } catch (error) {
    return handleStorageRouteError(error)
  }
}
