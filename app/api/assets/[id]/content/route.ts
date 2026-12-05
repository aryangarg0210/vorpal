import { NextResponse, type NextRequest } from "next/server"

import { resolveAssetDownloadUrl } from "@/lib/storage/asset-service"
import { handleStorageRouteError, requireApiActor } from "@/lib/storage/http"

export const runtime = "nodejs"

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireApiActor()
  if (!authResult.ok) return authResult.response

  try {
    const { id } = await context.params
    const download = request.nextUrl.searchParams.get("download") === "1"

    const signedUrl = await resolveAssetDownloadUrl({
      orgId: authResult.actor.orgId,
      assetId: id,
      download,
    })

    return NextResponse.redirect(signedUrl, {
      status: 307,
      headers: {
        "Cache-Control": "private, max-age=300",
        Vary: "Cookie",
      },
    })
  } catch (error) {
    return handleStorageRouteError(error)
  }
}
