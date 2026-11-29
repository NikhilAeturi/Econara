import { randomBytes, randomUUID } from "node:crypto";
import { CryptographicLedger } from "../crypto/ledger";
import { RuntimeEventBus } from "../runtime/events";
import { signPayload, verifySignature } from "../crypto/keys";
import { keyReplacementMessage } from "../core/signing-message";
import { RoleGraph } from "./role-graph";
import { CapBACAttenuator, CapBACTokenError } from "./capbac";
import {
  ActorIdentity,
  ActorKeyBinding,
  RoleNode,
  CapBACAuthorityToken,
  AuthChallenge,
  AuthChallengeResponse,
  TokenVerificationContext,
  TokenVerificationResult,
  SoDValidationResult,
} from "./types";
import { IdentitySnapshot, IIdentityStorageAdapter } from "./storage-types";
import { EconaraDomainError } from "../kernel/errors";

export class IdentitySubstrateError extends EconaraDomainError {
  constructor(message: string, code = "ERR_IDENTITY_SUBSTRATE", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "IdentitySubstrateError";
  }
}

export class IdentityAuthorityEngine {
  public readonly tenantId: string;
  public readonly roleGraph: RoleGraph;
  protected readonly ledger: CryptographicLedger;
  protected readonly eventBus?: RuntimeEventBus;
  private storageAdapter?: IIdentityStorageAdapter;

  private readonly actors = new Map<string, ActorIdentity>();
  private readonly revokedTokens = new Map<string, { revokedAt: string; actorId: string; reason: string }>();
  private readonly activeChallenges = new Map<string, AuthChallenge>();

  constructor(
    tenantId: string,
    ledger: CryptographicLedger,
    eventBus?: RuntimeEventBus,
    storageAdapter?: IIdentityStorageAdapter
  ) {
    this.tenantId = tenantId;
    this.ledger = ledger;
    this.eventBus = eventBus;
    this.roleGraph = new RoleGraph(tenantId);
    this.storageAdapter = storageAdapter;
  }

  public setStorageAdapter(storageAdapter: IIdentityStorageAdapter): void {
    this.storageAdapter = storageAdapter;
  }

  public getStorageAdapter(): IIdentityStorageAdapter | undefined {
    return this.storageAdapter;
  }

  private async persistSnapshot(): Promise<void> {
    if (!this.storageAdapter) return;
    try {
      await this.storageAdapter.saveSnapshot(this.exportSnapshot());
    } catch (err) {
      console.error(`[IdentityAuthorityEngine] Failed to save identity snapshot:`, err);
    }
  }

  // ── 1. Snapshot Export & Rehydration ──

  public exportSnapshot(): IdentitySnapshot {
    return {
      tenantId: this.tenantId,
      actors: this.listActors(),
      roles: this.roleGraph.getAllRoles(),
      revokedTokens: Array.from(this.revokedTokens.entries()).map(([tokenId, val]) => ({
        tokenId,
        revokedAt: val.revokedAt,
        actorId: val.actorId,
        reason: val.reason,
      })),
      timestamp: new Date().toISOString(),
      version: 1,
    };
  }

  public importSnapshot(snapshot: IdentitySnapshot): void {
    if (!snapshot || snapshot.tenantId !== this.tenantId) {
      throw new IdentitySubstrateError(
        `Cannot import snapshot for tenant '${snapshot?.tenantId}' into '${this.tenantId}'`,
        "ERR_TENANT_MISMATCH"
      );
    }

    this.actors.clear();
    for (const actor of snapshot.actors || []) {
      this.actors.set(actor.actorId, JSON.parse(JSON.stringify(actor)));
    }

    this.roleGraph.clear();
    for (const role of snapshot.roles || []) {
      this.roleGraph.defineRole(role);
    }

    this.revokedTokens.clear();
    for (const revoked of snapshot.revokedTokens || []) {
      this.revokedTokens.set(revoked.tokenId, {
        revokedAt: revoked.revokedAt,
        actorId: revoked.actorId,
        reason: revoked.reason,
      });
    }
  }

  // ── 2. Actor Identity & Key Lifecycle ──

  public registerActor(
    actor: Omit<ActorIdentity, "tenantId" | "createdAt" | "updatedAt" | "keys" | "assignedRoles"> & {
      keys?: ActorKeyBinding[];
      assignedRoles?: string[];
    },
    changedBy?: string,
  ): ActorIdentity {
    if (this.actors.has(actor.actorId)) {
      throw new IdentitySubstrateError(
        `Actor '${actor.actorId}' is already registered in tenant '${this.tenantId}'`,
        "ERR_ACTOR_EXISTS",
        { actorId: actor.actorId }
      );
    }

    const now = new Date().toISOString();
    const newActor: ActorIdentity = {
      ...actor,
      tenantId: this.tenantId,
      assignedRoles: actor.assignedRoles || [],
      keys: actor.keys || [],
      createdAt: now,
      updatedAt: now,
    };

    this.actors.set(actor.actorId, newActor);

    // Durably record to ledger
    this.ledger.append("ACTOR_REGISTERED", {
      actor: newActor,
      changedBy,
      timestamp: now,
    });

    void this.persistSnapshot();

    if (this.eventBus) {
      this.eventBus.emitEvent({
        type: "actor_registered" as any,
        companyId: this.tenantId,
        actorId: newActor.actorId,
        actorName: newActor.name,
        timestamp: now,
      } as any);
    }

    return { ...newActor };
  }

  public updateActor(
    actorId: string,
    updates: Partial<Omit<ActorIdentity, "actorId" | "tenantId" | "offboardedAt">>
  ): ActorIdentity {
    const actor = this.actors.get(actorId);
    if (!actor) {
      throw new IdentitySubstrateError(`Actor '${actorId}' not found`, "ERR_ACTOR_NOT_FOUND", { actorId });
    }
    if (actor.offboardedAt) throw new IdentitySubstrateError("This actor is offboarded.", "ERR_ACTOR_STATE_CONFLICT");

    const now = new Date().toISOString();
    const updated: ActorIdentity = {
      ...actor,
      ...updates,
      actorId,
      tenantId: this.tenantId,
      updatedAt: now,
    };

    this.actors.set(actorId, updated);

    this.ledger.append("ACTOR_UPDATED", {
      actorId,
      updates,
      actor: updated,
      timestamp: now,
    });

    void this.persistSnapshot();

    if (this.eventBus) {
      this.eventBus.emitEvent({
        type: "actor_updated" as any,
        companyId: this.tenantId,
        actorId,
        timestamp: now,
      } as any);
    }

    return { ...updated };
  }

  public removeActor(actorId: string): boolean {
    if (!this.actors.has(actorId)) return false;
    this.actors.delete(actorId);

    this.ledger.append("ACTOR_REMOVED", {
      actorId,
      timestamp: new Date().toISOString(),
    });

    void this.persistSnapshot();
    return true;
  }

  public getActor(actorId: string): ActorIdentity | undefined {
    const a = this.actors.get(actorId);
    return a ? JSON.parse(JSON.stringify(a)) : undefined;
  }

  public isOffboarded(actorId: string): boolean {
    return Boolean(this.actors.get(actorId)?.offboardedAt);
  }

  /** Applies a durable account offboarding event to the identity graph. */
  public applyOffboarding(actorId: string, offboardedAt: string): void {
    const actor = this.actors.get(actorId);
    if (!actor) return;
    actor.offboardedAt = offboardedAt;
    actor.updatedAt = offboardedAt;
    actor.assignedRoles = [];
    for (const key of actor.keys) {
      if (key.state !== "active") continue;
      key.state = "revoked";
      key.revokedAt = offboardedAt;
      key.revocationReason = "Account offboarded";
    }
  }

  public listActors(): ActorIdentity[] {
    return Array.from(this.actors.values()).map((a) => JSON.parse(JSON.stringify(a)));
  }

  public bindKey(
    actorId: string,
    key: Omit<ActorKeyBinding, "state">
  ): ActorKeyBinding {
    const actor = this.actors.get(actorId);
    if (!actor) {
      throw new IdentitySubstrateError(
        `Cannot bind key: Actor '${actorId}' not found`,
        "ERR_ACTOR_NOT_FOUND",
        { actorId }
      );
    }
    if (actor.offboardedAt) throw new IdentitySubstrateError("This actor is offboarded.", "ERR_ACTOR_STATE_CONFLICT");

    if (actor.keys.some((k) => k.keyId === key.keyId)) {
      throw new IdentitySubstrateError(
        `Key '${key.keyId}' already bound to actor '${actorId}'`,
        "ERR_KEY_EXISTS",
        { keyId: key.keyId }
      );
    }

    const newKey: ActorKeyBinding = {
      ...key,
      state: "active",
    };

    actor.keys.push(newKey);
    actor.updatedAt = new Date().toISOString();

    this.ledger.append("IDENTITY_KEY_BOUND", {
      actorId,
      keyId: newKey.keyId,
      publicKeyHex: newKey.publicKeyHex,
      purpose: newKey.purpose,
      boundAt: actor.updatedAt,
    });

    void this.persistSnapshot();

    return { ...newKey };
  }

  public revokeKey(actorId: string, keyId: string, reason: string): void {
    const actor = this.actors.get(actorId);
    if (!actor) {
      throw new IdentitySubstrateError(`Actor '${actorId}' not found`, "ERR_ACTOR_NOT_FOUND");
    }

    const key = actor.keys.find((k) => k.keyId === keyId);
    if (!key) {
      throw new IdentitySubstrateError(`Key '${keyId}' not bound to actor '${actorId}'`, "ERR_KEY_NOT_FOUND");
    }

    key.state = "revoked";
    key.revokedAt = new Date().toISOString();
    key.revocationReason = reason;
    actor.updatedAt = key.revokedAt;

    this.ledger.append("IDENTITY_KEY_REVOKED", {
      actorId,
      keyId,
      reason,
      revokedAt: key.revokedAt,
    });

    void this.persistSnapshot();
  }

  public rotateKey(actorId: string, oldKeyId: string, newKey: Omit<ActorKeyBinding, "state">): ActorKeyBinding {
    this.revokeKey(actorId, oldKeyId, `Rotated to key ${newKey.keyId}`);
    return this.bindKey(actorId, newKey);
  }

  public async replaceCommitmentKey(actorId: string, retiredKeyId: string, publicKeyHex: string, proof: string) {
    if (!verifySignature(keyReplacementMessage(this.tenantId, actorId, retiredKeyId, publicKeyHex), proof, publicKeyHex)) {
      throw new IdentitySubstrateError("Invalid proof of signing key control.", "ERR_KEY_PROOF_INVALID");
    }
    const actor = this.actors.get(actorId);
    const retired = actor?.keys.find(({ keyId, purpose }) => keyId === retiredKeyId && purpose === "signing" && keyId.startsWith("commitment-"));
    if (!actor || !retired) throw new IdentitySubstrateError("Signing key not found.", "ERR_KEY_NOT_FOUND");
    const keyId = `commitment-${publicKeyHex}`;
    const existing = actor.keys.find((key) => key.keyId === keyId);
    if (retired.replacedByKeyId === keyId && existing?.state === "active") return { ...existing };
    if (retired.state !== "active" || keyId === retiredKeyId || (existing && existing.state !== "active")) {
      throw new IdentitySubstrateError("Select an active key and a different replacement.", "ERR_KEY_STATE_CONFLICT");
    }

    const replacedAt = new Date().toISOString();
    const key: ActorKeyBinding = existing ?? { keyId, publicKeyHex, purpose: "signing", state: "active", validFrom: replacedAt };
    const event = { companyId: this.tenantId, actorId, retiredKeyId, key, proof, replacedAt };
    await this.ledger.appendDurable("CORE_SIGNING_KEY_REPLACED", event);
    this.restoreCommitmentKeyReplacement(event);
    void this.persistSnapshot();
    return { ...key };
  }

  public restoreCommitmentKeyReplacement(event: { actorId: string; retiredKeyId: string; key: ActorKeyBinding; replacedAt: string; proof: string }) {
    const { actorId, retiredKeyId, key, replacedAt, proof } = event;
    const actor = this.actors.get(actorId);
    const retired = actor?.keys.find(({ keyId }) => keyId === retiredKeyId);
    if (!actor || !retired || retiredKeyId === key.keyId || key.keyId !== `commitment-${key.publicKeyHex}` ||
        !verifySignature(keyReplacementMessage(this.tenantId, actorId, retiredKeyId, key.publicKeyHex), proof, key.publicKeyHex)) {
      throw new Error("Invalid signing key replacement in the ledger.");
    }
    retired.state = "revoked";
    retired.revokedAt = replacedAt;
    retired.revocationReason = "Replaced after device loss";
    retired.replacedByKeyId = key.keyId;
    if (!actor.keys.some(({ keyId }) => keyId === key.keyId)) actor.keys.push({ ...key });
    actor.updatedAt = replacedAt;
  }

  public getKey(actorId: string, keyId: string): ActorKeyBinding | undefined {
    const actor = this.actors.get(actorId);
    return actor?.keys.find((k) => k.keyId === keyId);
  }

  // ── 3. Hierarchical Role DAG & Permissions ──

  public defineRole(role: Omit<RoleNode, "tenantId">): RoleNode {
    const defined = this.roleGraph.defineRole({
      ...role,
      tenantId: this.tenantId,
    });

    this.ledger.append("ROLE_DEFINED", {
      role: defined,
      timestamp: new Date().toISOString(),
    });

    void this.persistSnapshot();

    return defined;
  }

  public assignRole(actorId: string, roleId: string, changedBy?: string): void {
    const actor = this.actors.get(actorId);
    if (!actor) {
      throw new IdentitySubstrateError(`Actor '${actorId}' not found`, "ERR_ACTOR_NOT_FOUND");
    }
    if (actor.offboardedAt) throw new IdentitySubstrateError("This actor is offboarded.", "ERR_ACTOR_STATE_CONFLICT");

    const role = this.roleGraph.getRole(roleId);
    if (!role) {
      throw new IdentitySubstrateError(`Role '${roleId}' does not exist in tenant '${this.tenantId}'`, "ERR_ROLE_NOT_FOUND");
    }

    if (!actor.assignedRoles.includes(roleId)) {
      actor.assignedRoles.push(roleId);
      actor.updatedAt = new Date().toISOString();

      this.ledger.append("ROLE_ASSIGNED", {
        actorId,
        roleId,
        changedBy,
        assignedAt: actor.updatedAt,
      });

      void this.persistSnapshot();
    }
  }

  public removeRole(actorId: string, roleId: string, changedBy?: string): void {
    const actor = this.actors.get(actorId);
    if (!actor) return;
    const initialLen = actor.assignedRoles.length;
    actor.assignedRoles = actor.assignedRoles.filter((r) => r !== roleId);
    if (actor.assignedRoles.length !== initialLen) {
      actor.updatedAt = new Date().toISOString();

      this.ledger.append("ROLE_REMOVED", {
        actorId,
        roleId,
        changedBy,
        removedAt: actor.updatedAt,
      });

      void this.persistSnapshot();
    }
  }

  public resolveEffectiveRoles(actorId: string): Set<string> {
    const actor = this.actors.get(actorId);
    if (!actor || actor.offboardedAt) return new Set();
    return this.roleGraph.resolveEffectiveRoles(actor.assignedRoles);
  }

  public isActionPermitted(actorId: string, actionName: string): boolean {
    const actor = this.actors.get(actorId);
    if (!actor || actor.offboardedAt) return false;
    return this.roleGraph.isActionPermitted(actor.assignedRoles, actionName);
  }

  public getMaxAutonomousLimit(actorId: string): number | undefined {
    const actor = this.actors.get(actorId);
    if (!actor) return undefined;
    return this.roleGraph.getMaxAutonomousLimit(actor.assignedRoles);
  }

  public validateSeparationOfDuties(actorId: string): SoDValidationResult {
    const actor = this.actors.get(actorId);
    if (!actor) return { isValid: true, conflicts: [] };
    return this.roleGraph.validateSeparationOfDuties(actor.assignedRoles);
  }

  // ── 4. CapBAC Issuance, Verification & Attenuation ──

  public issueCapBACToken(
    issuerPrivateKeyHex: string,
    params: Omit<CapBACAuthorityToken, "tokenId" | "nonce" | "signature">
  ): CapBACAuthorityToken {
    const issuer = this.actors.get(params.issuerActorId);
    if (!issuer) {
      throw new IdentitySubstrateError(`Issuer actor '${params.issuerActorId}' not found`, "ERR_ISSUER_NOT_FOUND");
    }
    if (issuer.offboardedAt || this.isOffboarded(params.subjectActorId)) {
      throw new IdentitySubstrateError("This actor is offboarded.", "ERR_ACTOR_STATE_CONFLICT");
    }

    const key = issuer.keys.find((k) => k.keyId === params.issuerKeyId);
    if (!key || key.state !== "active") {
      throw new IdentitySubstrateError(
        `Key '${params.issuerKeyId}' not found or not active for issuer '${params.issuerActorId}'`,
        "ERR_KEY_INACTIVE"
      );
    }

    return CapBACAttenuator.mintToken(issuerPrivateKeyHex, params);
  }

  public verifyCapBACToken(
    token: CapBACAuthorityToken,
    requiredAction: string,
    context?: TokenVerificationContext
  ): TokenVerificationResult {
    const issuer = this.actors.get(token.issuerActorId);
    if (!issuer) {
      return { isValid: false, reason: `Issuer actor '${token.issuerActorId}' not found in registry` };
    }
    if (issuer.offboardedAt || this.isOffboarded(token.subjectActorId)) {
      return { isValid: false, reason: "The issuer or subject is offboarded." };
    }

    const key = issuer.keys.find((k) => k.keyId === token.issuerKeyId);
    if (!key) {
      return { isValid: false, reason: `Key '${token.issuerKeyId}' not found for issuer '${token.issuerActorId}'` };
    }

    if (key.state !== "active") {
      return { isValid: false, reason: `Issuer key '${token.issuerKeyId}' is ${key.state}` };
    }

    return CapBACAttenuator.verifyToken(
      token,
      key.publicKeyHex,
      requiredAction,
      context,
      (id) => this.isTokenRevoked(id)
    );
  }

  public delegateCapBACToken(
    delegatorPrivateKeyHex: string,
    parentToken: CapBACAuthorityToken,
    delegateeActorId: string,
    attenuatedConstraints: CapBACAuthorityToken["constraints"],
    shorterValidUntil?: string,
    issuerKeyId?: string
  ): CapBACAuthorityToken {
    return CapBACAttenuator.delegateToken(
      delegatorPrivateKeyHex,
      parentToken,
      delegateeActorId,
      attenuatedConstraints,
      shorterValidUntil,
      issuerKeyId
    );
  }

  public revokeToken(tokenId: string, actorId: string, reason: string): void {
    const now = new Date().toISOString();
    this.revokedTokens.set(tokenId, { revokedAt: now, actorId, reason });

    this.ledger.append("CAPBAC_REVOKED", {
      tokenId,
      revokedBy: actorId,
      reason,
      revokedAt: now,
    });

    void this.persistSnapshot();
  }

  public isTokenRevoked(tokenId: string): boolean {
    return this.revokedTokens.has(tokenId);
  }

  // ── 5. Challenge-Response Authentication ──

  public createChallenge(audience: string): AuthChallenge {
    const challengeId = `chal-${randomUUID()}`;
    const nonce = randomBytes(32).toString("hex");
    const now = Date.now();
    const challenge: AuthChallenge = {
      challengeId,
      nonce,
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 60000).toISOString(),
      audience,
    };

    this.activeChallenges.set(challengeId, challenge);
    return challenge;
  }

  public verifyChallenge(
    challenge: AuthChallenge,
    response: AuthChallengeResponse
  ): boolean {
    if (challenge.challengeId !== response.challengeId) return false;

    if (!this.activeChallenges.has(challenge.challengeId)) {
      return false;
    }

    if (Date.now() > Date.parse(challenge.expiresAt)) {
      this.activeChallenges.delete(challenge.challengeId);
      return false;
    }

    const actor = this.actors.get(response.actorId);
    if (!actor || actor.offboardedAt) return false;

    const key = actor.keys.find((k) => k.keyId === response.keyId);
    if (!key || key.state !== "active") return false;

    const challengePayload = {
      nonce: challenge.nonce,
      audience: challenge.audience,
    };

    try {
      const isValid = verifySignature(challengePayload, response.signature, key.publicKeyHex);
      if (isValid) {
        this.activeChallenges.delete(challenge.challengeId);
      }
      return isValid;
    } catch {
      return false;
    }
  }
}

export { IdentityAuthorityEngine as IdentityAuthoritySubstrate };
