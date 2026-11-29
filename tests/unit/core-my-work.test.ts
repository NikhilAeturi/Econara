import assert from "node:assert/strict";
import { test } from "node:test";
import { defineCoreRoles, type Principal } from "../../src/lib/core/authority";
import { listMyWork } from "../../src/lib/core/my-work";
import { generateKeyPair } from "../../src/lib/crypto/keys";
import type { HierarchyScope } from "../../src/lib/hierarchy/types";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";

test("My work ranks live actions for the authenticated actor and follows changes to their scope and work", async (context) => {
  const companyId = "personal-queue";
  const runtime = new ManagedCompanyRuntime(companyId);
  context.after(() => runtime.close());
  defineCoreRoles(runtime);
  const company = { companyId, level: "company" } as const;
  const workspace = { ...company, level: "workspace", workspaceId: "machine-shop" } as const;
  const project = { ...workspace, level: "project", projectId: "equipment-checks" } as const;
  const sibling = { ...project, projectId: "finance-operations" } as const;
  const resourceId = "inspection-capacity";
  runtime.hierarchy.createWorkspace({ id: workspace.workspaceId, name: "Machine shop" });
  runtime.registerDynamicResource({ id: resourceId, name: "Inspection capacity", type: "custom", unit: "units", totalCapacity: 100 });
  runtime.hierarchy.allocateQuota({ parentScope: company, targetScope: workspace, resourceId, amount: 75 });
  for (const selected of [project, sibling]) {
    runtime.hierarchy.createProject({ id: selected.projectId, workspaceId: workspace.workspaceId, name: selected.projectId });
    runtime.hierarchy.allocateQuota({ parentScope: workspace, targetScope: selected, resourceId, amount: 20 });
  }
  function actor(actorId: string, role: string, scope: HierarchyScope = project): Principal {
    runtime.identity.registerActor({ actorId, name: actorId, category: "human", trustLevel: "supervised", assignedRoles: [] });
    for (const selected of [workspace, scope]) runtime.hierarchy.bindRole({
      actorId, scope: selected, roleId: `role:core:${role}`, assignedBy: "operator",
    });
    return { actorId, name: actorId, companyId, category: "human", operator: false, roles: [] };
  }
  const requester = actor("Requester", "requester");
  const reviewer = actor("Reviewer", "manager");
  const approver = actor("Second reviewer", "approver");
  const outsider = actor("Sibling reviewer", "manager", sibling);
  const viewer = actor("Viewer", "viewer");

  const engine = runtime.resourceOperations;
  const request = await engine.transact(() => engine.request({
    actor: requester, scope: project, resourceId, amount: 6,
    reason: "Check inspection fixtures", idempotencyKey: "request:inspection",
  }));
  const handoff = await engine.transact(() => runtime.teamHandoffs.mutate(requester, project, {
    action: "create", recipientId: reviewer.actorId, nextStep: "Check the archived inspection instructions",
  }, "handoff:inspection"));
  const proposerKey = generateKeyPair();
  const signerKey = generateKeyPair();
  for (const [subject, key] of [[requester, proposerKey], [reviewer, signerKey]] as const) {
    runtime.identity.bindKey(subject.actorId, {
      keyId: `commitment-${key.publicKey}`, publicKeyHex: key.publicKey, purpose: "signing", validFrom: new Date().toISOString(),
    });
  }
  const contract = runtime.contracts.draftContract({
    parties: [
      { companyId, role: "proposer", actorId: requester.actorId, publicKeyHex: proposerKey.publicKey },
      { companyId, role: "counterparty", actorId: reviewer.actorId, publicKeyHex: signerKey.publicKey },
    ],
    commitments: [{
      id: "", contractId: "", providerCompanyId: companyId, receiverCompanyId: companyId,
      action: "use", resourceSpecification: resourceId, quantity: { amount: 6, unit: "units" },
      dueDate: new Date(Date.now() + 60 * 60_000).toISOString(), status: "pending",
    }],
    slaTerms: [], metadata: { ...project, coreCommitment: true, title: "Inspection capacity confirmation" },
  });
  await runtime.contracts.signAndPropose(contract.id, proposerKey.privateKey);

  let serviceAvailable = false;
  runtime.workflows.registerWorkflow({
    name: "Inspect fixtures", version: "1", description: "Check fixtures",
    failureStrategy: "hold_for_manual_intervention",
    tasks: [{
      name: "check", dependencies: [],
      execute: async () => {
        if (!serviceAvailable) throw new Error("Fixture records unavailable");
        return { inspected: true };
      },
      reconcile: async () => ({ status: "retry" }),
    }],
  });
  const workflow = await runtime.workflows.executeWorkflow("Inspect fixtures", null, {
    launch: { scope: project, actor: { id: requester.actorId, name: requester.name }, key: "inspect-fixtures" },
  });

  const queue = (who: Principal, scope: HierarchyScope = company, rollup = true) => listMyWork(runtime, who, scope, rollup);
  const head = runtime.ledger.length;
  const review = queue(reviewer);
  assert.deepEqual(review.map(({ kind }) => kind), ["commitment", "approval", "recovery", "handoff"]);
  assert.deepEqual(queue(reviewer, workspace).map(({ id }) => id), review.map(({ id }) => id));
  assert.deepEqual(queue(reviewer, workspace, false), []);
  assert.deepEqual(queue(requester).map(({ kind }) => kind), ["recovery"]);
  assert.deepEqual(queue(approver).map(({ kind }) => kind), ["approval"]);
  assert.deepEqual(queue(viewer), []);
  assert.deepEqual(queue(outsider), []);
  assert.deepEqual(queue({ ...reviewer, companyId: "other-company" }), []);
  assert.equal(runtime.ledger.length, head, "reading the queue must not mutate work");

  const params = (href: string) => new URL(href, "https://test.invalid").searchParams;
  assert.equal(params(review[0].href).get("commitmentId"), contract.id);
  assert.equal(params(review[1].href).get("operationId"), request.id);
  assert.equal(params(review[2].href).get("workflowId"), workflow.workflowId);
  assert.equal(params(review[3].href).get("handoffId"), handoff.id);
  assert.ok(review.every(({ href }) => params(href).get("companyId") === companyId));

  await engine.transact(() => engine.decide({
    actor: reviewer, operationId: request.id, transition: "approve", idempotencyKey: "approve:inspection",
  }));
  await engine.transact(() => runtime.teamHandoffs.mutate(reviewer, project, { action: "complete", id: handoff.id }, "close:inspection"));
  await runtime.contracts.countersign(contract.id, signerKey.privateKey);
  serviceAvailable = true;
  await runtime.workflows.resumeWorkflow(workflow.workflowId, reviewer.actorId);
  assert.deepEqual(queue(reviewer).map(({ action }) => action), ["Activate commitment"]);
  assert.deepEqual(queue(requester).map(({ action }) => action), ["Activate commitment", "Record capacity use"]);
  assert.deepEqual(queue(approver), []);

  for (const role of runtime.hierarchy.listRoleBindings(reviewer.actorId, project)) runtime.hierarchy.revokeRole(role.bindingId);
  assert.deepEqual(queue(reviewer), []);
});
