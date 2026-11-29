import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultPolicy, quiet } from "../../src/lib/core/inbox-policy";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { buildCoreMetrics } from "../../src/lib/core/metrics";
import { listCoreInboxAlerts } from "../../src/lib/core/inbox-alerts";
import type { Principal } from "../../src/lib/core/authority";

test("quiet hours cross UTC midnight and policies inherit until overridden", async t => {
  const runtime = new ManagedCompanyRuntime("policy-tenant");
  t.after(() => runtime.close());
  const root = { companyId: runtime.companyId, level: "company" as const };
  const ws = { ...root, workspaceId: "a", level: "workspace" as const };
  const project = { ...ws, projectId: "b", level: "project" as const };
  const policy = { ...defaultPolicy, approvalMinutes: 7, quietStartUtc: 23, quietEndUtc: 6 };
  await runtime.inboxDeadlines.setPolicy(root, "manager", policy, 0);
  assert.deepEqual(runtime.inboxDeadlines.policy(project).policy, policy);
  for (const [hour, expected] of [[23, true], [0, true], [5, true], [6, false], [22, false]] as const) {
    assert.equal(quiet(policy, Date.UTC(2026, 1, 1, hour)), expected);
  }
  const local = { ...policy, approvalMinutes: 2 };
  await runtime.inboxDeadlines.setPolicy(ws, "manager", local, 0);
  assert.deepEqual(runtime.inboxDeadlines.policy(project).policy, local);
  await assert.rejects(runtime.inboxDeadlines.setPolicy(ws, "manager", policy, 0), /changed/);
});

test("a closed five-minute anomaly produces one durable manager notice and survives projection replay", async t => {
  const initial = Date.UTC(2026, 1, 3, 8);
  t.mock.timers.enable({ apis: ["Date"], now: initial });
  const runtime = new ManagedCompanyRuntime("anomaly-tenant");
  t.after(() => runtime.close());
  const scope = { companyId: runtime.companyId, level: "company" as const };
  const admin: Principal = { actorId: "manager", name: "Manager", category: "human", companyId: scope.companyId, roles: [], operator: true };
  t.mock.timers.setTime(initial + 60 * 60_000);
  await runtime.ledger.appendDurable("OPERATION_OCC_CONFLICT", { operationId: "a" });
  await runtime.ledger.appendDurable("EXECUTION_STARTED", { operationId: "b" });
  const view = buildCoreMetrics(runtime, admin, scope, false, 7).operational;
  assert.equal(view.kernelConflictRate, 0.5); assert.equal(view.conflicts, 1); assert.ok(view.bands[0].unusual);
  t.mock.timers.setTime(initial + 80 * 60_000);
  await runtime.inboxDeadlines.synchronize(); await runtime.inboxDeadlines.synchronize();
  const alerts = listCoreInboxAlerts(runtime, admin, scope, false);
  assert.equal(alerts.filter(a => a.kind === "metric_anomaly").length, 1);
  const entries = runtime.ledger.getEntries({ types: ["CORE_METRIC_ANOMALY"] }); assert.equal(entries.length, 1);
  assert.equal(alerts[0].createdAt, new Date(initial + 65 * 60_000).toISOString());
  const checkpoints = runtime.ledger.getEntries({ types: ["CORE_METRIC_WINDOW_EVALUATED"] });
  assert.equal(checkpoints.length, 1);
  runtime.inboxDeadlines.clear();
  runtime.inboxDeadlines.replay(entries[0]);
  runtime.inboxDeadlines.replay(checkpoints[0]);
  t.mock.timers.setTime(initial + 95 * 60_000);
  await runtime.inboxDeadlines.synchronize();
  assert.equal(runtime.ledger.getEntries({ types: ["CORE_METRIC_WINDOW_EVALUATED"] }).length, 1);
  assert.equal(listCoreInboxAlerts(runtime, admin, scope, false)[0].id, alerts[0].id);
});
