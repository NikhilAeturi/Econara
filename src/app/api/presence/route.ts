import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { HeartbeatInputSchema } from "@/lib/multiplayer/types";
import type { HierarchyScopeLevel } from "@/lib/hierarchy/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/presence
 * Query active collaborators and autonomous agents by scope.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") || runtimeService.companyId;
    const workspaceId = searchParams.get("workspaceId") || undefined;
    const projectId = searchParams.get("projectId") || undefined;
    const channelId = searchParams.get("channelId") || undefined;

    const level: HierarchyScopeLevel = projectId
      ? "project"
      : workspaceId
      ? "workspace"
      : "company";

    let roster = runtimeService.presence.getPresence({
      level,
      companyId,
      workspaceId,
      projectId,
    });

    if (channelId && projectId) {
      roster = roster.filter((p) => p.activeChannelId === channelId);
    }

    const stats = runtimeService.presence.getStats();

    return NextResponse.json({
      success: true,
      roster,
      totalCount: roster.length,
      stats,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to fetch presence" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/presence
 * Heartbeat ping from human operator or autonomous agent.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const validated = HeartbeatInputSchema.parse(body);

    const result = runtimeService.presence.registerHeartbeat(validated);
    const stats = runtimeService.presence.getStats();

    return NextResponse.json({
      success: true,
      presence: result.presence,
      isNewJoin: result.isNewJoin,
      totalOnline: stats.totalOnline,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    const status = error.name === "ZodError" ? 400 : 500;
    return NextResponse.json(
      { success: false, error: error.message || "Failed to register presence heartbeat" },
      { status }
    );
  }
}
