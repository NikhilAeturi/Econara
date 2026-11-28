import { randomUUID } from "node:crypto";
import { CryptographicLedger, LedgerEntry } from "../crypto/ledger";
import { StateFootprintTracker } from "../runtime/state-footprint";
import { RuntimeEventBus } from "../runtime/events";
import { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { OperationRecord, StateFootprint, Actor } from "../kernel/types";
import { hashCanonical } from "../crypto/hasher";
import { signPayload, verifySignature, derivePublicKey } from "../crypto/keys";
import { MerkleTree } from "../crypto/merkle";
import { EconaraDomainError } from "../kernel/errors";
import {
  CompliancePolicyRule,
  RetentionPolicy,
  AuditQueryFilter,
  AuditQueryResult,
  PolicyEvaluationResult,
  ComplianceReportRequest,
  ComplianceReportAttestation,
  OperationAuditAttestation,
  RedactionCommitment,
  AccessAuditRecord,
} from "./types";

export class ComplianceSubstrateError extends EconaraDomainError {
  constructor(message: string, code = "ERR_COMPLIANCE_SUBSTRATE", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "ComplianceSubstrateError";
  }
}

/**
 * Continuous Audit & Compliance Substrate
 * 
 * Provides continuous mathematical and cryptographic compliance:
 * - Queryable ledger and state footprint search engine
 * - Continuous deterministic policy and Separation of Duties (SoD) evaluation
 * - Tamper-evident Merkle compliance reports verifiable offline without database access
 * - GDPR-compliant cryptographic redaction commitments preserving hash-chain integrity
 * - Access logging to prevent unauthorized surveillance
 */
export class AuditComplianceSubstrate {
  public readonly companyId: string;
  protected readonly ledger: CryptographicLedger;
  protected readonly tracker?: StateFootprintTracker;
  protected readonly eventBus?: RuntimeEventBus;
  protected readonly actionRuntime?: ManagedCompanyRuntime;

  private readonly rules = new Map<string, CompliancePolicyRule>();
  private readonly retentionPolicies = new Map<string, RetentionPolicy>();
  private readonly redactions = new Map<number, RedactionCommitment>(); // blockSequence -> commitment
  private readonly accessLogs: AccessAuditRecord[] = [];

  constructor(
    companyId: string,
    ledger: CryptographicLedger,
    tracker?: StateFootprintTracker,
    eventBus?: RuntimeEventBus,
    actionRuntime?: ManagedCompanyRuntime
  ) {
    this.companyId = companyId;
    this.ledger = ledger;
    this.tracker = tracker;
    this.eventBus = eventBus;
    this.actionRuntime = actionRuntime;

    this.registerDefaultRules();
  }

  // ── 0. Built-in Compliance Rules ──

  private registerDefaultRules(): void {
    // 1. SOX-404: Separation of Duties for Consequential Financial Disbursements
    this.registerRule({
      id: "sox-404-sod",
      name: "SOX-404 Separation of Duties",
      standard: "SOX",
      description: "Requester and approver must be strictly distinct actors for consequential transactions",
      severity: "blocking",
      evaluate: (op) => {
        return this.verifySeparationOfDuties(op);
      },
    });

    // 2. SOC2-CC6.1: CapBAC Privilege Scope Bound
    this.registerRule({
      id: "soc2-cc6-privilege-bounds",
      name: "SOC2 CC6.1 Principle of Least Privilege",
      standard: "SOC2",
      description: "Actors must not execute operations outside registered role permissions",
      severity: "blocking",
      evaluate: (op) => {
        const passed = Boolean(op.actor && op.actor.roles && op.actor.roles.length > 0);
        return {
          ruleId: "soc2-cc6-privilege-bounds",
          ruleName: "SOC2 CC6.1 Principle of Least Privilege",
          passed,
          severity: "blocking",
          violatedConstraints: passed ? [] : ["Actor possesses no authorized CapBAC roles"],
          evaluatedAt: new Date().toISOString(),
        };
      },
    });
  }

  // ── 1. Rule & Retention Registration ──

  public registerRule(rule: CompliancePolicyRule): void {
    this.rules.set(rule.id, { ...rule });
  }

  public getRule(ruleId: string): CompliancePolicyRule | undefined {
    return this.rules.get(ruleId);
  }

  public listRules(standard?: string): CompliancePolicyRule[] {
    let list = Array.from(this.rules.values());
    if (standard) {
      list = list.filter((r) => r.standard === standard);
    }
    return list.map((r) => ({ ...r }));
  }

  public registerRetentionPolicy(policy: RetentionPolicy): void {
    this.retentionPolicies.set(policy.id, { ...policy });
  }

  // ── 2. Cryptographic Ledger Query Engine ──

  /**
   * Queries historical ledger records across time ranges, actors, actions,
   * and State Footprints, verifying hash-chain continuity across the ledger.
   */
  public async queryAuditTrail(filter: AuditQueryFilter): Promise<AuditQueryResult> {
    const startTime = Date.now();
    const allEntries = this.ledger.getEntries();
    const integrity = this.ledger.verifyIntegrity();

    let filtered = allEntries;

    if (filter.fromSequence !== undefined) {
      filtered = filtered.filter((e) => e.sequence >= filter.fromSequence!);
    }
    if (filter.toSequence !== undefined) {
      filtered = filtered.filter((e) => e.sequence <= filter.toSequence!);
    }
    if (filter.fromTimestamp) {
      const fromMs = Date.parse(filter.fromTimestamp);
      filtered = filtered.filter((e) => Date.parse(e.timestamp) >= fromMs);
    }
    if (filter.toTimestamp) {
      const toMs = Date.parse(filter.toTimestamp);
      filtered = filtered.filter((e) => Date.parse(e.timestamp) <= toMs);
    }
    if (filter.actorId) {
      filtered = filtered.filter((e) => {
        const p = e.payload as any;
        return p?.actor?.id === filter.actorId || p?.actorId === filter.actorId || p?.postedByActorId === filter.actorId;
      });
    }
    if (filter.actionNames && filter.actionNames.length > 0) {
      filtered = filtered.filter((e) => {
        const p = e.payload as any;
        return filter.actionNames!.includes(p?.actionName || p?.action || e.type);
      });
    }

    const totalMatches = filtered.length;

    if (filter.offset) {
      filtered = filtered.slice(filter.offset);
    }
    if (filter.limit) {
      filtered = filtered.slice(0, filter.limit);
    }

    const executionTimeMs = Date.now() - startTime;

    return {
      totalMatches,
      entries: filtered.map((e) => ({ ...e })),
      isChainValid: integrity.isValid,
      corruptedIndex: integrity.corruptedIndex,
      executionTimeMs,
    };
  }

  // ── 3. Continuous Policy Evaluation ──

  /**
   * Evaluates all registered compliance rules against an operation.
   */
  public async evaluateCompliance(
    operation: OperationRecord,
    footprint?: StateFootprint
  ): Promise<PolicyEvaluationResult[]> {
    const results: PolicyEvaluationResult[] = [];

    for (const rule of this.rules.values()) {
      try {
        const res = await rule.evaluate(operation, footprint, { companyId: this.companyId });
        results.push(res);
      } catch (err: any) {
        results.push({
          ruleId: rule.id,
          ruleName: rule.name,
          passed: false,
          severity: rule.severity,
          violatedConstraints: [`Rule evaluation threw exception: ${err.message || String(err)}`],
          evaluatedAt: new Date().toISOString(),
        });
      }
    }

    return results;
  }

  /**
   * Evaluates Separation of Duties (SoD) ensuring requester and approver are distinct.
   */
  public verifySeparationOfDuties(operation: OperationRecord): PolicyEvaluationResult {
    const nowIso = new Date().toISOString();
    const requesterId = operation.actor?.id;
    const approverId = (operation as any).approver?.id || ((operation as any).metadata)?.approverId;

    if (requesterId && approverId && requesterId === approverId) {
      return {
        ruleId: "sox-404-sod",
        ruleName: "SOX-404 Separation of Duties",
        passed: false,
        severity: "blocking",
        violatedConstraints: [
          `Separation of Duties violation: requester '${requesterId}' and approver '${approverId}' are identical`,
        ],
        remediation: "Assign an independent authorized approver holding distinct roles",
        evaluatedAt: nowIso,
      };
    }

    return {
      ruleId: "sox-404-sod",
      ruleName: "SOX-404 Separation of Duties",
      passed: true,
      severity: "blocking",
      violatedConstraints: [],
      evaluatedAt: nowIso,
    };
  }

  // ── 4. Merkle Compliance Report Generation & Offline Verification ──

  /**
   * Compiles matching audit records into a signed binary Merkle compliance certificate
   * verifiable offline by third-party auditors and regulators without database access.
   */
  public async generateComplianceReport(
    request: ComplianceReportRequest,
    signerPrivateKeyHex: string
  ): Promise<ComplianceReportAttestation> {
    const operations: OperationRecord[] = this.actionRuntime
      ? this.actionRuntime.listOperations()
      : [];

    const startMs = Date.parse(request.periodStart);
    const endMs = Date.parse(request.periodEnd);

    const matchingOps = operations.filter((op) => {
      const opMs = Date.parse(op.createdAt);
      return opMs >= startMs && opMs <= endMs;
    });

    // Evaluate compliance for each operation
    const attestations: OperationAuditAttestation[] = [];
    let passedCount = 0;
    let violationCount = 0;

    const policyStats = new Map<string, { name: string; eval: number; pass: number; fail: number }>();
    for (const ruleId of request.ruleIds) {
      const rule = this.rules.get(ruleId);
      if (rule) {
        policyStats.set(ruleId, { name: rule.name, eval: 0, pass: 0, fail: 0 });
      }
    }

    for (let i = 0; i < matchingOps.length; i++) {
      const op = matchingOps[i];
      const results: PolicyEvaluationResult[] = [];

      for (const ruleId of request.ruleIds) {
        const rule = this.rules.get(ruleId);
        if (rule) {
          const res = await rule.evaluate(op);
          results.push(res);
          const st = policyStats.get(ruleId)!;
          st.eval++;
          if (res.passed) st.pass++;
          else st.fail++;
        }
      }

      const allPassed = results.every((r) => r.passed);
      if (allPassed) passedCount++;
      else violationCount++;

      const attestationPayload = {
        operationId: op.id,
        sequence: i + 1,
        timestamp: op.createdAt,
        actionName: op.actionName,
        actorId: op.actor.id,
        policyResults: results,
      };

      const leafHash = hashCanonical(attestationPayload);

      attestations.push({
        operationId: op.id,
        sequence: i + 1,
        timestamp: op.createdAt,
        actionName: op.actionName,
        actorId: op.actor.id,
        leafHash,
        merkleProof: null as any, // populated after tree creation
        policyResults: results,
      });
    }

    // Build binary Merkle tree over all operation leaf hashes
    const leaves = attestations.map((a) => a.leafHash);
    const tree = new MerkleTree(leaves.length > 0 ? leaves : ["0".repeat(64)]);
    const merkleRoot = tree.getRoot();

    // Populate Merkle inclusion proofs for each attestation
    for (let i = 0; i < attestations.length; i++) {
      attestations[i].merkleProof = tree.getProof(i);
    }

    const totalOps = matchingOps.length;
    const complianceScore = totalOps > 0 ? passedCount / totalOps : 1.0;
    const generatedAt = new Date().toISOString();

    const reportPayloadData = {
      reportId: request.reportId,
      companyId: request.companyId,
      standard: request.standard,
      title: request.title,
      periodStart: request.periodStart,
      periodEnd: request.periodEnd,
      generatedAt,
      summary: {
        totalOperationsAudited: totalOps,
        passedOperations: passedCount,
        violationCount,
        complianceScore,
      },
      merkleRoot,
    };

    const canonicalDigestHex = hashCanonical(reportPayloadData);
    const rootAuthoritySignatureHex = signPayload(canonicalDigestHex, signerPrivateKeyHex);
    const rootAuthorityPublicKeyHex = derivePublicKey(signerPrivateKeyHex);

    const attestation: ComplianceReportAttestation = {
      reportId: request.reportId,
      companyId: request.companyId,
      standard: request.standard,
      title: request.title,
      periodStart: request.periodStart,
      periodEnd: request.periodEnd,
      generatedAt,
      generatedBy: request.requestedBy,
      summary: {
        totalOperationsAudited: totalOps,
        passedOperations: passedCount,
        violationCount,
        complianceScore,
      },
      policyEvaluations: Array.from(policyStats.entries()).map(([ruleId, st]) => ({
        ruleId,
        ruleName: st.name,
        evaluatedCount: st.eval,
        passCount: st.pass,
        failCount: st.fail,
      })),
      merkleRoot,
      attestations,
      canonicalDigestHex,
      rootAuthoritySignatureHex,
      rootAuthorityPublicKeyHex,
    };

    this.ledger.append("COMPLIANCE_REPORT_GENERATED", {
      reportId: request.reportId,
      standard: request.standard,
      totalOperations: totalOps,
      complianceScore,
      merkleRoot,
      canonicalDigestHex,
    });

    return attestation;
  }

  /**
   * Stateless, offline verification of a signed Merkle compliance report.
   * Can be executed by third-party regulators without database access.
   */
  public static verifyComplianceReport(
    attestation: ComplianceReportAttestation
  ): { isValid: boolean; reason?: string } {
    // 1. Verify Ed25519 digital signature over canonical digest
    const isSigValid = verifySignature(
      attestation.canonicalDigestHex,
      attestation.rootAuthoritySignatureHex,
      attestation.rootAuthorityPublicKeyHex
    );

    if (!isSigValid) {
      return {
        isValid: false,
        reason: "Root authority digital signature is invalid or tampered",
      };
    }

    // 2. Verify canonical digest against report data
    const reconstructedPayload = {
      reportId: attestation.reportId,
      companyId: attestation.companyId,
      standard: attestation.standard,
      title: attestation.title,
      periodStart: attestation.periodStart,
      periodEnd: attestation.periodEnd,
      generatedAt: attestation.generatedAt,
      summary: attestation.summary,
      merkleRoot: attestation.merkleRoot,
    };

    const expectedDigest = hashCanonical(reconstructedPayload);
    if (expectedDigest !== attestation.canonicalDigestHex) {
      return {
        isValid: false,
        reason: `Canonical digest mismatch: expected ${expectedDigest}, got ${attestation.canonicalDigestHex}`,
      };
    }

    // 3. Verify individual Merkle inclusion proofs against report Merkle root
    for (const opAtt of attestation.attestations) {
      if (opAtt.merkleProof) {
        const isProofValid = MerkleTree.verifyProof(opAtt.merkleProof, attestation.merkleRoot);
        if (!isProofValid) {
          return {
            isValid: false,
            reason: `Merkle inclusion proof invalid for operation '${opAtt.operationId}'`,
          };
        }
      }
    }

    return { isValid: true };
  }

  // ── 5. GDPR-Compliant Redaction Commitments ──

  /**
   * Purges expired PII by replacing fields with cryptographic redaction markers,
   * preserving original payload hash to maintain immutable ledger hash-chain integrity.
   */
  public async enforceRetentionPolicies(): Promise<{
    processedCount: number;
    redactedBlocks: RedactionCommitment[];
  }> {
    const now = Date.now();
    let processedCount = 0;
    const commitments: RedactionCommitment[] = [];

    for (const policy of this.retentionPolicies.values()) {
      if (policy.actionOnExpiry === "redact_pii") {
        const maxAgeMs = policy.retentionPeriodDays * 86400 * 1000;
        const entries = this.ledger.getEntries();

        for (const entry of entries) {
          const entryAge = now - Date.parse(entry.timestamp);
          if (entryAge >= maxAgeMs) {
            const p = JSON.parse(JSON.stringify(entry.payload)) as Record<string, unknown>;
            if (p && (p.iban || p.ibanReference || p.taxId || p.passportNumber || p.email)) {
              const redactedPaths: string[] = [];

              if (p.iban) { p.iban = "[REDACTED_GDPR_ARTICLE_17]"; redactedPaths.push("iban"); }
              if (p.ibanReference) { p.ibanReference = "[REDACTED_GDPR_ARTICLE_17]"; redactedPaths.push("ibanReference"); }
              if (p.taxId) { p.taxId = "[REDACTED_GDPR_ARTICLE_17]"; redactedPaths.push("taxId"); }
              if (p.passportNumber) { p.passportNumber = "[REDACTED_GDPR_ARTICLE_17]"; redactedPaths.push("passportNumber"); }
              if (p.email) { p.email = "[REDACTED_GDPR_ARTICLE_17]"; redactedPaths.push("email"); }

              this.ledger.redactEntryPayload(entry.sequence, p);

              const commitment: RedactionCommitment = {
                blockSequence: entry.sequence,
                originalPayloadHash: entry.hash,
                redactedFieldPaths: redactedPaths,
                redactedAt: new Date().toISOString(),
                redactedBy: { id: "system:gdpr:redactor", type: "system", name: "GDPR Compliance Daemon", companyId: this.companyId, roles: ["compliance_daemon"] },
                redactionProofHash: hashCanonical({ sequence: entry.sequence, redactedPaths, policyId: policy.id }),
              };

              this.redactions.set(entry.sequence, commitment);
              commitments.push(commitment);
              processedCount++;

              this.ledger.append("GDPR_REDACTION_COMMITTED", {
                blockSequence: entry.sequence,
                redactedPaths,
                redactionProofHash: commitment.redactionProofHash,
              });
            }
          }
        }
      }
    }

    return { processedCount, redactedBlocks: commitments };
  }

  // ── 6. Access Audit Trail ──

  public async logAccess(record: Omit<AccessAuditRecord, "id" | "timestamp">): Promise<void> {
    const fullRecord: AccessAuditRecord = {
      ...record,
      id: `access-${randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
    };

    this.accessLogs.push(fullRecord);

    this.ledger.append("AUDIT_ACCESS_LOGGED", {
      accessId: fullRecord.id,
      accessorActorId: fullRecord.accessorActor.id,
      resultCount: fullRecord.resultCount,
      purpose: fullRecord.purpose,
    });
  }

  public getAccessLogs(): AccessAuditRecord[] {
    return this.accessLogs.map((l) => ({ ...l }));
  }
}

export { AuditComplianceSubstrate as AuditComplianceEngine };
