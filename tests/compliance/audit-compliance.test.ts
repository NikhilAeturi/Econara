import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { AuditComplianceSubstrate } from "../../src/lib/compliance/compliance-engine";
import {
  AuditQueryFilter,
  ComplianceReportRequest,
  CompliancePolicyRule,
} from "../../src/lib/compliance/types";
import { generateKeyPair } from "../../src/lib/crypto/keys";
import { hashCanonical } from "../../src/lib/crypto/hasher";
import { runtimeService } from "../../src/lib/runtime-service";

describe("Step 12: Audit & Compliance Substrate", () => {
  const companyId = "company-test-compliance";

  it("1. queries historical ledger audit trail with multi-index filtering and verifies chain integrity", async () => {
    const runtime = new ManagedCompanyRuntime(companyId);
    const compliance = runtime.compliance;

    // Append sample records
    runtime.ledger.append("FINANCIAL_DISBURSEMENT", {
      actorId: "actor-alice",
      actionName: "disburse_funds",
      amount: 50000,
    });
    runtime.ledger.append("FINANCIAL_DISBURSEMENT", {
      actorId: "actor-bob",
      actionName: "disburse_funds",
      amount: 75000,
    });
    runtime.ledger.append("RESOURCE_ALLOCATION", {
      actorId: "actor-alice",
      actionName: "allocate_vessel",
      vesselId: "IMO-9811000",
    });

    const result = await compliance.queryAuditTrail({
      actorId: "actor-alice",
    });

    assert.equal(result.totalMatches, 2);
    assert.equal(result.entries.length, 2);
    assert.equal(result.isChainValid, true);
    assert.equal(result.corruptedIndex, undefined);
  });

  it("2. detects ledger hash chain tampering during audit queries", async () => {
    const runtime = new ManagedCompanyRuntime("company-tamper-test");
    const compliance = runtime.compliance;

    runtime.ledger.append("RECORD_A", { val: 1 });
    runtime.ledger.append("RECORD_B", { val: 2 });
    runtime.ledger.append("RECORD_C", { val: 3 });

    // Tamper with ledger entry 1 payload directly
    (runtime.ledger as any).entries[1].payload.val = 999;

    const result = await compliance.queryAuditTrail({});
    assert.equal(result.isChainValid, false);
    assert.equal(result.corruptedIndex, 1);
  });

  it("3. continuously evaluates built-in SOX-404 and SOC2-CC6.1 compliance policies", async () => {
    const runtime = new ManagedCompanyRuntime("company-policy-test");
    const compliance = runtime.compliance;

    const validOp = {
      id: "op-101",
      actionName: "approve_transfer",
      companyId: "company-policy-test",
      actor: {
        id: "actor-treasurer",
        type: "agent" as const,
        name: "Autonomous Treasurer",
        companyId: "company-policy-test",
        roles: ["role:finance:treasurer"],
      },
      approver: {
        id: "actor-cfo",
        type: "human" as const,
        name: "Chief Financial Officer",
        companyId: "company-policy-test",
        roles: ["role:executive:cfo"],
      },
      parameters: { amount: 100000 },
      state: "authorized" as const,
      evidence: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const results = await compliance.evaluateCompliance(validOp as any);
    assert.equal(results.length, 2);
    assert.ok(results.every((r) => r.passed), "Both SOX and SOC2 rules should pass");
  });

  it("4. blocks Separation of Duties (SoD) violations when requester and approver are identical", async () => {
    const runtime = new ManagedCompanyRuntime("company-sod-test");
    const compliance = runtime.compliance;

    const selfApprovingOp = {
      id: "op-102",
      actionName: "disburse_funds",
      companyId: "company-sod-test",
      actor: {
        id: "actor-rogue",
        type: "agent" as const,
        name: "Rogue Agent",
        companyId: "company-sod-test",
        roles: ["role:finance:treasurer"],
      },
      approver: {
        id: "actor-rogue", // Violating SoD!
        type: "agent" as const,
        name: "Rogue Agent",
        companyId: "company-sod-test",
        roles: ["role:executive:cfo"],
      },
      parameters: { amount: 1000000 },
      state: "proposed" as const,
      evidence: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const sodResult = compliance.verifySeparationOfDuties(selfApprovingOp as any);
    assert.equal(sodResult.passed, false);
    assert.equal(sodResult.severity, "blocking");
    assert.match(sodResult.violatedConstraints[0], /requester 'actor-rogue' and approver 'actor-rogue' are identical/);
  });

  it("5. generates cryptographic Merkle compliance reports and verifies them offline without database access", async () => {
    const runtime = new ManagedCompanyRuntime("company-merkle-report");
    const compliance = runtime.compliance;
    const auditorKeys = generateKeyPair();

    // Register a test capability and execute an action to produce real operations
    runtime.capabilities.registerCapability({
      name: "test_disburse",
      version: "1.0.0",
      description: "Disburse test funds",
      trustLevel: "low",
      schema: { safeParse: (data: any) => ({ success: true, data }) } as any,
      policy: { requiresHumanApproval: () => false },
      execute: async () => ({ success: true }),
    });

    await runtime.executeOperation(
      "test_disburse",
      {
        id: "actor-alice",
        type: "agent",
        name: "Alice",
        companyId: "company-merkle-report",
        roles: ["role:operator"],
      },
      {}
    );

    const now = new Date();
    const start = new Date(now.getTime() - 3600000).toISOString();
    const end = new Date(now.getTime() + 3600000).toISOString();

    const reportRequest: ComplianceReportRequest = {
      reportId: "rep-sox-2026-q4",
      companyId: "company-merkle-report",
      title: "Q4 2026 Continuous SOX & SOC2 Compliance Attestation",
      standard: "SOX",
      periodStart: start,
      periodEnd: end,
      ruleIds: ["sox-404-sod", "soc2-cc6-privilege-bounds"],
      requestedBy: {
        id: "auditor-kpmg",
        type: "human",
        name: "Senior Lead Auditor",
        companyId: "auditor-firm",
        roles: ["role:external_auditor"],
      },
    };

    const beforeInvalidRequests = runtime.ledger.length;
    await assert.rejects(compliance.generateComplianceReport({ ...reportRequest, ruleIds: [] }, auditorKeys.privateKey),
      { code: "ERR_COMPLIANCE_RULE_REQUIRED" });
    await assert.rejects(compliance.generateComplianceReport({ ...reportRequest, ruleIds: [...reportRequest.ruleIds, "missing-rule"] },
      auditorKeys.privateKey), { code: "ERR_COMPLIANCE_RULE_NOT_FOUND" });
    assert.equal(runtime.ledger.length, beforeInvalidRequests);

    const report = await compliance.generateComplianceReport(reportRequest, auditorKeys.privateKey);

    assert.equal(report.reportId, "rep-sox-2026-q4");
    assert.equal(report.summary.totalOperationsAudited, 1);
    assert.equal(report.summary.passedOperations, 1);
    assert.equal(report.summary.complianceScore, 1.0);
    assert.ok(report.merkleRoot);
    assert.ok(report.canonicalDigestHex);
    assert.ok(report.rootAuthoritySignatureHex);
    assert.equal(report.attestations.length, 1);
    assert.ok(report.attestations[0].merkleProof);

    // Offline statutory verification by third-party regulator
    const offlineVerification = AuditComplianceSubstrate.verifyComplianceReport(report);
    assert.equal(offlineVerification.isValid, true);
    assert.equal(offlineVerification.reason, undefined);

    const changedActor = structuredClone(report);
    changedActor.attestations[0].actorId = "actor-bob";
    assert.equal(AuditComplianceSubstrate.verifyComplianceReport(changedActor).isValid, false);

    const changedPolicy = structuredClone(report);
    changedPolicy.attestations[0].policyResults[0].passed = false;
    assert.equal(AuditComplianceSubstrate.verifyComplianceReport(changedPolicy).isValid, false);

    const missingProof = structuredClone(report);
    Reflect.deleteProperty(missingProof.attestations[0], "merkleProof");
    assert.equal(AuditComplianceSubstrate.verifyComplianceReport(missingProof).isValid, false);

    const wrongPosition = structuredClone(report);
    wrongPosition.attestations[0].merkleProof.index = 1;
    assert.equal(AuditComplianceSubstrate.verifyComplianceReport(wrongPosition).isValid, false);

    const malformedPath = structuredClone(report);
    (malformedPath.attestations[0].merkleProof.path as unknown[]).push({ hash: 99, position: "left" });
    assert.equal(AuditComplianceSubstrate.verifyComplianceReport(malformedPath).isValid, false);

    assert.equal(AuditComplianceSubstrate.verifyComplianceReport({ ...report, attestations: [] }).isValid, false);
  });

  it("6. rejects tampered compliance report signature or modified payload offline", async () => {
    const runtime = new ManagedCompanyRuntime("company-tamper-report");
    const compliance = runtime.compliance;
    const auditorKeys = generateKeyPair();

    const report = await compliance.generateComplianceReport(
      {
        reportId: "rep-tamper-check",
        companyId: "company-tamper-report",
        title: "Integrity Test Report",
        standard: "SOC2",
        periodStart: new Date(Date.now() - 10000).toISOString(),
        periodEnd: new Date(Date.now() + 10000).toISOString(),
        ruleIds: ["soc2-cc6-privilege-bounds"],
        requestedBy: {
          id: "auditor-ey",
          type: "human",
          name: "Auditor",
          companyId: "ey",
          roles: ["auditor"],
        },
      },
      auditorKeys.privateKey
    );
    assert.equal(AuditComplianceSubstrate.verifyComplianceReport(report).isValid, true);

    // Tamper with report summary pass count
    const tamperedReport = {
      ...report,
      summary: {
        ...report.summary,
        passedOperations: 9999, // Tampered!
      },
    };

    const result = AuditComplianceSubstrate.verifyComplianceReport(tamperedReport);
    assert.equal(result.isValid, false);
    assert.match(result.reason!, /Canonical digest mismatch/);
  });

  it("7. enforces GDPR Article 17 PII redaction commitments preserving ledger hash-chain integrity", async () => {
    const runtime = new ManagedCompanyRuntime("company-gdpr-test");
    const compliance = runtime.compliance;

    // Append record with sensitive banking PII
    const sensitiveEntry = runtime.ledger.append("SUPPLIER_INVOICE_PROCESSED", {
      invoiceId: "INV-9921",
      supplierName: "Vendor Corp",
      iban: "FR7630006000011234567890189",
      taxId: "FR123456789",
      email: "billing@vendor.fr",
      amount: 14200,
    });

    const originalHash = sensitiveEntry.hash;

    // Register a 0-day retention policy for immediate expiry
    compliance.registerRetentionPolicy({
      id: "policy-supplier-pii",
      companyId: "company-gdpr-test",
      classification: "RESTRICTED_PII",
      retentionPeriodDays: 0,
      actionOnExpiry: "redact_pii",
    });

    // Enforce retention policies
    const redactionResult = await compliance.enforceRetentionPolicies();
    assert.ok(redactionResult.processedCount >= 1);

    // Verify fields are redacted in-memory payload
    const entryAfterRedaction = runtime.ledger.getEntries().find((e) => e.sequence === sensitiveEntry.sequence);
    assert.ok(entryAfterRedaction);
    const p = entryAfterRedaction.payload as any;
    assert.equal(p.iban, "[REDACTED_GDPR_ARTICLE_17]");
    assert.equal(p.taxId, "[REDACTED_GDPR_ARTICLE_17]");
    assert.equal(p.email, "[REDACTED_GDPR_ARTICLE_17]");
    assert.equal(p.invoiceId, "INV-9921", "Non-PII fields should remain intact");

    // Crucial: Original block hash remains unchanged in ledger header
    assert.equal(entryAfterRedaction.hash, originalHash);
  });

  it("8. logs audit access to ledger to ensure transparency and accountability", async () => {
    const runtime = new ManagedCompanyRuntime("company-access-log");
    const compliance = runtime.compliance;

    await compliance.logAccess({
      companyId: "company-access-log",
      accessorActor: {
        id: "actor-investigator",
        type: "human",
        name: "Forensic Investigator",
        companyId: "compliance-board",
        roles: ["role:compliance_officer"],
      },
      queryFilter: { actorId: "actor-alice" },
      resultCount: 15,
      purpose: "Statutory Year-End Audit Investigation",
    });

    const logs = compliance.getAccessLogs();
    assert.equal(logs.length, 1);
    assert.equal(logs[0].accessorActor.id, "actor-investigator");
    assert.equal(logs[0].resultCount, 15);

    // Verify ledger block was recorded
    const ledgerEntries = runtime.ledger.getEntries();
    const accessBlock = ledgerEntries.find((e) => e.type === "AUDIT_ACCESS_LOGGED");
    assert.ok(accessBlock, "AUDIT_ACCESS_LOGGED must be appended to cryptographic ledger");
    assert.equal((accessBlock.payload as any).accessorActorId, "actor-investigator");
  });

  it("9. executes compliance substrate operations seamlessly via singleton runtimeService", async () => {
    const filter: AuditQueryFilter = {
      fromSequence: 1,
      limit: 10,
    };

    const trail = await runtimeService.queryAuditTrail(filter);
    assert.ok(trail.entries.length >= 0);
    assert.equal(trail.isChainValid, true);

    const rules = runtimeService.compliance.listRules();
    assert.ok(rules.length >= 2, "Default rules must be registered");
  });
});
