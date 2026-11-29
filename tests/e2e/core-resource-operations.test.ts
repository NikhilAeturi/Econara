import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { parseActorAccessKey } from "../../src/lib/api/actor-session";
import { verifyResourceReceipt } from "../../src/lib/core/resource-operations";
import type { Principal } from "../../src/lib/core/authority";

test("scoped reservations and signed decisions conserve resources through transfers, retries and recovery", async (t) => {
  const storageDir = await mkdtemp(join(tmpdir(), "econara-core-"));
  const companyId = "core-company";
  const root = { level: "company", companyId } as const;
  const workspace = { level: "workspace", companyId, workspaceId: "operations" } as const;
  const source = { level: "project", companyId, workspaceId: workspace.workspaceId, projectId: "source" } as const;
  const recipient = { level: "workspace", companyId, workspaceId: "planning" } as const;
  const target = { level: "project", companyId, workspaceId: recipient.workspaceId, projectId: "target" } as const;
  const agent: Principal = { actorId: "actor-agent", companyId, name: "Planner", roles: [], category: "agent", operator: false };
  const reviewer: Principal = { ...agent, actorId: "actor-reviewer", name: "Reviewer", category: "human" };
  const resourceId = "shift-hours";
  const runs: ManagedCompanyRuntime[] = [];
  t.after(async () => {
    await Promise.all(runs.map((runtime) => runtime.close()));
    await rm(storageDir, { recursive: true, force: true });
  });
  const runtime = new ManagedCompanyRuntime(companyId, { storageDir });
  runs.push(runtime);
  runtime.registerDynamicResource({ id: resourceId, name: "Shift hours", type: "custom", unit: "hours", totalCapacity: 100 });
  runtime.hierarchy.createWorkspace({ id: workspace.workspaceId, name: "Operations" });
  runtime.hierarchy.createWorkspace({ id: recipient.workspaceId, name: "Planning" });
  runtime.hierarchy.createProject({ id: source.projectId, workspaceId: source.workspaceId, name: "Source" });
  runtime.hierarchy.createProject({ id: target.projectId, workspaceId: target.workspaceId, name: "Target" });
  runtime.hierarchy.allocateQuota({ parentScope: root, targetScope: workspace, resourceId, amount: 50 });
  runtime.hierarchy.allocateQuota({ parentScope: workspace, targetScope: source, resourceId, amount: 30 });

  const engine = runtime.resourceOperations;
  const request = { actor: agent, scope: source, destination: target, resourceId, amount: 20, reason: "Rebalance shift capacity", idempotencyKey: "request-1" };
  const transfer = await engine.transact(() => engine.request(request));
  assert.equal((await engine.transact(() => engine.request(request))).id, transfer.id);
  await assert.rejects(engine.transact(() => engine.request({ ...request, amount: 21 })), /already used/);
  const competing = await engine.transact(() => engine.request({ ...request, idempotencyKey: "request-2" }));
  await assert.rejects(engine.transact(() => engine.decide({
    actor: { ...agent, category: "human" }, transition: "approve", operationId: transfer.id, idempotencyKey: "self-approve",
  })), /separate human/);
  const approvals = await Promise.allSettled([transfer, competing].map((operation) => engine.transact(() => engine.decide({
    actor: reviewer, transition: "approve", operationId: operation.id, idempotencyKey: "approve-" + operation.id,
  }))));
  assert.deepEqual(approvals.map(({ status }) => status), ["fulfilled", "rejected"]);
  const itemId = `approval_requested:${competing.id}`;
  const acknowledge = () => engine.transact(() => runtime.inboxAcknowledgments.acknowledge(reviewer.actorId, itemId, source));
  const [acknowledgedAt, retriedAcknowledgment] = await Promise.all([acknowledge(), acknowledge()]);
  assert.equal(retriedAcknowledgment, acknowledgedAt);
  assert.equal(runtime.inboxAcknowledgments.get(agent.actorId, itemId), null);
  assert.equal(runtime.ledger.getEntries().filter(({ type }) => type === "CORE_INBOX_ACKNOWLEDGED").length, 1);
  assert.equal(runtime.hierarchy.getScopedResource(source, resourceId)?.availableCapacity, 10);
  await engine.transact(() => engine.decide({
    actor: agent, transition: "fulfill", operationId: transfer.id, idempotencyKey: "fulfill-transfer",
  }));
  const used = await engine.transact(() => engine.request({
    ...request, scope: root, destination: undefined, amount: 10, idempotencyKey: "company-use",
  }));
  await engine.transact(() => engine.decide({ actor: reviewer, transition: "approve", operationId: used.id, idempotencyKey: "approve-use" }));
  assert.equal(runtime.getResource(resourceId)?.availableCapacity, 40);
  await engine.transact(() => engine.decide({ actor: agent, transition: "fulfill", operationId: used.id, idempotencyKey: "fulfill-use" }));

  const firstKey = await runtime.actorCredentials.issue(agent.actorId, "Integration", reviewer.actorId);
  const revokedKey = await runtime.actorCredentials.issue(reviewer.actorId, "Old access", reviewer.actorId);
  await runtime.actorCredentials.revoke(revokedKey.credential.id, reviewer.actorId);
  const signer = runtime.keyPair.publicKey;
  for (const receipt of engine.receipts(transfer.id)) assert.ok(verifyResourceReceipt(receipt, signer));
  const modified = structuredClone(engine.receipts(transfer.id)[0]);
  modified.entry.timestamp = new Date(0).toISOString();
  assert.equal(verifyResourceReceipt(modified, signer), false);
  await runtime.close();

  const restored = new ManagedCompanyRuntime(companyId, { storageDir });
  runs.push(restored);
  await restored.rehydrateFromStorage();
  assert.equal(restored.keyPair.publicKey, signer);
  assert.deepEqual(restored.resourceOperations.get(transfer.id), engine.get(transfer.id));
  assert.equal(restored.resourceOperations.receipts(transfer.id).length, 3);
  assert.equal(restored.resourceOperations.get(competing.id)?.status, "requested");
  assert.equal(restored.inboxAcknowledgments.get(reviewer.actorId, itemId), acknowledgedAt);
  assert.equal(restored.inboxAcknowledgments.get(agent.actorId, itemId), null);
  assert.equal(restored.hierarchy.getScopedResource(source, resourceId)?.availableCapacity, 10);
  assert.equal(restored.hierarchy.getScopedResource(target, resourceId)?.availableCapacity, 20);
  assert.equal(restored.hierarchy.getScopedResource(recipient, resourceId)?.allocatedToChildren, 20);
  assert.equal(restored.getResource(resourceId)?.totalCapacity, 90);
  assert.equal(restored.getResource(resourceId)?.availableCapacity, 40);
  const access = parseActorAccessKey(firstKey.key)!;
  assert.equal(restored.actorCredentials.authenticate(access.credentialId, access.secret)?.actorId, agent.actorId);
  assert.equal(restored.actorCredentials.active(revokedKey.credential.id), undefined);
  assert.ok(restored.hierarchy.quotaEngine.verifyHierarchyConservation());
  assert.ok(restored.ledger.verifyIntegrity().isValid);
});
