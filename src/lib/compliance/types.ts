import { Actor, OperationRecord, OperationState, StateFootprint } from "../kernel/types";
import { LedgerEntry } from "../crypto/ledger";
import { MerkleProof } from "../crypto/merkle";

export type DataClassification =
  | "PUBLIC"
  | "INTERNAL"
  | "CONFIDENTIAL"
  | "RESTRICTED_PII"
  | "CRYPTOGRAPHIC_KEY_MATERIAL";

export type ComplianceStandard = "SOX" | "SOC2" | "GDPR" | "HIPAA" | "CUSTOM";
export type ComplianceRuleSeverity = "advisory" | "warning" | "blocking";

export interface PolicyEvaluationResult {
  ruleId: string;
  ruleName: string;
  passed: boolean;
  severity: ComplianceRuleSeverity;
  violatedConstraints: string[];
  remediation?: string;
  evaluatedAt: string;
  evidenceHash?: string;
}

export interface CompliancePolicyRule {
  id: string;
  name: string;
  standard: ComplianceStandard;
  description: string;
  severity: ComplianceRuleSeverity;
  evaluate: (
    operation: OperationRecord,
    footprint?: StateFootprint,
    context?: Record<string, unknown>
  ) => Promise<PolicyEvaluationResult> | PolicyEvaluationResult;
}

export interface AuditQueryFilter {
  companyId?: string;
  fromTimestamp?: string;
  toTimestamp?: string;
  fromSequence?: number;
  toSequence?: number;
  actorId?: string;
  actorType?: string;
  actionNames?: string[];
  stateFootprintKeys?: string[];     // e.g. ["resource:usd-escrow", "account:1010"]
  states?: OperationState[];
  classification?: DataClassification;
  limit?: number;
  offset?: number;
}

export interface AuditQueryResult {
  totalMatches: number;
  entries: LedgerEntry[];
  isChainValid: boolean;
  corruptedIndex?: number;
  executionTimeMs: number;
}

export interface RetentionPolicy {
  id: string;
  companyId: string;
  classification: DataClassification;
  retentionPeriodDays: number;
  actionOnExpiry: "archive" | "redact_pii" | "purge_footprint";
}

export interface RedactionCommitment {
  blockSequence: number;
  originalPayloadHash: string;
  redactedFieldPaths: string[];
  redactedAt: string;
  redactedBy: Actor;
  redactionProofHash: string;        // RFC 8785 hash of justification and cryptographic signature
}

export interface ComplianceReportRequest {
  reportId: string;
  companyId: string;
  title: string;
  standard: ComplianceStandard;
  periodStart: string;
  periodEnd: string;
  ruleIds: string[];
  requestedBy: Actor;
}

export interface OperationAuditAttestation {
  operationId: string;
  sequence: number;
  timestamp: string;
  actionName: string;
  actorId: string;
  leafHash: string;
  merkleProof: MerkleProof;
  policyResults: PolicyEvaluationResult[];
}

export interface ComplianceReportAttestation {
  reportId: string;
  companyId: string;
  standard: ComplianceStandard;
  title: string;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  generatedBy: Actor;
  summary: {
    totalOperationsAudited: number;
    passedOperations: number;
    violationCount: number;
    complianceScore: number;         // 0.0 to 1.0
  };
  policyEvaluations: Array<{
    ruleId: string;
    ruleName: string;
    evaluatedCount: number;
    passCount: number;
    failCount: number;
  }>;
  merkleRoot: string;
  attestations: OperationAuditAttestation[];
  canonicalDigestHex: string;        // RFC 8785 hash of the entire report payload
  rootAuthoritySignatureHex: string; // RFC 8032 Ed25519 signature
  rootAuthorityPublicKeyHex: string;
}

export interface AccessAuditRecord {
  id: string;
  companyId: string;
  accessorActor: Actor;
  queryFilter: AuditQueryFilter;
  resultCount: number;
  timestamp: string;
  purpose?: string;
  signature?: string;
}
