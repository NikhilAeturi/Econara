import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { GET as getBrief } from "../../src/app/api/core/operations/brief/route";
import { GET as getOperation, POST as postOperation } from "../../src/app/api/core/operations/route";
import { GET as getWorkflow } from "../../src/app/api/core/workflows/route";
import type { Principal } from "../../src/lib/core/authority";
import type { ResourceDecisionBrief } from "../../src/lib/core/resource-decision-brief";
import { verifyResourceReceipt } from "../../src/lib/core/resource-operations";
import { resourceWorkflowOperationId } from "../../src/lib/core/resource-workflow";
import { scopeParams } from "../../src/lib/hierarchy/scope-links";
import type { HierarchyScope } from "../../src/lib/hierarchy/types";
import { runtimeService } from "../../src/lib/runtime-service";

function request(path: string, key?: string, body?: object) {
  const headers = new Headers();
  if (key) headers.set("Authorization", `Bearer ${key}`);
  if (body) {
    headers.set("Content-Type", "application/json");
    headers.set("Idempotency-Key", randomUUID());
  }
  return new Request(`http://localhost${path}`, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body) });
}

test("a pending request brief reads live scope balances, signed evidence, and only explicit workflow links", async (context) => {
  const runtime = await runtimeService.ready();
  context.after(() => runtimeService.hostRuntime.close());
  const { companyId, hierarchy } = runtime;
  const company = { level: "company", companyId } as const;
  const workspace = { level: "workspace", companyId, workspaceId: "source-ws" } as const;
  const otherWorkspace = { level: "workspace", companyId, workspaceId: "destination-ws" } as const;
  const source = { ...workspace, level: "project", projectId: "source-project" } as const;
  const destination = { ...otherWorkspace, level: "project", projectId: "destination-project" } as const;
  const resourceId = "logs-capacity";
  hierarchy.createWorkspace({ id: workspace.workspaceId, name: "Operations" });
  hierarchy.createWorkspace({ id: otherWorkspace.workspaceId, name: "Recovery" });
  hierarchy.createProject({ id: source.projectId, workspaceId: workspace.workspaceId, name: "Backups" });
  hierarchy.createProject({ id: destination.projectId, workspaceId: otherWorkspace.workspaceId, name: "Replica" });
  runtime.registerDynamicResource({ id: resourceId, name: "Storage slots", type: "custom", unit: "units", totalCapacity: 100 });
  for (const [parentScope, targetScope, amount] of [
    [company, workspace, 60], [workspace, source, 35], [company, otherWorkspace, 30], [otherWorkspace, destination, 10],
  ] as const) hierarchy.allocateQuota({ parentScope, targetScope, resourceId, amount });

  async function member(name: string, category: "agent" | "human", roleId: string, scopes: readonly HierarchyScope[]) {
    const actorId = `actor:${category}:${name.toLowerCase()}`;
    runtime.identity.registerActor({ actorId, name, category, assignedRoles: [], trustLevel: "supervised" });
    for (const scope of scopes) hierarchy.bindRole({ scope, actorId, roleId, assignedBy: "actor:root:admin" });
    const { key } = await runtime.actorCredentials.issue(actorId, "Brief acceptance", "actor:root:admin");
    const principal: Principal = { actorId, companyId, name, category, operator: false, roles: [] };
    return { key, principal };
  }
  const scopes = [workspace, source, otherWorkspace, destination] as const;
  const agent = await member("Agent", "agent", "role:core:requester", scopes);
  const reviewer = await member("Reviewer", "human", "role:core:approver", scopes);
  const sourceOnly = await member("Limited", "human", "role:core:approver", [workspace, source]);
  const query = scopeParams(source);
  const operationUrl = `/api/core/operations?${query}`;
  const transfer = await postOperation(request(operationUrl, agent.key, {
    action: "request", resourceId, amount: 20, reason: "Replicate the backup window",
    destination: { workspaceId: destination.workspaceId, projectId: destination.projectId },
  }));
  assert.equal(transfer.status, 201);
  const { operation } = await transfer.json();
  const briefUrl = `/api/core/operations/brief?${query}&operationId=${operation.id}`;
  const original = await getBrief(request(briefUrl, reviewer.key));
  assert.equal(original.status, 200);
  assert.equal(original.headers.get("Cache-Control"), "private, no-store");
  const snapshot = await original.json() as ResourceDecisionBrief;
  assert.equal(snapshot.mayReview, true);
  assert.deepEqual(snapshot.source, { name: "Operations / Backups", balance: { total: 35, available: 35, reserved: 0 } });
  assert.deepEqual(snapshot.approval, { status: "ready", amount: 20, sourceAfter: { total: 35, available: 15, reserved: 20 } });
  assert.deepEqual(snapshot.destination, { name: "Recovery / Replica", balance: { total: 10, available: 10, reserved: 0 }, active: true });
  assert.deepEqual(snapshot.completion, { kind: "transfer", destinationAfter: { total: 30, available: 30, reserved: 0 } });
  assert.equal(snapshot.workflow, undefined);
  const ledgerHead = runtime.ledger.getLatestEntry()?.hash;
  assert.equal((await getBrief(request(briefUrl))).status, 401);
  assert.equal((await getBrief(request(briefUrl, sourceOnly.key))).status, 404);
  assert.equal((await getBrief(request(`/api/core/operations/brief?${scopeParams(destination)}&operationId=${operation.id}`, reviewer.key))).status, 404);
  const agentResponse = await getBrief(request(briefUrl, agent.key));
  assert.equal(agentResponse.status, 200);
  assert.equal((await agentResponse.json()).mayReview, false);
  assert.equal(runtime.ledger.getLatestEntry()?.hash, ledgerHead);
  const receipt = await getOperation(request(snapshot.evidenceHref, agent.key));
  assert.equal(receipt.status, 200);
  const evidence = await receipt.json();
  assert.equal(evidence.operationId, operation.id);
  assert.ok(verifyResourceReceipt(evidence.receipts[0], runtime.keyPair.publicKey));
  assert.equal((await postOperation(request(operationUrl, agent.key, { action: "approve", operationId: operation.id }))).status, 403);

  const competing = await postOperation(request(operationUrl, agent.key, { action: "request", resourceId, amount: 25, reason: "Repair capacity" }));
  assert.equal(competing.status, 201);
  const competingId = (await competing.json()).operation.id;
  const decide = (action: "approve" | "release" | "fulfill", operationId = operation.id) =>
    postOperation(request(operationUrl, reviewer.key, { action, operationId }));
  assert.equal((await decide("approve", competingId)).status, 200);
  const constrained = await (await getBrief(request(briefUrl, reviewer.key))).json() as ResourceDecisionBrief;
  assert.deepEqual(constrained.approval, { status: "insufficient", shortfall: 10 });
  assert.equal(constrained.completion, undefined);
  assert.equal((await decide("release", competingId)).status, 200);
  hierarchy.updateProject(destination.projectId, { status: "archived" });
  const archived = await (await getBrief(request(briefUrl, reviewer.key))).json() as ResourceDecisionBrief;
  assert.equal(archived.destination?.active, false);
  assert.equal(archived.completion, undefined);
  hierarchy.updateProject(destination.projectId, { status: "active" });
  assert.equal((await decide("approve")).status, 200);
  assert.equal((await getBrief(request(briefUrl, reviewer.key))).status, 409);
  assert.equal((await decide("fulfill")).status, 200);
  assert.equal(hierarchy.getScopedResource(destination, resourceId)?.availableCapacity, 30);

  const run = await runtime.resourceWorkflow.launch(agent.principal, source, { resourceId, amount: 4, reason: "Maintain a restore point" }, randomUUID());
  const linked = resourceWorkflowOperationId(run);
  assert.ok(linked);
  const automation = await (await getBrief(request(`/api/core/operations/brief?${query}&operationId=${linked}`, reviewer.key))).json() as ResourceDecisionBrief;
  assert.equal(automation.workflow?.id, run.workflowId);
  assert.equal(automation.workflow?.awaitingApproval, true);
  assert.deepEqual(automation.completion, { kind: "use", sourceTotalAfter: 11 });
  const linkedRecord = await getWorkflow(request(automation.workflow!.href, agent.key));
  assert.equal(linkedRecord.status, 200);
  assert.equal((await linkedRecord.json()).execution.operationId, linked);
});
