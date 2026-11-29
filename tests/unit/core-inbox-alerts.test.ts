import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { defineCoreRoles, type Principal } from "../../src/lib/core/authority";
import { listCoreInboxAlerts } from "../../src/lib/core/inbox-alerts";
import { generateKeyPair, signPayload } from "../../src/lib/crypto/keys";
import type { HierarchyScope } from "../../src/lib/hierarchy/types";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";

const april = (day: number) => new Date(Date.UTC(2026, 3, day));

test("commitment reminders, missed deadlines, and scoped escalation are replayed without duplicates", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: april(1) });
  const companyId = "deadline-alerts";
  const company = { level: "company", companyId } as const;
  const workspace = { ...company, level: "workspace", workspaceId: "workspace" } as const;
  const project = { ...workspace, level: "project", projectId: "project" } as const;
  const sibling = { ...project, projectId: "sibling" } as const;
  const storageDir = await mkdtemp(join(tmpdir(), "econara-deadlines-"));
  let runtime = new ManagedCompanyRuntime(companyId, { storageDir });
  context.after(async () => {
    try {
      await runtime.close();
    } finally {
      await rm(storageDir, { recursive: true, force: true });
    }
  });

  defineCoreRoles(runtime);
  runtime.hierarchy.createWorkspace({ id: workspace.workspaceId, name: "Operations" });
  for (const scope of [project, sibling]) {
    runtime.hierarchy.createProject({ id: scope.projectId, workspaceId: workspace.workspaceId, name: scope.projectId });
  }
  const addActor = (actorId: string, role: "viewer" | "manager", scope: HierarchyScope = project): Principal => {
    runtime.identity.registerActor({ actorId, name: actorId, category: "human", trustLevel: "supervised", assignedRoles: [] });
    for (const selected of [workspace, scope]) {
      runtime.hierarchy.bindRole({ scope: selected, actorId, roleId: `role:core:${role}`, assignedBy: "operator" });
    }
    return { actorId, name: actorId, companyId, category: "human", roles: [], operator: false };
  };
  const proposer = addActor("proposer", "viewer");
  const counterparty = addActor("counterparty", "viewer");
  const manager = addActor("manager", "manager");
  const viewer = addActor("viewer", "viewer");
  const otherManager = addActor("other-manager", "manager", sibling);
  const proposerKeys = generateKeyPair();
  const contract = runtime.contracts.draftContract({
    parties: [
      { companyId, role: "proposer", actorId: proposer.actorId, publicKeyHex: proposerKeys.publicKey },
      { companyId, role: "counterparty", actorId: counterparty.actorId, publicKeyHex: generateKeyPair().publicKey },
    ],
    commitments: [{ id: "", contractId: "", providerCompanyId: companyId, receiverCompanyId: companyId,
      action: "use", resourceSpecification: "capacity", quantity: { amount: 1, unit: "hours" },
      dueDate: april(3).toISOString(), status: "pending" }],
    slaTerms: [], metadata: { ...project, coreCommitment: true, title: "Inspection window" },
  });
  await runtime.contracts.submitPartySignature(contract.id, "proposer",
    signPayload(runtime.contracts.signaturePayload(contract.id, "proposer"), proposerKeys.privateKey));

  const inbox = (actor: Principal) => listCoreInboxAlerts(runtime, actor, company, true);
  await runtime.inboxDeadlines.synchronize();
  assert.deepEqual(inbox(proposer), []);
  context.mock.timers.setTime(april(2).getTime());
  await runtime.inboxDeadlines.synchronize();
  const [reminder] = inbox(proposer);
  assert.equal(reminder.kind, "commitment_due");
  assert.equal(inbox(counterparty)[0]?.id, reminder.id);
  assert.deepEqual(inbox(manager), []);
  await runtime.resourceOperations.transact(() => runtime.inboxAcknowledgments.acknowledge(proposer.actorId, reminder.id, project));
  assert.equal(inbox(proposer)[0]?.acknowledgedAt, april(2).toISOString());
  assert.equal(inbox(counterparty)[0]?.acknowledgedAt, null);
  await runtime.close();

  context.mock.timers.setTime(april(4).getTime());
  runtime = new ManagedCompanyRuntime(companyId, { storageDir });
  await runtime.rehydrateFromStorage();
  await runtime.inboxDeadlines.start();
  await Promise.all([runtime.inboxDeadlines.synchronize(), runtime.inboxDeadlines.synchronize()]);
  assert.equal(runtime.contracts.getContract(contract.id)?.state, "expired");
  assert.deepEqual(runtime.inboxDeadlines.list().map(({ phase, effectiveAt }) => [phase, effectiveAt]), [
    ["commitment_due", april(2).toISOString()],
    ["commitment_missed", april(3).toISOString()],
    ["commitment_escalated", april(4).toISOString()],
  ]);
  assert.equal(runtime.inboxAcknowledgments.get(proposer.actorId, reminder.id), april(2).toISOString());
  assert.equal(inbox(proposer)[0]?.kind, "commitment_escalated");
  assert.equal(inbox(manager)[0]?.kind, "commitment_escalated");
  assert.deepEqual(inbox(viewer), []);
  assert.deepEqual(inbox(otherManager), []);
  assert.deepEqual(listCoreInboxAlerts(runtime, manager, workspace, false), []);
  assert.equal(listCoreInboxAlerts(runtime, manager, project, false)[0]?.kind, "commitment_escalated");
});

test("workflow failure alerts advance to recovery only for the initiator and scoped managers", async (context) => {
  const companyId = "workflow-alerts";
  const runtime = new ManagedCompanyRuntime(companyId);
  context.after(() => runtime.close());
  defineCoreRoles(runtime);
  const scope = { companyId, level: "company" } as const;
  const actor = (actorId: string, role: "manager" | "requester" | "viewer"): Principal => {
    runtime.identity.registerActor({ actorId, name: actorId, category: "human", trustLevel: "supervised", assignedRoles: [`role:core:${role}`] });
    return { companyId, actorId, name: actorId, category: "human", roles: [], operator: false };
  };
  const launcher = actor("workflow-launcher", "requester");
  const manager = actor("workflow-manager", "manager");
  const viewer = actor("workflow-viewer", "viewer");
  let available = false;
  runtime.workflows.registerWorkflow({
    name: "Read production capacity", version: "1", description: "Reads production capacity",
    failureStrategy: "hold_for_manual_intervention",
    tasks: [{
      name: "Read capacity", dependencies: [],
      execute: async () => {
        if (!available) throw new Error("Capacity could not be read");
        return 4;
      },
      reconcile: async () => ({ status: "retry" }),
    }],
  });
  const run = await runtime.workflows.executeWorkflow("Read production capacity", null, {
    launch: { scope, key: "inbox-workflow-run", actor: { id: launcher.actorId, name: launcher.name } },
  });
  const inbox = (recipient: Principal) => listCoreInboxAlerts(runtime, recipient, scope, true);
  assert.equal(inbox(launcher)[0]?.kind, "workflow_failed");
  assert.equal(inbox(manager)[0]?.kind, "workflow_failed");
  assert.deepEqual(inbox(viewer), []);
  available = true;
  await runtime.workflows.resumeWorkflow(run.workflowId, manager.actorId);
  assert.deepEqual(inbox(launcher).map(({ kind }) => kind), ["workflow_recovered"]);
  assert.deepEqual(inbox(manager).map(({ kind }) => kind), ["workflow_recovered"]);
});
