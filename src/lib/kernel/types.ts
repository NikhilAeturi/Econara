import { z } from "zod";

/**
 * Universal Kernel Types for Econara
 * 
 * Standardizing what it means for an AI-native company to make,
 * authorize, fulfill, and prove a consequential business commitment.
 */

// ── 1. Identity & Actors ──
export type ActorType = "agent" | "human" | "system" | "external_company";

export interface Actor {
  id: string;
  type: ActorType;
  name: string;
  companyId: string;
  roles: string[];
  metadata?: Record<string, unknown>;
}

// ── 2. Resources & Invariants ──
export interface Resource {
  id: string;
  companyId: string;
  name: string;
  type: "currency" | "inventory" | "compute" | "seats" | "capacity" | "custom";
  unit: string;
  totalCapacity: number;
  availableCapacity: number;
  reservedCapacity: number;
  updatedAt: string;
}

export interface ResourceReservation {
  id: string;
  resourceId: string;
  operationId: string;
  amount: number;
  status: "pending" | "locked" | "committed" | "released";
  createdAt: string;
  updatedAt?: string;
  committedAt?: string;
  releasedAt?: string;
  expiresAt?: string;
  metadata?: Record<string, unknown>;
}

// ── 3. Policies & Governance ──
export interface PolicyRule {
  /** Maximum autonomous monetary or unit amount allowed without human approval */
  maxAutonomousAmount?: number;
  /** Specific roles required to invoke or approve */
  requiredRoles?: string[];
  /** Custom policy evaluation function */
  customCheck?: (input: any, actor: Actor) => Promise<boolean> | boolean;
}

export interface ActionPolicy {
  whoMayRequest?: PolicyRule;
  whoMayApprove?: PolicyRule;
  requiresHumanApproval?: (input: any, actor: Actor) => boolean;
}

// ── 4. Operation Lifecycle & State Machine ──
export type OperationState =
  | "proposed"             // Agent proposed an action; waiting on policy/checks
  | "pending_approval"     // Over threshold or rule-triggered; waiting on human sign-off
  | "authorized"           // Preconditions & authority passed
  | "reserved"             // Resources reserved to prevent race-condition double-spending
  | "executing"            // Handler executing side-effects with idempotency key
  | "externally_confirmed" // External system acknowledged (e.g. carrier or payment provider)
  | "verified"             // Objective proof/evidence verified and committed
  | "rejected"             // Denied by policy or human approver
  | "failed"               // Handler crashed or timed out
  | "compensated";         // Saga rollback executed after partial failure

// ── 5. Evidence & Provenance ──
export interface EvidenceRecord {
  id: string;
  operationId: string;
  type: string; // e.g. "ad_platform_receipt" | "carrier_waybill" | "api_signature"
  summary: string;
  hash: string;
  payload: Record<string, unknown>;
  verifiedBy: string;
  timestamp: string;
}

// ── 6. Context passed to Handlers ──
export interface ExecutionContext {
  operationId: string;
  companyId: string;
  actor: Actor;
  idempotencyKey: string;
  recordEvent: (name: string, data: Record<string, unknown>) => void;
  attachEvidence: (evidence: Omit<EvidenceRecord, "id" | "operationId" | "timestamp">) => void;
}

// ── 7. Business Operation Contract ──
export interface OperationContract<TInput = any, TOutput = any> {
  name: string;
  version: string;
  description: string;
  schema: z.ZodType<TInput>;
  
  /** Declares preconditions that must be true before authorization */
  preconditions?: Array<{
    name: string;
    check: (input: TInput, actor: Actor) => Promise<boolean> | boolean;
  }>;

  /** Dynamic resource reservation (locks budget or items before execution) */
  reservation?: (input: TInput) => { resourceId: string; amount: number } | null;

  /** Governance and approval rules */
  policy: ActionPolicy;

  /** Trusted execution handler */
  execute: (input: TInput, ctx: ExecutionContext) => Promise<TOutput>;

  /** Verifies objective proof that fulfillment occurred */
  verify?: (output: TOutput, ctx: ExecutionContext) => Promise<boolean> | boolean;

  /** Rollback / compensation logic (Saga pattern) if subsequent steps fail */
  compensate?: (input: TInput, output: TOutput | null, ctx: ExecutionContext) => Promise<void>;
}

// ── 8. Audit Record of Executed Operation ──
export interface OperationRecord {
  id: string;
  companyId: string;
  actionName: string;
  version: string;
  actor: Actor;
  state: OperationState;
  input: unknown;
  output?: unknown;
  error?: string;
  idempotencyKey: string;
  reservationId?: string;
  approvedBy?: Actor;
  evidence: EvidenceRecord[];
  events: Array<{ timestamp: string; name: string; data: Record<string, unknown> }>;
  createdAt: string;
  updatedAt: string;
}

// ── 9. State Footprint & Optimistic Concurrency Control (arXiv:2610.03140) ──
export interface StateFootprintDelta<T = unknown> {
  before: T | null;
  after: T | null;
}

export interface StateFootprintKeyVersion {
  key: string;
  version: string | number;
}

export interface StateFootprint {
  operationId: string;
  readSet: StateFootprintKeyVersion[];
  writeSet: string[];
  deltas: Record<string, StateFootprintDelta>;
  timestamp: string;
}

// ── 10. Valueflows Economic Ontology (Commitments & Fulfillments) ──
export type ValueflowsAction =
  | "transfer"
  | "consume"
  | "produce"
  | "use"
  | "work"
  | "cite"
  | "deliver"
  | "accept"
  | "modify";

export type CommitmentStatus =
  | "proposed"
  | "committed"
  | "partially_fulfilled"
  | "fulfilled"
  | "cancelled";

export interface ValueflowsQuantity {
  amount: number;
  unit: string;
}

export interface ValueflowsCommitment {
  id: string;
  contractId?: string;
  action: ValueflowsAction;
  providerCompanyId: string;
  receiverCompanyId: string;
  resourceSpecification: string;
  resourceId?: string;
  quantity: ValueflowsQuantity;
  due?: string;
  status: CommitmentStatus;
  createdAt: string;
  updatedAt: string;
  metadata?: Record<string, unknown>;
}

export interface ValueflowsFulfillment {
  id: string;
  commitmentId: string;
  operationId: string;
  fulfilledQuantity: ValueflowsQuantity;
  evidenceHash?: string;
  timestamp: string;
  isComplete: boolean;
  metadata?: Record<string, unknown>;
}

// ── 11. Distributed Sagas & Compensation (arXiv:2608.13900) ──
export interface SagaExecutionContext {
  sagaId: string;
  stepIndex: number;
  stepOutputs: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface SagaStepDefinition<TInput = any, TOutput = any> {
  name: string;
  actionName: string;
  targetCompanyId?: string;
  execute: (input: TInput, context: SagaExecutionContext) => Promise<TOutput>;
  compensate?: (input: TInput, output: TOutput | null, context: SagaExecutionContext) => Promise<void>;
  timeoutMs?: number;
}

export interface SagaDefinition {
  name: string;
  description: string;
  steps: SagaStepDefinition[];
  timeoutMs?: number;
}

export type SagaState =
  | "pending"
  | "running"
  | "completed"
  | "compensating"
  | "compensated"
  | "failed";

export interface SagaStepExecutionRecord {
  stepName: string;
  status: "pending" | "running" | "succeeded" | "failed" | "compensating" | "compensated" | "compensation_failed";
  input: unknown;
  output?: unknown;
  error?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface SagaExecutionRecord {
  id: string;
  sagaName: string;
  status: SagaState;
  currentStepIndex: number;
  completedSteps: string[];
  compensatedSteps: string[];
  stepResults: Record<string, SagaStepExecutionRecord>;
  initialPayload: unknown;
  finalOutput?: unknown;
  error?: string;
  startedAt: string;
  completedAt?: string;
}

// ── 12. Canonical Evidence & Merkle Proofs ──
export interface MerkleProofStep {
  position: "left" | "right";
  hash: string;
}

export interface MerkleProof {
  leafHash: string;
  leafIndex: number;
  root: string;
  path: MerkleProofStep[];
}

export interface CanonicalEvidenceRecord extends EvidenceRecord {
  canonicalHash: string;
  signature?: string;
  signerPublicKey?: string;
  merkleRoot?: string;
  merkleProof?: MerkleProof;
}

// ── 13. Deterministic 10-State FSM (Milestone 2 Substrate Inversion) ──
export type FSMState =
  | "draft"
  | "submitted"
  | "validated"
  | "reserved"
  | "approved"
  | "executing"
  | "committed"
  | "settled"
  | "failed"
  | "compensated";

// ── 14. Optimistic Concurrency Control Results ──
export interface ConflictCheckResult {
  isDisjoint: boolean;
  conflicts: string[];
}

export interface OCCValidationResult {
  isValid: boolean;
  staleKeys: string[];
  reason?: string;
}

// ── 15. Signed Gateway Protocol (Mutual Ed25519 Authentication) ──
export interface SignedGatewayRequest<T = unknown> {
  id: string;
  sourceCompanyId: string;
  targetCompanyId: string;
  action: string;
  payload: T;
  timestamp: string;
  signature: string;
  nonce?: string;
}

export interface SignedGatewayResponse<T = unknown> {
  requestId: string;
  sourceCompanyId: string;
  targetCompanyId: string;
  success: boolean;
  data?: T;
  error?: string;
  timestamp: string;
  signature: string;
}

export type GatewayHandler<TInput = any, TOutput = any> = (
  request: SignedGatewayRequest<TInput>
) => Promise<TOutput> | TOutput;

// ── 16. Governance & Approval Queue (HITL & SoD) ──
export interface ApprovalRequest {
  id: string;
  operationId: string;
  companyId: string;
  actionName: string;
  requester: Actor;
  input: unknown;
  status: "pending" | "approved" | "rejected" | "timed_out";
  createdAt: string;
  expiresAt?: string;
  approvedBy?: Actor;
  rejectedBy?: Actor;
  decisionReason?: string;
  decidedAt?: string;
  amount?: number;
  resourceId?: string;
  reason?: string;
}

export interface GovernanceDecision {
  allowed: boolean;
  requiresApproval: boolean;
  reason?: string;
  ruleTriggered?: string;
}

// ── 17. Capability Registry & CapBAC (5W1H+Which) ──
export type TrustGradient = "low" | "medium" | "high" | "autonomous" | "supervised";
export type TrustLevel = TrustGradient;

export interface CapabilityToken {
  tokenId: string;
  actorId: string;
  actionName: string;
  grantedRoles: string[];
  trustLevel: TrustGradient;
  issuedAt: string;
  expiresAt?: string;
  signature?: string;
}

export interface FiveWOneHWhich<TInput = any, TOutput = any> {
  who?: {
    requiredRoles?: string[];
    allowedActorTypes?: ActorType[];
    minTrustLevel?: TrustGradient;
  };
  what: {
    name: string;
    description: string;
    inputSchema: z.ZodType<TInput>;
    outputSchema?: z.ZodType<TOutput>;
  };
  why?: {
    businessJustification?: string;
    commitmentCategory?: string;
  };
  when?: {
    timeoutMs?: number;
    validFrom?: string;
    validUntil?: string;
  };
  where?: {
    companyId?: string;
    environment?: "internal" | "gateway" | "intercompany";
  };
  how: {
    execute: (input: TInput, ctx: ExecutionContext) => Promise<TOutput>;
    preconditions?: Array<{
      name: string;
      check: (input: TInput, actor: Actor) => Promise<boolean> | boolean;
    }>;
    reservation?: (input: TInput) => { resourceId: string; amount: number } | null;
    verify?: (output: TOutput, ctx: ExecutionContext) => Promise<boolean> | boolean;
    compensate?: (input: TInput, output: TOutput | null, ctx: ExecutionContext) => Promise<void>;
  };
  which?: {
    version: string;
    targetResourceTypes?: string[];
  };
}

export interface CapabilityContract<TInput = any, TOutput = any>
  extends OperationContract<TInput, TOutput> {
  fiveWOneH?: FiveWOneHWhich<TInput, TOutput>;
  trustLevel?: TrustGradient;
}

export interface CapabilityFilter {
  role?: string;
  minTrustLevel?: TrustGradient;
  resourceType?: string;
  version?: string;
  companyId?: string;
}

export interface SchemaReflection {
  name: string;
  version: string;
  description: string;
  hasPreconditions: boolean;
  hasReservation: boolean;
  hasVerify: boolean;
  hasCompensate: boolean;
  requiredRoles: string[];
  minTrustLevel: TrustGradient;
}

