import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import type { WorkflowExecutionRecord } from "../workflows/types";
import { can, type Principal } from "./authority";

export function canManageWorkflow(runtime: ManagedCompanyRuntime, principal: Principal, scope: HierarchyScope) {
  return principal.category === "human" && can(runtime, principal, "core:manage", scope);
}

export function canRecoverWorkflow(runtime: ManagedCompanyRuntime, principal: Principal, record: WorkflowExecutionRecord) {
  const scope = record.scope;
  return Boolean(scope && can(runtime, principal, "core:view", scope) &&
    (canManageWorkflow(runtime, principal, scope) ||
      (record.launchedBy?.id === principal.actorId && can(runtime, principal, "core:request", scope))));
}
