export type ContractFSMState =
  | "draft"
  | "proposed"
  | "countersigned"
  | "active"
  | "fulfilled"
  | "breached"
  | "terminated"
  | "disputed";

export const CONTRACT_STATE_TRANSITIONS: Record<ContractFSMState, readonly ContractFSMState[]> = {
  draft: ["proposed", "terminated"],
  proposed: ["countersigned", "terminated"],
  countersigned: ["active", "terminated"],
  active: ["fulfilled", "breached", "disputed", "terminated"],
  disputed: ["active", "fulfilled", "terminated"],
  breached: ["disputed", "terminated"],
  fulfilled: [],   // Terminal state
  terminated: [],  // Terminal state
};

export interface ContractParty {
  companyId: string;
  role: "proposer" | "counterparty" | "escrow_agent" | "mediator";
  actorId: string;
  publicKeyHex: string;
  signature?: string;
  signedAt?: string;
}

/**
 * Machine-Verifiable SLA Term
 */
export interface SLATerm {
  id: string;
  description: string;
  metric: string;                     // e.g. "delivery_timestamp", "uptime_percentage", "temperature_celsius"
  comparator: "lte" | "gte" | "eq" | "between";
  targetValue: number | string | [number, number];
  penaltyAmount?: number;             // Financial deduction on violation
  penaltyCurrency?: string;
  evidenceType: string;               // e.g. "iot_telemetry", "carrier_waybill", "api_signature"
  gracePeriodMs?: number;
}

/**
 * Reciprocal Valueflows Commitment
 */
export interface BilateralCommitment {
  id: string;
  contractId: string;
  providerCompanyId: string;
  receiverCompanyId: string;
  action: "transfer" | "deliver" | "use" | "work" | "pay";
  resourceSpecification: string;
  quantity: { amount: number; unit: string };
  dueDate: string;
  escrowRequired?: {
    resourceId: string;
    amount: number;
    heldByCompanyId?: string;
  };
  status: "pending" | "locked" | "fulfilled" | "breached" | "released";
  fulfilledEvidenceHash?: string;
}

/**
 * Bilateral Executable Contract Record
 */
export interface ExecutableContract {
  id: string;                         // Contract UUID
  version: number;                    // Incremented on amendment
  parentContractHash?: string;        // SHA-256 of previous version
  state: ContractFSMState;
  parties: ContractParty[];
  commitments: BilateralCommitment[];
  slaTerms: SLATerm[];
  escrowAgreementId?: string;
  contractHash: string;               // RFC 8785 Canonical JSON hash of contract terms
  createdAt: string;
  activatedAt?: string;
  completedAt?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Merkle Batch Fulfillment Proof
 */
export interface MerkleFulfillmentClaim {
  commitmentId: string;
  contractId: string;
  fulfilledQuantity: { amount: number; unit: string };
  fulfillmentEvidence: Record<string, unknown>;
  merkleProof: {
    leafHash: string;
    leafIndex: number;
    root: string;
    path: Array<{ position: "left" | "right"; hash: string }>;
  };
  ledgerAnchorSequence: number;       // Ledger block where root was anchored
}

/**
 * Append-Only Contract Amendment
 */
export interface ContractAmendment {
  amendmentId: string;
  contractId: string;
  amendmentIndex: number;
  previousContractHash: string;
  modifiedCommitments?: Partial<BilateralCommitment>[];
  modifiedSLATerms?: Partial<SLATerm>[];
  signatures: Array<{ actorId: string; signature: string; timestamp: string }>;
  effectiveDate: string;
}
