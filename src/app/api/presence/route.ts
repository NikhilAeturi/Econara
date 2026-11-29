import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { can, CoreError, requirePermission, resolveScope } from "@/lib/core/authority";
import { HeartbeatInputSchema } from "@/lib/multiplayer/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const scope = resolveScope(runtime, query);
    requirePermission(runtime, principal, "core:view", scope);

    const channelId = new URL(request.url).searchParams.get("channelId");
    const roster = runtimeService.presence.getPresence(scope).filter((entry) =>
      can(runtime, principal, "core:view", entry.scope) &&
      (!channelId || !scope.projectId || entry.activeChannelId === channelId));
    return NextResponse.json({ success: true, roster, totalCount: roster.length });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const heartbeat = HeartbeatInputSchema.parse(await request.json());
    const { runtime, principal } = await authenticateRequest(request, heartbeat.scope.companyId);
    const scope = resolveScope(runtime, heartbeat.scope);
    requirePermission(runtime, principal, "core:view", scope);
    if (heartbeat.activeChannelId && !runtime.hierarchy.getProject(scope.projectId ?? "")?.channels.some((channel) =>
      channel.enabled && (channel.id === heartbeat.activeChannelId || channel.slug === heartbeat.activeChannelId))) {
      throw new CoreError("Channel not found in this project.", 404);
    }
    const result = runtimeService.presence.registerHeartbeat({
      scope, activeChannelId: heartbeat.activeChannelId,
      actorId: principal.actorId, name: principal.name, actorType: principal.category === "human" ? "human" : "agent",
      roles: principal.roles, status: heartbeat.status,
    });
    return NextResponse.json({ success: true, presence: result.presence, isNewJoin: result.isNewJoin });
  } catch (error) {
    return coreFailure(error);
  }
}
