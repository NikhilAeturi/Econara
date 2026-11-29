import type { HierarchyScope } from "../hierarchy/types";
import type { LedgerEntry } from "../crypto/ledger";

export type ResourceOperationStatus = "requested" | "reserved" | "rejected" | "released" | "fulfilled" | "withdrawn";
export type ResourceDecision = "approve" | "reject" | "release" | "fulfill" | "withdraw";

export interface ResourceOperation {
  id: string;
  workflowId?: string;
  delegationId?: string;
  scope: HierarchyScope;
  destination?: HierarchyScope;
  resourceId: string;
  resourceName: string;
  unit: string;
  amount: number;
  reservedAmount?: number;
  reason: string;
  requester: { id: string; name: string };
  approver?: { id: string; name: string };
  status: ResourceOperationStatus;
  createdAt: string;
  updatedAt: string;
  note?: string;
}

export interface ResourceOperationEvent {
  operation: ResourceOperation;
  transition: "request" | ResourceDecision;
  actor: { id: string; name: string };
  idempotencyKey: string;
  commandDigest: string;
  triggeredByWorkflow?: string;
  timestamp: string;
  sequence: number;
  previousHash: string;
}

export interface ResourceReceipt {
  entry: LedgerEntry;
  algorithm: "Ed25519";
  publicKey: string;
  signature: string;
}
