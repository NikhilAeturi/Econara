import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { can, isCompanyAdmin, requirePermission, resolveScope, CoreError } from "@/lib/core/authority";
import { runtimeService } from "@/lib/runtime-service";

const name = z.string().trim().min(1).max(120);
const description = z.string().trim().max(2000).optional();
const status = z.enum(["active", "standby", "completed", "archived", "suspended"]);
const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create_company"), name }),
  z.object({ action: z.literal("update_company"), name }),
  z.object({ action: z.literal("create_workspace"), name, description }),
  z.object({ action: z.literal("create_project"), name, description }),
  z.object({ action: z.literal("update_workspace"), name, description, status }),
  z.object({ action: z.literal("update_project"), name, description, status }),
]);

export async function GET(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    await runtime.resourceOperations.whenIdle();
    const company = resolveScope(runtime, {});
    const workspaces = runtime.hierarchy.listWorkspaces().filter((workspace) =>
      can(runtime, principal, "core:view", { ...company, level: "workspace", workspaceId: workspace.id }));
    const projects = workspaces.flatMap((workspace) => runtime.hierarchy.listProjects(workspace.id).filter((project) =>
      can(runtime, principal, "core:view", { ...company, level: "project", workspaceId: workspace.id, projectId: project.id })));
    const companyName = runtime.profile.getProfile().legalName;
    return NextResponse.json({
      companyId: runtime.companyId, companyName, workspaces, projects,
      companies: principal.operator ? runtimeService.listTenants().map(({ companyId, name }) => ({
        companyId, name: runtimeService.hostRuntime.getTenant(companyId)?.profile.getProfile().legalName || name,
      })) : [{ companyId: runtime.companyId, name: companyName }],
      permissions: {
        viewCompany: can(runtime, principal, "core:view", company),
        manageCompany: principal.category === "human" && can(runtime, principal, "core:manage", company),
        administer: isCompanyAdmin(runtime, principal) && principal.category === "human",
        manageWorkspaces: workspaces.filter(({ id }) =>
          principal.category === "human" && can(runtime, principal, "core:manage", { ...company, level: "workspace", workspaceId: id })).map(({ id }) => id),
        manageProjects: projects.filter(({ workspaceId, id }) =>
          principal.category === "human" && can(runtime, principal, "core:manage", { ...company, level: "project", workspaceId, projectId: id })).map(({ id }) => id),
      },
    });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const body = mutation.parse(await request.json());
    if (body.action === "create_company") {
      if (!principal.operator) throw new CoreError("Instance access is required to create a company.", 403);
      const companyId = `company-${randomUUID()}`;
      const tenant = runtimeService.registerTenant(companyId, { name: body.name, currencyUnit: "USD" });
      tenant.ledger.append("TENANT_ONBOARDED", { companyId, companyName: body.name, actorId: principal.actorId });
      await runtimeService.completeProvisioning(tenant);
      return NextResponse.json({ companyId, companyName: body.name }, { status: 201 });
    }
    const result = await runtime.resourceOperations.transact(async () => {
      const scope = resolveScope(runtime, query);
      requirePermission(runtime, principal, "core:manage", scope);
      if (principal.category !== "human") throw new CoreError("A human scope manager is required.", 403);
      if (body.action === "update_company" && scope.level === "company") {
        const profile = runtime.profile.updateProfile({ legalName: body.name }, {
          id: principal.actorId, name: principal.name, type: "human", companyId: principal.companyId, roles: principal.roles,
        });
        await runtime.ledger.whenDurable();
        return { companyName: profile.legalName };
      }
      if (body.action === "update_company") throw new CoreError("Choose the company scope.", 400);
      const fields = { name: body.name, description: body.description };
      const slug = body.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || randomUUID();
      const id = randomUUID();
      if (body.action === "create_workspace" && scope.level === "company") {
        const workspace = runtime.hierarchy.createWorkspace({ ...fields, slug, id: `ws-${id}` }, principal.actorId);
        if (!isCompanyAdmin(runtime, principal)) {
          runtime.hierarchy.bindRole({
            scope: { ...scope, level: "workspace", workspaceId: workspace.id },
            actorId: principal.actorId, roleId: "role:core:manager", assignedBy: principal.actorId,
          });
        }
        await runtime.ledger.whenDurable();
        return { workspace };
      }
      if (body.action === "create_project" && scope.level === "workspace") {
        const parent = runtime.hierarchy.getWorkspace(scope.workspaceId!)!;
        if (parent.status !== "active") throw new CoreError("Activate this workspace before creating a project.", 409);
        const project = runtime.hierarchy.createProject({ ...fields, slug, id: `proj-${id}`, workspaceId: parent.id }, principal.actorId);
        if (!isCompanyAdmin(runtime, principal)) {
          runtime.hierarchy.bindRole({
            scope: { ...scope, level: "project", projectId: project.id },
            actorId: principal.actorId, roleId: "role:core:manager", assignedBy: principal.actorId,
          });
        }
        await runtime.ledger.whenDurable();
        return { project };
      }
      if (body.action === "update_workspace" && scope.level === "workspace") {
        const workspace = runtime.hierarchy.updateWorkspace(scope.workspaceId!, { ...fields, status: body.status }, principal.actorId);
        await runtime.ledger.whenDurable();
        return { workspace };
      }
      if (body.action === "update_project" && scope.level === "project") {
        const project = runtime.hierarchy.updateProject(scope.projectId!, { ...fields, status: body.status }, principal.actorId);
        await runtime.ledger.whenDurable();
        return { project };
      }
      throw new CoreError("Choose the correct scope for this change.", 400);
    });
    return NextResponse.json(result, { status: body.action.startsWith("create_") ? 201 : 200 });
  } catch (error) {
    return coreFailure(error);
  }
}
