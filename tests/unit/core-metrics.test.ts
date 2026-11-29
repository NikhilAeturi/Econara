import assert from "node:assert/strict";
import { test } from "node:test";
import { defineCoreRoles, type Principal } from "../../src/lib/core/authority";
import { buildCoreMetrics } from "../../src/lib/core/metrics";
import type { HierarchyScope } from "../../src/lib/hierarchy/types";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";

const day = 86_400_000;
const january = (date: number) => new Date(Date.UTC(2026, 0, date));

test("operational metrics use durable event dates and isolate project and destination scopes", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: january(10) });
  const runtime = new ManagedCompanyRuntime("metrics-company");
  context.after(() => runtime.close());
  defineCoreRoles(runtime);

  const company = { level: "company", companyId: runtime.companyId } as const;
  const workspace = { ...company, level: "workspace", workspaceId: "workspace" } as const;
  const project = { ...workspace, level: "project", projectId: "visible-project" } as const;
  const sibling = { ...project, projectId: "private-project" };
  const resourceId = "metrics-units";
  runtime.registerDynamicResource({ id: resourceId, name: "Capacity", type: "custom", unit: "units", totalCapacity: 100 });
  runtime.hierarchy.createWorkspace({ id: workspace.workspaceId, name: "Operations" });
  runtime.hierarchy.allocateQuota({ parentScope: company, targetScope: workspace, resourceId, amount: 50 });
  for (const scope of [project, sibling]) {
    runtime.hierarchy.createProject({ id: scope.projectId, workspaceId: workspace.workspaceId, name: scope.projectId });
    runtime.hierarchy.allocateQuota({ parentScope: workspace, targetScope: scope, resourceId, amount: 20 });
  }

  const admin: Principal = { actorId: "admin", name: "Admin", companyId: company.companyId, category: "human", operator: true, roles: [] };
  const reviewer: Principal = { ...admin, actorId: "reviewer", name: "Reviewer", operator: false };
  const agent: Principal = { ...reviewer, actorId: "agent", name: "Capacity agent", category: "agent" };
  runtime.identity.registerActor({
    actorId: reviewer.actorId, name: reviewer.name, category: reviewer.category, trustLevel: "supervised", assignedRoles: [],
  });
  for (const scope of [workspace, project]) runtime.hierarchy.bindRole({
    scope, actorId: reviewer.actorId, roleId: "role:core:approver", assignedBy: admin.actorId,
  });

  const operations = runtime.resourceOperations;
  const request = (idempotencyKey: string, scope: HierarchyScope = project, destination?: HierarchyScope) =>
    operations.transact(() => operations.request({ actor: agent, scope, destination, resourceId, amount: 4, reason: "Reserve capacity", idempotencyKey }));
  await request("old-pending");
  context.mock.timers.setTime(january(26).getTime());
  const approved = await request("visible-approval");
  await request("private-approval", sibling);
  await request("private-destination", project, sibling);
  context.mock.timers.setTime(january(27).getTime());
  const rejected = await request("visible-rejection");
  context.mock.timers.setTime(january(28).getTime());
  await operations.transact(() => operations.decide({ actor: reviewer, transition: "approve", operationId: approved.id, idempotencyKey: "approve-visible" }));
  await operations.transact(() => operations.decide({ actor: reviewer, transition: "reject", operationId: rejected.id, idempotencyKey: "reject-visible" }));
  await operations.transact(() => operations.decide({ actor: reviewer, transition: "fulfill", operationId: approved.id, idempotencyKey: "fulfill-visible" }));

  let fail = true;
  runtime.workflows.registerWorkflow({
    name: "workflow-health", version: "1", description: "Reconciles and retries a failed task",
    failureStrategy: "hold_for_manual_intervention",
    tasks: [{
      name: "step", dependencies: [],
      execute: async () => {
        if (fail) throw new Error("Test task failed");
        return { completed: true };
      },
      reconcile: async () => ({ status: "retry" }),
    }],
  });
  const start = (scope: HierarchyScope, key: string) => runtime.workflows.executeWorkflow("workflow-health", null, {
    launch: { scope, key, actor: { id: agent.actorId, name: agent.name } },
  });
  const visibleRun = await start(project, "visible-workflow");
  const privateRun = await start(sibling, "private-workflow");
  assert.equal(visibleRun.state, "paused");
  assert.equal(privateRun.state, "paused");
  fail = false;
  context.mock.timers.setTime(january(29).getTime());
  const recovered = await runtime.workflows.resumeWorkflow(visibleRun.workflowId, reviewer.actorId);
  assert.equal(recovered.state, "completed");

  const now = january(30);
  const scoped = buildCoreMetrics(runtime, reviewer, company, true, 7, now);
  assert.deepEqual(scoped.window, { days: 7, start: january(23).toISOString(), end: now.toISOString() });
  assert.deepEqual(scoped.approvals, {
    approved: 1, rejected: 1, requested: 2, pending: 1, oldestPendingAgeMs: 20 * day, medianDecisionAgeMs: 1.5 * day,
  });
  assert.deepEqual(scoped.workflows, {
    started: 1, completed: 1, failed: 1, recovered: 1, waitingForApproval: 0, needsRecovery: 0,
  });
  assert.deepEqual(scoped.capacity, { canView: false, resources: [], consumed: 1, transferred: 0 });

  const all = buildCoreMetrics(runtime, admin, company, true, 30, now);
  assert.equal(all.approvals.requested, 5);
  assert.equal(all.approvals.pending, 3);
  assert.equal(all.workflows.failed, 2);
  assert.equal(all.workflows.needsRecovery, 1);
  const projectMetrics = buildCoreMetrics(runtime, reviewer, project, false, 30, now);
  assert.equal(projectMetrics.approvals.requested, 3);
  assert.equal(projectMetrics.capacity.resources[0]?.totalCapacity, 16);
});
