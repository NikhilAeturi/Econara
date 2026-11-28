import { ActorIdentity, RoleNode, ActorKeyBinding } from "../identity/types";

/**
 * Serialized Identity Snapshot for fast durable checkpointing & rehydration.
 */
export interface IdentitySnapshot {
  tenantId: string;
  actors: ActorIdentity[];
  roles: RoleNode[];
  revokedTokens: Array<{ tokenId: string; revokedAt: string; actorId: string; reason: string }>;
  timestamp: string;
  version?: number;
}

/**
 * Pluggable Storage Adapter for Actor Identities, Roles, and Key Bindings.
 */
export interface IIdentityStorageAdapter {
  init(): Promise<void>;
  saveSnapshot(snapshot: IdentitySnapshot): Promise<void>;
  loadSnapshot(): Promise<IdentitySnapshot | null>;
  appendActor?(actor: ActorIdentity): Promise<void>;
  appendRole?(role: RoleNode): Promise<void>;
  appendKeyBinding?(actorId: string, key: ActorKeyBinding): Promise<void>;
  appendKeyRevocation?(actorId: string, keyId: string, reason: string): Promise<void>;
  appendRoleAssignment?(actorId: string, roleId: string): Promise<void>;
  appendTokenRevocation?(tokenId: string, actorId: string, reason: string): Promise<void>;
  close(): Promise<void>;
}
