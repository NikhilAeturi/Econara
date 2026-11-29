import type { HierarchyScope } from "../hierarchy/types";

export const auditCategories = {
  hierarchy: "Hierarchy", access: "People and access", workflow: "Workflows", resource: "Resources", app: "Apps",
  commitment: "Commitments", handoff: "Team handoffs", file: "Files", signing: "Signing keys", retention: "Retention", system: "System",
} as const;

export type AuditCategory = keyof typeof auditCategories;

export interface AuditFilters {
  sequence?: number;
  action?: string;
  footprintKey?: string;
  category?: AuditCategory;
  actorId?: string;
  traceId?: string;
  from?: string;
  to?: string;
}

export interface AuditRecord {
  sequence: number;
  type: string;
  timestamp: string;
  hash: string;
  previousHash: string;
  payloadHash: string;
  scope: HierarchyScope;
  category: AuditCategory;
  actorId?: string;
  subjectActorId?: string;
  traceIds: string[];
  action?: string;
  footprintKeys?: string[];
  status?: string;
}

export interface AuditPage {
  entries: AuditRecord[];
  totalMatches: number;
  isChainValid: boolean;
  corruptedIndex?: number;
  executionTimeMs: number;
  ledgerHead: { sequence: number; hash: string };
  signerPublicKey: string;
}

export interface ScopedAuditEvidence {
  version: 1 | 2;
  merkle?: { root: string; proofs: import("../crypto/merkle").MerkleProof[] };
  kind: "scoped-audit";
  companyId: string;
  scope: HierarchyScope;
  rollup: boolean;
  filters: AuditFilters;
  offset: number;
  limit: number;
  order: "asc" | "desc";
  totalMatches: number;
  entries: AuditRecord[];
  ledgerHead: AuditPage["ledgerHead"];
  generatedAt: string;
  generatedBy: string;
  signerPublicKey: string;
  signature: string;
}
