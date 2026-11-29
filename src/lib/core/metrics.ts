import { operationalWindow } from "./operational-window";
import { scopeContains } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { can, type Principal } from "./authority";
import { canReadResourceOperation } from "./resource-access";
import type { ResourceOperationEvent } from "./resource-types";
import type { WorkflowExecutionRecord } from "../workflows/types";

export const metricsWindows = [7, 30, 90] as const;
export type MetricsDays = typeof metricsWindows[number];

export function buildCoreMetrics(
  runtime: ManagedCompanyRuntime,
  actor: Principal,
  scope: HierarchyScope,
  rollup: boolean,
  days: MetricsDays,
  now = new Date(),
  minutes = 5,
) {
  const start = new Date(now.getTime() - days * 86_400_000);
  const inWindow = (timestamp?: string) => {
    const time = timestamp ? Date.parse(timestamp) : NaN;
    return time >= start.getTime() && time <= now.getTime();
  };
  const inScope = (candidate: HierarchyScope) =>
    scopeContains(scope, candidate) && (rollup || candidate.level === scope.level);

  const approvals = {
    pending: 0, oldestPendingAgeMs: null as number | null, medianDecisionAgeMs: null as number | null,
    requested: 0, approved: 0, rejected: 0,
  };
  for (const operation of runtime.resourceOperations.list()) {
    if (operation.status !== "requested" || !inScope(operation.scope) || !canReadResourceOperation(runtime, actor, operation)) continue;
    approvals.pending++;
    const age = Math.max(0, now.getTime() - Date.parse(operation.createdAt));
    approvals.oldestPendingAgeMs = Math.max(age, approvals.oldestPendingAgeMs ?? 0);
  }

  const visibleRuns = runtime.workflows.listExecutions((run) =>
    Boolean(run.scope && inScope(run.scope) && can(runtime, actor, "core:view", run.scope)));
  const visibleRunIds = new Set(visibleRuns.map(({ workflowId }) => workflowId));
  const workflows = {
    started: 0, completed: 0, failed: 0, recovered: 0, waitingForApproval: 0, needsRecovery: 0,
  };
  for (const run of visibleRuns) {
    if (inWindow(run.startedAt)) workflows.started++;
    if (run.state === "completed" && inWindow(run.completedAt)) {
      workflows.completed++;
      if (run.lastRecovery) workflows.recovered++;
    }
    if (run.state === "paused") {
      if (run.waitingReason === "approval" && !run.error) workflows.waitingForApproval++;
      else workflows.needsRecovery++;
    }
  }

  let consumed = 0;
  let transferred = 0;
  const decisionAges: number[] = [];
  const failedRunIds = new Set<string>();
  for (const entry of runtime.ledger.getEntries({
    from: start, to: now, types: ["CORE_RESOURCE_OPERATION", "WORKFLOW_CHECKPOINT", "WORKFLOW_DLQ_ENQUEUED"],
  })) {
    if (entry.type === "CORE_RESOURCE_OPERATION") {
      const { operation, transition } = entry.payload.event as ResourceOperationEvent;
      if (!inScope(operation.scope) || !canReadResourceOperation(runtime, actor, operation)) continue;
      if (transition === "request") approvals.requested++;
      if (transition === "fulfill") {
        if (operation.destination) transferred++;
        else consumed++;
      }
      if (transition === "approve" || transition === "reject") {
        if (transition === "approve") approvals.approved++;
        else approvals.rejected++;
        decisionAges.push(Math.max(0, Date.parse(entry.timestamp) - Date.parse(operation.createdAt)));
      }
    } else {
      const { workflowId } = entry.payload;
      const checkpoint = entry.payload.record as WorkflowExecutionRecord | undefined;
      if (typeof workflowId === "string" && visibleRunIds.has(workflowId) &&
          (entry.type === "WORKFLOW_DLQ_ENQUEUED" || checkpoint?.state === "failed")) {
        failedRunIds.add(workflowId);
      }
    }
  }
  workflows.failed = failedRunIds.size;
  if (decisionAges.length > 0) {
    decisionAges.sort((left, right) => left - right);
    const middle = Math.floor(decisionAges.length / 2);
    approvals.medianDecisionAgeMs = decisionAges.length % 2
      ? decisionAges[middle] : (decisionAges[middle - 1] + decisionAges[middle]) / 2;
  }

  // Ancestor balances already include their descendants; combining rows would double count capacity.
  const canViewCapacity = can(runtime, actor, "core:view", scope);
  const allocations = !canViewCapacity ? [] : scope.level === "company"
    ? runtime.worldModel.listResources().map(({ id }) => runtime.hierarchy.getScopedResource(scope, id)!)
    : runtime.hierarchy.listScopedResources(scope);
  const resources = allocations.map(({
    resourceId, resourceName, unit, totalCapacity, availableCapacity, reservedCapacity, allocatedToChildren,
  }) => ({
    resourceId, resourceName, unit, totalCapacity, availableCapacity, allocatedToChildren,
    reservedCapacity: Math.max(0, reservedCapacity - allocatedToChildren),
  })).sort((left, right) => left.resourceName.localeCompare(right.resourceName) || left.resourceId.localeCompare(right.resourceId));

  return {
    scope, rollup, window: { days, start: start.toISOString(), end: now.toISOString() },
    operational: operationalWindow(runtime, scope, rollup, minutes, now, visibleRunIds, at => can(runtime, actor, "core:view", at)),
    approvals, workflows, capacity: { canView: canViewCapacity, resources, consumed, transferred },
  };
}

export type CoreMetrics = ReturnType<typeof buildCoreMetrics>;
