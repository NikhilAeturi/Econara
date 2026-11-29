import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { CoreError, requirePermission, resolveScope } from "@/lib/core/authority";
import { ProjectChannelConfigSchema, type Project } from "@/lib/hierarchy/types";

type RouteContext = { params: Promise<{ id: string }> };

const channelKey = z.string().trim().min(1).max(120);
const target = { channelSlug: channelKey.optional(), channelId: channelKey.optional() };
const mutation = z.union([
  z.object({ channels: z.array(ProjectChannelConfigSchema).max(200) }),
  z.discriminatedUnion("action", [
    z.object({ action: z.literal("toggle"), ...target, enabled: z.boolean().optional() }),
    z.object({ action: z.literal("reorder"), channelIds: z.array(channelKey).max(200).optional(), channelSlugs: z.array(channelKey).max(200).optional() }),
    z.object({ action: z.literal("configure"), ...target, updates: ProjectChannelConfigSchema.partial() }),
  ]),
]);

async function getTarget(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const { companyId } = requestScope(request);
  const { runtime, principal } = await authenticateRequest(request, companyId);
  const project = runtime.hierarchy.findProject(id);
  if (!project) throw new CoreError("Project not found.", 404);
  const scope = resolveScope(runtime, { workspaceId: project.workspaceId, projectId: project.id });
  requirePermission(runtime, principal, "core:view", scope);
  return { runtime, principal, scope, project };
}

function channelResponse(project: Project) {
  return NextResponse.json({ success: true, projectId: project.id, projectSlug: project.slug, channels: project.channels, project });
}

export async function GET(request: Request, context: RouteContext) {
  try {
    return channelResponse((await getTarget(request, context)).project);
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const { runtime, principal, scope, project } = await getTarget(request, context);
    const body = mutation.parse(await request.json());
    const updated = await runtime.resourceOperations.transact(async () => {
      requirePermission(runtime, principal, "core:manage", scope);
      if (principal.category !== "human") throw new CoreError("A human project manager is required.", 403);
      let result: Project;
      if ("channels" in body) {
        result = runtime.hierarchy.updateProjectChannels(project.id, body.channels, principal.actorId);
      } else if (body.action === "reorder") {
        const keys = body.channelIds ?? body.channelSlugs;
        if (!keys) throw new CoreError("Provide channel IDs or slugs.", 400);
        result = runtime.hierarchy.reorderChannels(project.id, keys, principal.actorId);
      } else {
        const key = body.channelId ?? body.channelSlug;
        if (!key) throw new CoreError("Choose a channel.", 400);
        result = body.action === "toggle" ? runtime.hierarchy.toggleChannel(project.id, key, body.enabled, principal.actorId)
          : runtime.hierarchy.configureChannel(project.id, key, body.updates, principal.actorId);
      }
      await runtime.ledger.whenDurable();
      return result;
    });
    return channelResponse(updated);
  } catch (error) {
    return coreFailure(error);
  }
}
