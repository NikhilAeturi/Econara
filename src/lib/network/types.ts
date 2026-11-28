import {
  ValueflowsAction,
  CommitmentStatus,
  ValueflowsQuantity,
  ValueflowsCommitment,
  ValueflowsFulfillment,
  SignedGatewayRequest,
  SignedGatewayResponse,
  GatewayHandler,
  CanonicalEvidenceRecord,
  MerkleProof,
} from "../kernel/types";

export type {
  ValueflowsAction,
  CommitmentStatus,
  ValueflowsQuantity,
  ValueflowsCommitment,
  ValueflowsFulfillment,
  SignedGatewayRequest,
  SignedGatewayResponse,
  GatewayHandler,
  CanonicalEvidenceRecord,
  MerkleProof,
};

export interface BilateralContractTerms {
  agreementId?: string;
  contractId?: string;
  parties: {
    buyerId: string;
    sellerId: string;
    buyerPublicKey?: string;
    sellerPublicKey?: string;
  };
  terms: Record<string, unknown>;
  created: string;
  expiresAt?: string;
}

export interface BilateralContractRecord extends BilateralContractTerms {
  contractHash: string;
  signatures: {
    buyer?: string;
    seller?: string;
  };
  status: "draft" | "signed" | "active" | "fulfilled" | "cancelled" | "disputed";
}

export interface EscrowParticipant {
  companyId: string;
  resourceId: string;
  amount: number;
  status: "pending" | "reserved" | "committed" | "released";
}

export interface MultiPartyEscrowAgreement {
  escrowId: string;
  participants: EscrowParticipant[];
  status: "pending" | "locked" | "settled" | "released";
  createdAt: string;
  settledAt?: string;
}
