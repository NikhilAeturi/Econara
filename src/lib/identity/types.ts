export type ActorCategory = "agent" | "human" | "system" | "external_company";
export type KeyPurpose = "signing" | "authorization" | "delegation";
export type KeyState = "active" | "revoked" | "rotated";
export type DelegationState = "proposed" | "granted" | "active" | "revoked" | "expired";

/**
 * Cryptographic Public Key Binding (RFC 8032 pure Ed25519)
 */
export interface ActorKeyBinding {
  keyId: string;
  publicKeyHex: string;               // 64-character raw hex Ed25519 public key
  purpose: KeyPurpose;
  state: KeyState;
  validFrom: string;
  validUntil?: string;
  revokedAt?: string;
  revocationReason?: string;
  replacedByKeyId?: string;
}

/**
 * Directed Actor Identity Graph Node
 */
export interface ActorIdentity {
  actorId: string;                    // Universal ID / URN: urn:econara:tenant:{tenantId}:actor:{actorId}
  tenantId: string;                   // Multi-tenancy isolation boundary
  name: string;
  category: ActorCategory;
  keys: ActorKeyBinding[];
  assignedRoles: string[];            // Role IDs
  trustLevel: "low" | "medium" | "high" | "autonomous" | "supervised";
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  offboardedAt?: string;
}

/**
 * Hierarchical Role Definition (DAG Node)
 */
export interface RoleNode {
  roleId: string;                     // e.g. "role:finance:treasury_officer"
  tenantId: string;
  displayName: string;
  description: string;
  inheritsFrom: string[];             // Parent role IDs (DAG structure)
  permittedActions: string[];         // Action wildcards, e.g. ["financial:journal:*", "escrow:reserve"]
  deniedActions?: string[];           // Explicit denies (override allowances)
  maxAutonomousLimit?: number;        // Monetary threshold before requiring human approval
  mutuallyExclusiveWith?: string[];   // Separation of Duties: roles that cannot be co-held
}

/**
 * Attenuated CapBAC Authority Token with Temporal Windows
 */
export interface CapBACAuthorityToken {
  tokenId: string;                    // UUID
  issuerActorId: string;              // Must match signer
  issuerKeyId: string;
  subjectActorId: string;             // Grantee actor
  audienceTenantId: string;           // Target tenant
  actionPattern: string;              // e.g. "financial:transfer" or "resources:reserve" or "*"
  constraints: {
    maxAmount?: number;
    resourceIds?: string[];
    allowedCounterparties?: string[];
    stateFootprintScope?: string[];   // Allowed read/write key prefix patterns
  };
  validFrom: string;                  // ISO timestamp
  validUntil: string;                 // ISO timestamp (strict expiration)
  nonce: string;                      // Replay protection nonce
  delegationDepth: number;            // Decremented upon delegation; 0 = non-delegable
  parentTokenId?: string;             // For delegation lineage tracking
  signature: string;                  // Ed25519 signature over RFC 8785 canonical JSON
}

/**
 * Challenge-Response Authentication Handshake
 */
export interface AuthChallenge {
  challengeId: string;
  nonce: string;                      // Cryptographically secure random 32-byte hex
  issuedAt: string;
  expiresAt: string;                  // Max 60 seconds
  audience: string;
}

export interface AuthChallengeResponse {
  challengeId: string;
  actorId: string;
  keyId: string;
  signature: string;                  // Ed25519 signature of nonce + audience
}

export interface TokenVerificationContext {
  amount?: number;
  resourceId?: string;
  counterpartyId?: string;
  footprintKey?: string;
}

export interface TokenVerificationResult {
  isValid: boolean;
  reason?: string;
}

export interface SoDValidationResult {
  isValid: boolean;
  conflicts: string[];
}
