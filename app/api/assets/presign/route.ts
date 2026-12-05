import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"

import { presignAssetUpload } from "@/lib/storage/asset-service"
import { handleStorageRouteError, requireApiActor } from "@/lib/storage/http"

export const runtime = "nodejs"

const presignSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(128),
  bytes: z.number().int().positive(),
  sha256: z.string().trim().optional(),
  source: z.enum(["upload", "thumbnail"]).optional(),
  workflowId: z.string().trim().optional(),
  acceptedPrefixes: z.array(z.string().trim().min(1).max(64)).max(16).optional(),
})

export async function POST(request: NextRequest) {
  const authResult = await requireApiActor()
  if (!authResult.ok) return authResult.response

  try {
    const raw = await request.json()
    const parsed = presignSchema.safeParse(raw)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid upload request." },
        { status: 400 }
      )
    }

    const result = await presignAssetUpload({
      orgId: authResult.actor.orgId,
      userId: authResult.actor.userId,
      ...parsed.data,
    })

    return NextResponse.json(result)
  } catch (error) {
    return handleStorageRouteError(error)
  }
}
