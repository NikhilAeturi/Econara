import type { HierarchyScope, ScopedResourceAllocation } from "../hierarchy/types";
import { scopeParams } from "../hierarchy/scope-links";
import { buildStatePath, scopeContains } from "../hierarchy/state-paths";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import type { WorkflowState } from "../workflows/types";
import { can, CoreError, type Principal } from "./authority";
import { canReadResourceOperation, resourceOperationActions } from "./resource-access";
import { resourceOperationHoldAmount } from "./resource-operations";
import { resourceWorkflowDefinition, resourceWorkflowOperationId } from "./resource-workflow";
import type { ResourceOperation } from "./resource-types";

type Balance = { available: number; reserved: number; total: number };
type Approval =
  | { status: "ready"; amount: number; sourceAfter: Balance }
  | { status: "no_allocation" }
  | { status: "insufficient"; shortfall: number };
type Completion =
  | { kind: "use"; sourceTotalAfter: number }
  | { kind: "transfer"; destinationAfter: Balance };

export interface ResourceDecisionBrief {
  operationId: string;
  checkedAt: string;
  resourceName: string;
  unit: string;
  requestedAmount: number;
  mayReview: boolean;
  source: { name: string; balance: Balance | null };
  destination?: { name: string; balance: Balance | null; active: boolean };
  approval: Approval;
  completion?: Completion;
  evidenceHref: string;
  workflow?: { id: string; displayName: string; state: WorkflowState; version?: string; awaitingApproval: boolean; recordsUse: boolean; href: string };
}

function scopeName(runtime: ManagedCompanyRuntime, scope: HierarchyScope) {
  const workspace = scope.workspaceId ? runtime.hierarchy.getWorkspace(scope.workspaceId) : undefined;
  const project = scope.projectId ? runtime.hierarchy.getProject(scope.projectId) : undefined;
  return [workspace?.name, project?.name].filter(Boolean).join(" / ") || runtime.profile.getProfile().legalName;
}

function balanceOf(allocation: ScopedResourceAllocation | undefined): Balance | null {
  if (!allocation) return null;
  return {
    total: allocation.totalCapacity,
    available: allocation.availableCapacity,
    reserved: Math.max(0, allocation.reservedCapacity - allocation.allocatedToChildren),
  };
}

function workflowRecord(runtime: ManagedCompanyRuntime, actor: Principal, operation: ResourceOperation): ResourceDecisionBrief["workflow"] {
  const run = operation.workflowId ? runtime.workflows.getExecution(operation.workflowId) : undefined;
  if (!run?.scope || run.scope.companyId !== operation.scope.companyId ||
      buildStatePath(run.scope) !== buildStatePath(operation.scope) ||
      !can(runtime, actor, "core:view", run.scope) || resourceWorkflowOperationId(run) !== operation.id) return;
  const definition = runtime.resourceWorkflow.published(run.workflowName);
  const displayName = run.workflowName === resourceWorkflowDefinition.name ? resourceWorkflowDefinition.displayName
    : definition && String(definition.version) === run.workflowVersion ? definition.displayName : run.workflowName;
  const query = scopeParams(run.scope);
  query.set("workflowId", run.workflowId);
  return {
    id: run.workflowId, displayName, state: run.state, version: run.workflowVersion,
    awaitingApproval: run.state === "paused" && run.waitingReason === "approval", recordsUse: Boolean(run.tasks["fulfill-request"]),
    href: `/api/core/workflows?${query}`,
  };
}

export function readResourceDecisionBrief(
  runtime: ManagedCompanyRuntime, actor: Principal, sourceScope: HierarchyScope, operationId: string,
): ResourceDecisionBrief {
  const operation = runtime.resourceOperations.get(operationId);
  if (!operation || sourceScope.companyId !== operation.scope.companyId ||
      buildStatePath(sourceScope) !== buildStatePath(operation.scope) || !canReadResourceOperation(runtime, actor, operation)) {
    throw new CoreError("Operation not found.", 404);
  }
  if (operation.status !== "requested") throw new CoreError("This request is no longer pending review.", 409);

  const { scope, destination, resourceId, resourceName, unit, amount } = operation;
  const sourceBalance = balanceOf(runtime.hierarchy.getScopedResource(scope, resourceId));
  const source = { name: scopeName(runtime, scope), balance: sourceBalance };
  const held = sourceBalance ? resourceOperationHoldAmount(sourceBalance.available, amount) : undefined;
  let approval: Approval;
  if (!sourceBalance) approval = { status: "no_allocation" };
  else if (held === undefined || held <= 0) approval = { status: "insufficient", shortfall: amount - sourceBalance.available };
  else approval = { status: "ready", amount: held, sourceAfter: {
    total: sourceBalance.total, available: sourceBalance.available - held, reserved: sourceBalance.reserved + held,
  } };

  const query = scopeParams(scope);
  query.set("receipt", operation.id);
  const brief: ResourceDecisionBrief = {
    operationId: operation.id, checkedAt: new Date().toISOString(), resourceName, unit, requestedAmount: amount,
    mayReview: resourceOperationActions(runtime, actor, operation).canReview, source, approval,
    evidenceHref: `/api/core/operations?${query}`, workflow: workflowRecord(runtime, actor, operation),
  };
  if (!destination) {
    if (approval.status === "ready") brief.completion = { kind: "use", sourceTotalAfter: approval.sourceAfter.total - approval.amount };
    return brief;
  }

  const destinationBalance = balanceOf(runtime.hierarchy.getScopedResource(destination, resourceId));
  const active = (!destination.workspaceId || runtime.hierarchy.getWorkspace(destination.workspaceId)?.status === "active") &&
    (!destination.projectId || runtime.hierarchy.getProject(destination.projectId)?.status === "active");
  brief.destination = { name: scopeName(runtime, destination), balance: destinationBalance, active };
  if (active && approval.status === "ready") {
    const addsToTotal = !scopeContains(destination, scope);
    brief.completion = { kind: "transfer", destinationAfter: {
      total: (destinationBalance?.total ?? 0) + (addsToTotal ? approval.amount : 0),
      available: (destinationBalance?.available ?? 0) + approval.amount,
      reserved: destinationBalance?.reserved ?? 0,
    } };
  }
  return brief;
}
