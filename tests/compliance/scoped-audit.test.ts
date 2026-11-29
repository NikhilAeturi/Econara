import assert from "node:assert/strict";
import { test } from "node:test";
import { CryptographicLedger } from "../../src/lib/crypto/ledger";
import { generateKeyPair, signPayload } from "../../src/lib/crypto/keys";
import { omitRestrictedAuditDetails } from "../../src/lib/crypto/ledger-redactions";
import { matchesAudit, projectAuditRecords, verifyScopedAuditEvidence } from "../../src/lib/core/scoped-audit";
import type { ScopedAuditEvidence } from "../../src/lib/core/audit-types";

test("audit projections carry actor and trace metadata without copying private payloads", () => {
  const companyId = "company-audit";
  const scope = { level: "project", companyId, workspaceId: "ws-audit", projectId: "proj-audit" } as const;
  const destination = { level: "workspace", companyId, workspaceId: "ws-separate" } as const;
  const ledger = new CryptographicLedger();
  ledger.append("ACTOR_INVITATION_ISSUED", {
    invite: { id: "invite-1", actorId: "actor-reviewer", digest: "invite-secret" }, issuedBy: "actor-admin",
  });
  ledger.append("CORE_RESTRICTED_AUDIT_RECORD", {
    scope, actorId: "actor-admin", recordId: "restricted-1", details: { email: "private@example.test" },
  });
  ledger.append("WORKFLOW_CHECKPOINT", {
    workflowId: "wf-review", state: "paused", record: { scope, launchedBy: { id: "actor-agent" }, initialInput: "private reason" },
  });
  ledger.append("WORKFLOW_DLQ_RETRIED", { workflowId: "wf-review", actorId: "actor-admin", dlqId: "dlq-review" });
  ledger.append("CORE_RESOURCE_OPERATION", { event: {
    actor: { id: "actor-reviewer" }, transition: "approve",
    operation: { id: "resource-request", workflowId: "wf-review", scope, destination, note: "private note" },
  } });
  const head = ledger.getLatestEntry();
  const personalCheckpoint = ledger.append("CORE_SCOPE_CATCHUP_CURSOR", {
    ...scope, actorId: "private-checkpoint-actor", throughSequence: head.sequence, throughHash: head.hash,
  });

  const candidates = projectAuditRecords(ledger.getEntries(), companyId);
  const records = candidates.map(({ record }) => record);
  assert.ok(records.some((record) => record.subjectActorId === "actor-reviewer" && record.actorId === "actor-admin"));
  const selected = records.filter((record) => matchesAudit(record, scope, false, { traceId: "wf-review", actorId: "actor-admin" }));
  assert.deepEqual(selected.map(({ type }) => type), ["WORKFLOW_DLQ_RETRIED"]);
  assert.deepEqual(candidates.at(-1)?.destination, { ...destination, projectId: undefined });
  assert.deepEqual(omitRestrictedAuditDetails(personalCheckpoint).payload, {});
  assert.doesNotMatch(JSON.stringify(records), /invite-secret|private@example\.test|private reason|private note|ws-separate|CORE_SCOPE_CATCHUP_CURSOR/);
});

test("a scoped export verifies against a trusted key and preserves filtered ledger links", () => {
  const companyId = "company-audit";
  const scope = { level: "workspace", companyId, workspaceId: "ws-audit" } as const;
  const ledger = new CryptographicLedger();
  ledger.append("workspace_created", { ...scope, actorId: "actor-admin" });
  ledger.append("ROLE_DEFINED", { roleId: "role-company" });
  ledger.append("workspace_updated", { ...scope, actorId: "actor-admin" });
  const { sequence, hash } = ledger.getLatestEntry();
  const filters = { actorId: "actor-admin" };
  const entries = projectAuditRecords(ledger.getEntries(), companyId).map(({ record }) => record)
    .filter((record) => matchesAudit(record, scope, false, filters));
  const key = generateKeyPair();
  const report: Omit<ScopedAuditEvidence, "signature"> = {
    version: 1, kind: "scoped-audit", companyId, scope, rollup: false, filters, offset: 0, limit: 50, order: "asc",
    totalMatches: 2, entries, ledgerHead: { sequence, hash }, generatedAt: new Date().toISOString(),
    generatedBy: "actor-admin", signerPublicKey: key.publicKey,
  };
  const signed = { ...report, signature: signPayload(report, key.privateKey) };
  assert.deepEqual(entries.map((entry) => entry.sequence), [1, 3]);
  assert.equal(verifyScopedAuditEvidence(JSON.parse(JSON.stringify(signed)), key.publicKey), true);
  assert.equal(verifyScopedAuditEvidence({ ...signed, totalMatches: 9 }, key.publicKey), false);
  assert.equal(verifyScopedAuditEvidence(signed, generateKeyPair().publicKey), false);
  const wrongLink = { ...report, entries: [{ ...entries[0], previousHash: "f".repeat(64) }, entries[1]] };
  assert.equal(verifyScopedAuditEvidence({ ...wrongLink, signature: signPayload(wrongLink, key.privateKey) }, key.publicKey), false);
  const wrongScope = { ...report, scope: { ...scope, workspaceId: "ws-other" } };
  assert.equal(verifyScopedAuditEvidence({ ...wrongScope, signature: signPayload(wrongScope, key.privateKey) }, key.publicKey), false);
});
