import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { ProjectChannelConfig } from "@/lib/hierarchy/types";

const KNOWN_ACTOR_ROLES: Record<string, string[]> = {
  "actor:root:admin": ["*"],
  "actor:human:elena_v": ["role:executive:board_member", "role:admin"],
  "actor:human:alex_r": ["role:finance:treasury_director", "role:finance:settlement_clerk"],
  "actor:human:dev_marcus": ["role:developer"],
  "actor:human:viewer_sam": ["role:logistics:viewer"],
};

function isRoleAuthorized(role: string): boolean {
  const r = role.trim();
  if (r === "*" || r === "admin" || r === "owner") return true;
  if (r.startsWith("role:admin")) return true;
  if (r.includes("project:lead")) return true;
  if (r.includes("workspace:owner")) return true;
  if (r.includes("executive:board_member")) return true;
  return false;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const project = runtimeService.hierarchy.findProject(id);

    if (!project) {
      return NextResponse.json(
        { success: false, error: `Project '${id}' not found` },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      projectId: project.id,
      projectSlug: project.slug,
      channels: project.channels,
      project,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const project = runtimeService.hierarchy.findProject(id);

    if (!project) {
      return NextResponse.json(
        { success: false, error: `Project '${id}' not found` },
        { status: 404 }
      );
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    // Determine actor roles for CapBAC check
    let roles: string[] = [];
    const headerRoles = request.headers.get("x-actor-roles");
    const headerActorId = request.headers.get("x-actor-id");

    if (headerRoles) {
      roles = headerRoles.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (headerActorId && KNOWN_ACTOR_ROLES[headerActorId]) {
      roles = KNOWN_ACTOR_ROLES[headerActorId];
    } else if (Array.isArray(body?.actor?.roles)) {
      roles = body.actor.roles;
    } else if (Array.isArray(body?.actorRoles)) {
      roles = body.actorRoles;
    } else if (body?.actor?.id && KNOWN_ACTOR_ROLES[body.actor.id]) {
      roles = KNOWN_ACTOR_ROLES[body.actor.id];
    } else if (body?.actorId && KNOWN_ACTOR_ROLES[body.actorId]) {
      roles = KNOWN_ACTOR_ROLES[body.actorId];
    }

    // If an actor identity was provided, enforce CapBAC roles
    const hasActorIdentity =
      Boolean(headerRoles) ||
      Boolean(headerActorId) ||
      Boolean(body?.actor?.roles) ||
      Boolean(body?.actorRoles) ||
      Boolean(body?.actor?.id) ||
      Boolean(body?.actorId);

    if (hasActorIdentity) {
      const authorized = roles.some(isRoleAuthorized);
      if (!authorized) {
        return NextResponse.json(
          {
            success: false,
            error: "Unauthorized: Actor lacks required role or permissions for project channel configuration",
          },
          { status: 403 }
        );
      }
    }

    let updatedProject;
    if (Array.isArray(body.channels)) {
      updatedProject = runtimeService.hierarchy.updateProjectChannels(project.id, body.channels);
    } else if (body.action === "toggle") {
      const target = body.channelSlug || body.channelId;
      if (!target) {
        return NextResponse.json(
          { success: false, error: "Missing channelSlug or channelId for toggle action" },
          { status: 400 }
        );
      }
      updatedProject = runtimeService.hierarchy.toggleChannel(project.id, target, body.enabled);
    } else if (body.action === "reorder") {
      const targets = body.channelIds || body.channelSlugs;
      if (!Array.isArray(targets)) {
        return NextResponse.json(
          { success: false, error: "Missing channelIds or channelSlugs array for reorder action" },
          { status: 400 }
        );
      }
      updatedProject = runtimeService.hierarchy.reorderChannels(project.id, targets);
    } else if (body.action === "configure") {
      const target = body.channelSlug || body.channelId;
      if (!target || !body.updates) {
        return NextResponse.json(
          { success: false, error: "Missing channel target or updates for configure action" },
          { status: 400 }
        );
      }
      updatedProject = runtimeService.hierarchy.configureChannel(project.id, target, body.updates);
    } else {
      return NextResponse.json(
        { success: false, error: "Invalid channel update payload: missing channels array or valid action" },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      projectId: updatedProject.id,
      projectSlug: updatedProject.slug,
      channels: updatedProject.channels,
      project: updatedProject,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}
