import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"

import { completeAssetUpload } from "@/lib/storage/asset-service"
import { handleStorageRouteError, requireApiActor } from "@/lib/storage/http"

export const runtime = "nodejs"

const completeSchema = z.object({
  width: z.number().int().positive().max(100_000).optional(),
  height: z.number().int().positive().max(100_000).optional(),
  durationMs: z.number().int().nonnegative().max(86_400_000).optional(),
})

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const authResult = await requireApiActor()
  if (!authResult.ok) return authResult.response

  try {
    const { id } = await context.params
    const bodyText = await request.text()
    const raw = bodyText.trim().length > 0 ? JSON.parse(bodyText) : {}
    const parsed = completeSchema.safeParse(raw)

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid metadata." },
        { status: 400 }
      )
    }

    const asset = await completeAssetUpload({
      orgId: authResult.actor.orgId,
      assetId: id,
      ...parsed.data,
    })

    return NextResponse.json({ asset })
  } catch (error) {
    return handleStorageRouteError(error)
  }
}
