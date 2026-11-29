import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { createOperatorSession, verifyOperatorKey, verifyOperatorSession } from "../../src/lib/api/operator-session";

test("operator sessions require a matching key and reject altered tokens", async () => {
  const key = "e".repeat(43);
  assert.equal(await verifyOperatorKey(key, key), true);
  assert.equal(await verifyOperatorKey("f".repeat(43), key), false);
  const session = await createOperatorSession(key);
  assert.equal(await verifyOperatorSession(session, key), true);
  assert.equal(await verifyOperatorSession(session, "f".repeat(43)), false);
  assert.equal(await verifyOperatorSession("0." + session.split(".")[1], key), false);
});

test("company balances, scoped quotas and project channels replay from the same ledger", async () => {
  const storageDir = await mkdtemp(join(tmpdir(), "econara-part-a-"));
  const companyId = "persistence-company";
  const companyScope = { level: "company", companyId } as const;
  const workspaceScope = { level: "workspace", companyId, workspaceId: "ws-operations" } as const;
  const projectScope = { level: "project", companyId, workspaceId: "ws-operations", projectId: "proj-fulfillment" } as const;
  const first = new ManagedCompanyRuntime(companyId, { storageDir });
  let restored: ManagedCompanyRuntime | undefined;
  try {
    first.registerResource({ id: "resource-units", name: "Capacity", type: "custom", unit: "units", totalCapacity: 100, availableCapacity: 100 });
    const workspace = first.hierarchy.createWorkspace({ id: workspaceScope.workspaceId, name: "Operations" });
    const project = first.hierarchy.createProject({ id: projectScope.projectId, workspaceId: workspace.id, name: "Fulfillment" });
    first.hierarchy.toggleChannel(project.id, "files", false);

    first.hierarchy.allocateQuota({ parentScope: companyScope, targetScope: workspaceScope, resourceId: "resource-units", amount: 60 });
    first.hierarchy.allocateQuota({ parentScope: workspaceScope, targetScope: projectScope, resourceId: "resource-units", amount: 20 });
    first.hierarchy.reclaimQuota({ parentScope: workspaceScope, targetScope: projectScope, resourceId: "resource-units", amount: 5 });
    assert.equal(first.getResource("resource-units")?.availableCapacity, 40);

    first.financial.registerAccount({ id: "cash", name: "Cash", code: "1000", type: "asset", currency: "USD", status: "active", normalBalance: "debit", isReconciled: false });
    first.financial.registerAccount({ id: "capital", name: "Capital", code: "3000", type: "equity", currency: "USD", status: "active", normalBalance: "credit", isReconciled: false });
    const posting = {
      description: "Capital contribution", postedByActorId: "operator", idempotencyKey: "capital-initial",
      lines: [
        { accountId: "cash", direction: "debit" as const, currency: "USD", amount: 100 },
        { accountId: "capital", direction: "credit" as const, currency: "USD", amount: 100 },
      ],
    };
    const [entry, duplicate] = await Promise.all([
      first.financial.postJournalEntry(posting),
      first.financial.postJournalEntry(posting),
    ]);
    assert.equal(duplicate.id, entry.id);
    await first.close();

    restored = new ManagedCompanyRuntime(companyId, { storageDir });
    await restored.rehydrateFromStorage();
    assert.equal(restored.hierarchy.getWorkspace(workspace.id)?.name, "Operations");
    assert.equal(restored.hierarchy.getProject(project.id)?.channels.find((channel) => channel.slug === "files")?.enabled, false);
    assert.equal(restored.getResource("resource-units")?.availableCapacity, 40);
    assert.equal(restored.hierarchy.listScopedResources(projectScope)[0].availableCapacity, 15);
    assert.equal(restored.financial.generateTrialBalance().totalDebits, 100);
    assert.equal(restored.financial.generateTrialBalance().isBalanced, true);
    assert.equal(restored.financial.listJournalEntries().length, 1);
    assert.equal(restored.ledger.verifyIntegrity().isValid, true);
  } finally {
    await first.close();
    await restored?.close();
    await rm(storageDir, { recursive: true, force: true });
  }
});
