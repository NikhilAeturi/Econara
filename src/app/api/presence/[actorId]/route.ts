import { NextResponse } from "next/server";
import { OPERATOR_ACTOR_ID } from "@/lib/api/operator-session";
import { runtimeService } from "@/lib/runtime-service";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/presence/[actorId]
 * Explicitly marks an actor as disconnected / leaving.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ actorId: string }> }
) {
  try {
    const { actorId } = await params;
    if (!actorId) {
      return NextResponse.json(
        { success: false, error: "actorId parameter is required" },
        { status: 400 }
      );
    }

    if (actorId !== OPERATOR_ACTOR_ID) return NextResponse.json({ error: "Actor not found." }, { status: 404 });
    const removed = runtimeService.presence.leave(actorId);

    return NextResponse.json({
      success: true,
      actorId,
      removed,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to process leave" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/presence/[actorId]
 * Supports navigator.sendBeacon during page unload / component unmount.
 * W3C sendBeacon always sends POST.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ actorId: string }> }
) {
  return DELETE(request, context);
}
