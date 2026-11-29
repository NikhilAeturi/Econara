import { NextResponse } from "next/server";
import { z } from "zod";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { can, CoreError, requirePermission, resolveScope, validateCapacityAmount } from "@/lib/core/authority";
import { recentScopeActivity } from "@/lib/core/scoped-audit";

const mutation = z.object({
  action: z.enum(["allocate", "reclaim"]),
  resourceId: z.string().min(1).max(160),
  amount: z.number().positive(),
});

async function getTarget(request: Request) {
  const query = requestScope(request);
  const { runtime, principal } = await authenticateRequest(request, query.companyId);
  const scope = resolveScope(runtime, query);
  if (scope.level === "company") throw new CoreError("Choose a workspace or project.", 400);
  requirePermission(runtime, principal, "core:view", scope);
  const parentScope: HierarchyScope = scope.level === "project"
    ? { level: "workspace", companyId: runtime.companyId, workspaceId: scope.workspaceId }
    : { level: "company", companyId: runtime.companyId };
  return { runtime, principal, scope, parentScope };
}

export async function GET(request: Request) {
  try {
    const { runtime, principal, scope, parentScope } = await getTarget(request);
    await runtime.resourceOperations.whenIdle();
    const entries = recentScopeActivity(runtime.ledger, scope, destination => can(runtime, principal, "core:view", destination));
    const canAllocate = principal.category === "human" && can(runtime, principal, "core:allocate", parentScope);
    const allocations = runtime.hierarchy.listScopedResources(scope);
    const parentResources = canAllocate ? (parentScope.level === "company"
      ? runtime.worldModel.listResources().map(({ id }) => runtime.hierarchy.getScopedResource(parentScope, id)!)
      : runtime.hierarchy.listScopedResources(parentScope)).map(({ resourceId, resourceName, unit, availableCapacity }) => ({
        id: resourceId, name: resourceName, unit, available: availableCapacity,
      })) : [];
    const bindings = runtime.hierarchy.listRoleBindings(undefined, scope).map(({ bindingId, actorId, roleId }) => ({
      bindingId, actorId, roleId,
      name: runtime.identity.getActor(actorId)?.name ?? actorId,
      role: runtime.identity.roleGraph.getRole(roleId)?.displayName ?? roleId,
    }));
    return NextResponse.json({ scope, allocations, parentResources, canAllocate, bindings, entries });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { runtime, principal, scope, parentScope } = await getTarget(request);
    const change = mutation.parse(await request.json());
    await runtime.resourceOperations.transact(async () => {
      requirePermission(runtime, principal, "core:allocate", parentScope);
      if (principal.category !== "human") throw new CoreError("A human allocation manager is required.", 403);
      const resource = runtime.worldModel.getResource(change.resourceId);
      if (!resource) throw new CoreError("Resource not found.", 404);
      validateCapacityAmount(change.amount, runtime.ontology.getUnit(resource.unit));
      const params = { parentScope, targetScope: scope, resourceId: change.resourceId, amount: change.amount, actorId: principal.actorId };
      if (change.action === "allocate") {
        if (runtime.hierarchy.getWorkspace(scope.workspaceId!)?.status !== "active" ||
            (scope.projectId && runtime.hierarchy.getProject(scope.projectId)?.status !== "active")) {
          throw new CoreError("Allocate resources to active scopes.", 409);
        }
        runtime.hierarchy.allocateQuota(params);
      } else {
        runtime.hierarchy.reclaimQuota(params);
      }
      await runtime.ledger.whenDurable();
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    return coreFailure(error);
  }
}
