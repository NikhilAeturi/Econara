import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CryptographicLedger } from "../../src/lib/crypto/ledger";
import { generateKeyPair } from "../../src/lib/crypto/keys";
import { payloadRedactionType, redactionMarker, restrictedAuditRecordType } from "../../src/lib/crypto/ledger-redactions";
import { verifyResourceReceipt } from "../../src/lib/core/resource-operations";
import type { Principal } from "../../src/lib/core/authority";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import type { HierarchyScope } from "../../src/lib/hierarchy/types";

test("retention atomically erases ancillary details and preserves signed operational evidence across backup restore", async (context) => {
  const companyId = "company-retention";
  const directory = await mkdtemp(join(tmpdir(), "econara-retention-"));
  const live = join(directory, "live");
  const olderBackup = join(directory, "backup-before");
  const currentBackup = join(directory, "backup-after");
  const scope: HierarchyScope = { level: "company", companyId };
  const actor: Principal = { actorId: "requester", companyId, name: "Requester", category: "human", roles: [], operator: false };
  const active = new Set<ManagedCompanyRuntime>();
  const open = (storageDir: string) => {
    const runtime = new ManagedCompanyRuntime(companyId, { storageDir });
    active.add(runtime);
    return runtime;
  };
  const close = async (runtime: ManagedCompanyRuntime) => {
    await runtime.close();
    active.delete(runtime);
  };
  context.after(async () => {
    await Promise.all(Array.from(active, (runtime) => runtime.close()));
    await rm(directory, { recursive: true, force: true });
  });

  let runtime = open(live);
  const privateText = "manual-retention-data-4aa27217";
  const expiredText = "expiry-retention-data-054da150";
  const recordId = randomUUID();
  for (const record of await Promise.all([
    runtime.retention.create(scope, "administrator", "case_context", privateText, 30, recordId),
    runtime.retention.create(scope, "administrator", "case_context", privateText, 30, recordId),
  ])) assert.equal(record.recordId, recordId);
  assert.equal(runtime.retention.list(scope, false, 1).total, 1);
  assert.equal(await runtime.retention.reveal(scope, recordId, "administrator"), privateText);
  assert.ok(runtime.ledger.getEntries().some(({ type }) => type === "CORE_RESTRICTED_AUDIT_RECORD_ACCESSED"));
  assert.doesNotMatch(JSON.stringify(await runtime.compliance.queryAuditTrail({ companyId })), new RegExp(privateText));
  const original = runtime.ledger.getEntries().find(({ type }) => type === restrictedAuditRecordType)!;
  const expired = await runtime.ledger.appendDurable(restrictedAuditRecordType, {
    scope, recordId: randomUUID(), actorId: "administrator", classification: "RESTRICTED_PII",
    category: "contact_information", expiresAt: "2000-01-01T00:00:00.000Z", details: expiredText,
  });

  runtime.registerResource({
    id: "capacity", name: "Capacity", type: "capacity", totalCapacity: 10, availableCapacity: 10, unit: "units",
  });
  const operation = await runtime.resourceOperations.transact(() => runtime.resourceOperations.request({
    actor, scope, resourceId: "capacity", amount: 2, reason: "Equipment inspection", idempotencyKey: "resource-retention",
  }));
  const receipt = runtime.resourceOperations.receipts(operation.id)[0];
  const publicKey = runtime.keyPair.publicKey;
  await close(runtime);
  await cp(live, olderBackup, { recursive: true });
  const oldWal = await readFile(join(olderBackup, "ledger.wal"));
  assert.ok(oldWal.includes(privateText));
  assert.ok(oldWal.includes(expiredText));

  runtime = open(live);
  await runtime.rehydrateFromStorage();
  assert.equal(runtime.ledger.getEntry(expired.sequence)?.payload.details, redactionMarker);
  assert.equal(runtime.ledger.getEntry(expired.sequence)?.hash, expired.hash);
  assert.equal(runtime.retention.list(scope, false, 1).records[0].reason, "expiry");

  let firstErasureComplete = false;
  const privateStart = runtime.retention.erase(scope, recordId, "administrator").then(() => { firstErasureComplete = true; });
  const concurrent = runtime.ledger.appendDurable("AUDIT_REDACTION_WRITE_PROBE", { ledgerContinued: true });
  const duplicateErase = runtime.retention.erase(scope, recordId, "administrator").then(() => {
    assert.ok(firstErasureComplete, "a duplicate erase must wait for the replacement to become durable");
  });
  const [, appended] = await Promise.all([privateStart, concurrent, duplicateErase]);
  assert.equal(runtime.ledger.getEntry(appended.sequence)?.hash, appended.hash);
  await assert.rejects(runtime.retention.reveal(scope, recordId, "administrator"), { status: 410 });
  const after = runtime.ledger.getEntry(original.sequence)!;
  assert.equal(after.hash, original.hash);
  assert.equal(after.payloadHash, original.payloadHash);
  assert.equal(after.payload.details, redactionMarker);
  assert.equal(after.payload.privateNonce, redactionMarker);
  assert.equal(runtime.ledger.getEntries().filter(({ type }) => type === payloadRedactionType).length, 2);

  assert.equal(await runtime.ledger.redactPayloads([receipt.entry.sequence], {
    companyId, scope, actorId: "administrator", reason: "manual",
  }, runtime.keyPair), undefined);
  assert.ok(runtime.ledger.verifyIntegrity().isValid);
  await runtime.ledger.getStorage()!.writeSnapshot!(runtime.worldModel.createSnapshot());
  await close(runtime);
  await cp(live, currentBackup, { recursive: true });
  const newWal = await readFile(join(currentBackup, "ledger.wal"));
  assert.ok(!newWal.includes(privateText) && !newWal.includes(expiredText));
  assert.ok(!newWal.includes(original.payload.privateNonce as string));
  const snapshot = await readFile(join(currentBackup, "snapshot.latest.json"));
  assert.ok(!snapshot.includes(privateText) && !snapshot.includes(expiredText));

  const restored = open(currentBackup);
  await restored.rehydrateFromStorage();
  assert.equal(restored.keyPair.publicKey, publicKey);
  assert.equal(restored.ledger.getEntry(original.sequence)?.payload.details, redactionMarker);
  assert.equal(restored.ledger.getEntry(appended.sequence)?.hash, appended.hash);
  assert.deepEqual(restored.resourceOperations.receipts(operation.id)[0], receipt);
  assert.ok(verifyResourceReceipt(receipt, publicKey));
  assert.ok(restored.ledger.verifyIntegrity().isValid);
  const blocks = [...restored.ledger.getEntries()];
  assert.equal(CryptographicLedger.verifyIntegrity(blocks, () => generateKeyPair().publicKey).isValid, false);
  blocks[original.sequence].payload.category = "contact_information";
  assert.equal(CryptographicLedger.verifyIntegrity(blocks, () => publicKey).isValid, false);

  const olderRestore = open(olderBackup);
  await olderRestore.rehydrateFromStorage();
  assert.equal(olderRestore.ledger.getEntry(expired.sequence)?.payload.details, redactionMarker);
  assert.equal(olderRestore.ledger.getEntry(original.sequence)?.payload.details, privateText);
  // Reapply a manual erasure when recovering from a copy taken before the erase.
  await olderRestore.retention.erase(scope, recordId, "administrator");
  assert.equal(olderRestore.ledger.getEntry(original.sequence)?.payload.details, redactionMarker);
  assert.ok(!(await readFile(join(olderBackup, "ledger.wal"))).includes(privateText));
  assert.ok(olderRestore.ledger.verifyIntegrity().isValid);
});
