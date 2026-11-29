import { z } from "zod";
import type { Actor, OperationState } from "../kernel/types";

export type IngressProtocol = "webhook" | "telemetry_stream" | "mqtt" | "websocket";

export type IngressAuthType = "hmac_sha256" | "ed25519" | "bearer_token" | "none";

export interface IngressAuthConfig {
  type: IngressAuthType;
  /** Secret key for HMAC-SHA256 signature verification */
  secret?: string;
  /** Public key hex for Ed25519 asymmetric signature verification */
  publicKey?: string;
  /** Header containing the signature (e.g. "x-signature-sha256", "x-hub-signature-256") */
  signatureHeader?: string;
  /** Header containing timestamp for replay protection (e.g. "x-timestamp") */
  timestampHeader?: string;
  /** Header containing unique event nonce (e.g. "x-event-id", "x-nonce") */
  nonceHeader?: string;
  /** Maximum timestamp drift tolerance in seconds (default: 300 = 5 minutes) */
  toleranceSeconds?: number;
}

export interface BatchingConfig {
  enabled: boolean;
  /** Maximum packets to buffer before building a Merkle tree and flushing */
  maxBatchSize: number;
  /** Maximum milliseconds to wait before flushing an incomplete batch */
  flushIntervalMs: number;
}

export interface ConnectorActionMapping<TInput = any> {
  actionName: string;
  actor: Actor;
  transform: (payload: TInput) => any;
}

export interface CapacityDeltaMapping<TInput = any> {
  resourceId: string;
  /** Computes the capacity delta (negative to consume, positive to replenish) */
  deltaExtractor: (payload: TInput) => number;
  operationType?: "reserve" | "commit" | "release" | "update";
}

export interface IngressConnector<TInput = any> {
  id: string;
  name: string;
  companyId: string;
  description: string;
  protocol: IngressProtocol;
  auth: IngressAuthConfig;
  schema: z.ZodType<TInput>;
  batching?: BatchingConfig;
  actionMapping?: ConnectorActionMapping<TInput>;
  capacityMapping?: CapacityDeltaMapping<TInput>;
  metadata?: Record<string, unknown>;
}

export interface IngressResult {
  status: "accepted" | "rejected" | "dispatched";
  packetId: string;
  connectorId: string;
  canonicalHash: string;
  merkleLeafHash?: string;
  merkleRoot?: string;
  merkleProof?: {
    leaf: string;
    root: string;
    index: number;
    path: Array<{ hash: string; position: "left" | "right" }>;
  };
  operationId?: string;
  operationState?: OperationState;
  ledgerSequence?: number;
  timestamp: string;
  error?: string;
}

export interface ConnectorStats {
  connectorId: string;
  name: string;
  protocol: IngressProtocol;
  authType: IngressAuthType;
  totalPackets: number;
  acceptedPackets: number;
  rejectedPackets: number;
  lastPacketAt: string | null;
  lastPacketHash: string | null;
  lastError: string | null;
  merkleBatchesCommitted: number;
}
