import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import type { ActorCategory } from "../identity/types";
import type { HierarchyScope } from "../hierarchy/types";
import type { UnitDefinition } from "../kernel/ontology-types";

export interface Principal {
  actorId: string;
  companyId: string;
  name: string;
  category: ActorCategory;
  roles: string[];
  operator: boolean;
}

export class CoreError extends Error {
  readonly code = "ECONARA_CORE_HTTP";
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "CoreError";
  }
}

export const coreRoles = [
  { id: "role:core:viewer", name: "Viewer", actions: ["core:view", "files:read"] },
  { id: "role:core:requester", name: "Requester", actions: ["core:view", "core:request", "files:read"] },
  { id: "role:core:approver", name: "Approver", actions: ["core:view", "core:approve", "files:read"] },
  {
    id: "role:core:manager", name: "Scope manager",
    actions: ["core:view", "core:request", "core:approve", "core:allocate", "core:manage", "files:*"],
  },
] as const;

export function defineCoreRoles(runtime: ManagedCompanyRuntime): void {
  for (const role of coreRoles) {
    if (!runtime.identity.roleGraph.getRole(role.id)) {
      runtime.identity.defineRole({
        roleId: role.id, displayName: role.name, description: role.actions.join(", "),
        permittedActions: [...role.actions], inheritsFrom: [],
      });
    }
  }
}

export function isCompanyAdmin(runtime: ManagedCompanyRuntime, principal: Principal): boolean {
  return runtime.companyId === principal.companyId &&
    (principal.operator || runtime.identity.isActionPermitted(principal.actorId, "core:manage-members"));
}

export function can(runtime: ManagedCompanyRuntime, principal: Principal, action: string, scope: HierarchyScope): boolean {
  if (runtime.companyId !== scope.companyId || scope.companyId !== principal.companyId) return false;
  if (isCompanyAdmin(runtime, principal)) return true;
  return scope.level === "company"
    ? runtime.identity.isActionPermitted(principal.actorId, action)
    : runtime.hierarchy.isActionPermitted(principal.actorId, action, scope);
}

export function requirePermission(runtime: ManagedCompanyRuntime, principal: Principal, action: string, scope: HierarchyScope) {
  if (!can(runtime, principal, action, scope)) throw new CoreError("Your role does not allow this action in the selected scope.", 403);
}

export function resolveScope(runtime: ManagedCompanyRuntime, selection: { workspaceId?: string; projectId?: string }): HierarchyScope {
  const { workspaceId, projectId } = selection;
  const companyId = runtime.companyId;
  if (!workspaceId && !projectId) return { level: "company", companyId };
  const workspace = workspaceId ? runtime.hierarchy.getWorkspace(workspaceId) : undefined;
  const project = projectId ? runtime.hierarchy.getProject(projectId) : undefined;
  if (!workspace || (projectId && project?.workspaceId !== workspace.id)) {
    throw new CoreError("Scope not found.", 404);
  }
  return project
    ? { level: "project", companyId, workspaceId: workspace.id, projectId: project.id }
    : { level: "workspace", companyId, workspaceId: workspace.id };
}

export function validateCapacityAmount(amount: number, unit: UnitDefinition | undefined) {
  const precision = unit?.isFractional ? unit.precision ?? 6 : unit ? 0 : 6;
  const [mantissa, exponent = "0"] = amount.toString().split("e");
  const places = Math.max(0, (mantissa.split(".")[1]?.length ?? 0) - Number(exponent));
  if (places > precision || amount > Number.MAX_SAFE_INTEGER / (10 ** precision)) {
    throw new CoreError(precision ? `Use at most ${precision} decimal places within the supported capacity range.` :
      "This unit requires a safe whole number.", 400);
  }
}
