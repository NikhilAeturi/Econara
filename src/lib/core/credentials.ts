import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { ActorSession } from "../api/actor-session";
import type { CryptographicLedger, LedgerEntry } from "../crypto/ledger";
import { CoreError } from "./authority";

interface ActorCredential {
  id: string;
  actorId: string;
  label: string;
  digest: string;
  issuedAt: string;
  expiresAt: string;
  revokedAt?: string;
  rotatedFrom?: string;
  replacedBy?: string;
}

export type InvitationPurpose = "onboard" | "recover";
interface ActorInvitation {
  id: string;
  actorId: string;
  purpose: InvitationPurpose;
  digest: string;
  issuedAt: string;
  expiresAt: string;
  redeemedAt?: string;
  revokedAt?: string;
}

const day = 86_400_000;

function digest(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export class ActorCredentialRegistry {
  private readonly credentials = new Map<string, ActorCredential>();
  private readonly invitations = new Map<string, ActorInvitation>();
  private readonly offboarded = new Map<string, string>();
  private readonly signedOut = new Map<string, number>();
  private pending: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly companyId: string, private readonly ledger: CryptographicLedger,
    private readonly onOffboard?: (actorId: string, at: string) => void,
  ) {}

  public clear(): void {
    this.credentials.clear();
    this.invitations.clear();
    this.offboarded.clear();
    this.signedOut.clear();
  }

  public replay({ type, payload }: LedgerEntry): void {
    if (type === "ACTOR_CREDENTIAL_ISSUED" || type === "ACTOR_CREDENTIAL_ROTATED" || type === "ACTOR_INVITATION_REDEEMED") {
      const credential = payload.credential as ActorCredential;
      this.credentials.set(credential.id, { ...credential });
      if (type === "ACTOR_CREDENTIAL_ROTATED") {
        const previous = this.credentials.get(String(payload.credentialId));
        if (previous) {
          previous.revokedAt = String(payload.rotatedAt);
          previous.replacedBy = credential.id;
        }
      } else if (type === "ACTOR_INVITATION_REDEEMED") {
        const invitation = this.invitations.get(String(payload.inviteId));
        if (invitation) invitation.redeemedAt = String(payload.redeemedAt);
      }
    } else if (type === "ACTOR_CREDENTIAL_REVOKED") {
      const credential = this.credentials.get(String(payload.credentialId));
      if (credential) credential.revokedAt = String(payload.revokedAt);
    } else if (type === "ACTOR_INVITATION_ISSUED") {
      const invitation = payload.invite as ActorInvitation;
      this.revokeInvitations(invitation.actorId, invitation.issuedAt);
      if (invitation.purpose === "recover") this.revokeCredentials(invitation.actorId, invitation.issuedAt);
      this.invitations.set(invitation.id, { ...invitation });
    } else if (type === "ACTOR_INVITATION_REVOKED") {
      const invitation = this.invitations.get(String(payload.inviteId));
      if (invitation) invitation.revokedAt = String(payload.revokedAt);
    } else if (type === "ACTOR_OFFBOARDED") {
      const actorId = String(payload.actorId);
      const offboardedAt = String(payload.offboardedAt);
      this.offboarded.set(actorId, offboardedAt);
      this.revokeInvitations(actorId, offboardedAt);
      this.revokeCredentials(actorId, offboardedAt);
      this.onOffboard?.(actorId, offboardedAt);
    } else if (type === "ACTOR_SESSION_SIGNED_OUT" && Number(payload.expiresAt) > Date.now()) {
      this.signedOut.set(String(payload.sessionId), Number(payload.expiresAt));
    }
  }

  public list() {
    return Array.from(this.credentials.values(), ({ digest: _, ...credential }) => credential);
  }

  public listInvitations() {
    return Array.from(this.invitations.values(), ({ digest: _, ...invitation }) => invitation);
  }

  public offboardedAt(actorId: string): string | undefined {
    return this.offboarded.get(actorId);
  }

  private requireActiveActor(actorId: string) {
    if (this.offboardedAt(actorId)) throw new CoreError("This identity has been offboarded.", 409);
  }

  private revokeCredentials(actorId: string, at: string) {
    for (const credential of this.credentials.values()) {
      if (credential.actorId === actorId) credential.revokedAt ??= at;
    }
  }

  private revokeInvitations(actorId: string, at: string) {
    for (const invitation of this.invitations.values()) {
      if (invitation.actorId === actorId && !invitation.redeemedAt) invitation.revokedAt ??= at;
    }
  }

  private mutate<T>(change: () => Promise<T>): Promise<T> {
    const result = this.pending.then(change);
    this.pending = result.catch(() => undefined);
    return result;
  }

  private async record(type: string, payload: Record<string, unknown>) {
    this.replay(await this.ledger.appendDurable(type, { companyId: this.companyId, ...payload }));
  }

  private newCredential(actorId: string, label: string, rotatedFrom?: string) {
    const secret = randomBytes(32).toString("base64url");
    const issuedAt = new Date().toISOString();
    const credential: ActorCredential = {
      id: randomBytes(16).toString("hex"),
      actorId, label, issuedAt, digest: digest(secret),
      expiresAt: new Date(Date.parse(issuedAt) + 90 * day).toISOString(), rotatedFrom,
    };
    const { digest: _, ...stored } = credential;
    return { credential, result: { credential: stored, key: `eca1.${this.companyId}.${credential.id}.${secret}` } };
  }

  public issue(actorId: string, label: string, issuedBy: string) {
    return this.mutate(async () => {
      this.requireActiveActor(actorId);
      const { credential, result } = this.newCredential(actorId, label);
      await this.record("ACTOR_CREDENTIAL_ISSUED", { credential, actorId, credentialId: credential.id, issuedBy });
      return result;
    });
  }

  public rotate<T = undefined>(credentialId: string, rotatedBy: string, prepare?: (credential: Omit<ActorCredential, "digest">) => Promise<T>) {
    return this.mutate(async () => {
      const previous = this.active(credentialId);
      if (!previous) throw new CoreError("This access key is no longer active.", 409);
      const { actorId, label } = previous;
      const { credential, result } = this.newCredential(actorId, label, credentialId);
      const prepared = await prepare?.(result.credential);
      await this.record("ACTOR_CREDENTIAL_ROTATED", {
        actorId, credentialId, replacementId: credential.id, credential, rotatedBy, rotatedAt: credential.issuedAt,
      });
      return { ...result, rotatedCredentialId: credentialId, prepared };
    });
  }

  public revoke(credentialId: string, revokedBy: string): Promise<void> {
    return this.mutate(async () => {
      const credential = this.credentials.get(credentialId);
      if (!credential || credential.revokedAt) return;
      await this.record("ACTOR_CREDENTIAL_REVOKED", {
        credentialId, actorId: credential.actorId, revokedBy, revokedAt: new Date().toISOString(),
      });
    });
  }

  public invite(actorId: string, issuedBy: string, purpose: InvitationPurpose) {
    return this.mutate(async () => {
      this.requireActiveActor(actorId);
      const secret = randomBytes(32).toString("base64url");
      const issuedAt = new Date().toISOString();
      const invite: ActorInvitation = {
        id: randomBytes(16).toString("hex"), actorId, purpose, digest: digest(secret),
        issuedAt, expiresAt: new Date(Date.parse(issuedAt) + day).toISOString(),
      };
      await this.record("ACTOR_INVITATION_ISSUED", { actorId, inviteId: invite.id, invite, purpose, issuedBy });
      const { digest: _, ...publicInvite } = invite;
      return { invite: publicInvite, token: `eci1.${this.companyId}.${invite.id}.${secret}` };
    });
  }

  public revokeInvitation(inviteId: string, revokedBy: string): Promise<void> {
    return this.mutate(async () => {
      const invite = this.invitations.get(inviteId);
      if (!invite) throw new CoreError("Invitation not found.", 404);
      if (invite.revokedAt || invite.redeemedAt) return;
      await this.record("ACTOR_INVITATION_REVOKED", { inviteId, actorId: invite.actorId, revokedBy, revokedAt: new Date().toISOString() });
    });
  }

  public redeem<T>(inviteId: string, secret: string, prepare: (credential: Omit<ActorCredential, "digest">) => Promise<T>) {
    return this.mutate(async () => {
      const invite = this.invitations.get(inviteId);
      if (!invite || invite.revokedAt || invite.redeemedAt || Date.parse(invite.expiresAt) <= Date.now() ||
          this.offboardedAt(invite.actorId) || !timingSafeEqual(Buffer.from(invite.digest, "hex"), Buffer.from(digest(secret), "hex"))) {
        throw new CoreError("This invitation is no longer available. Ask your administrator for a new link.", 401);
      }
      const { credential, result } = this.newCredential(invite.actorId, "Personal access");
      const prepared = await prepare(result.credential);
      await this.record("ACTOR_INVITATION_REDEEMED", {
        inviteId, actorId: invite.actorId, credentialId: credential.id, credential, purpose: invite.purpose, redeemedAt: credential.issuedAt,
      });
      return { ...result, prepared };
    });
  }

  public offboard(actorId: string, offboardedBy: string): Promise<void> {
    return this.mutate(async () => {
      if (this.offboardedAt(actorId)) return;
      await this.record("ACTOR_OFFBOARDED", { actorId, offboardedBy, offboardedAt: new Date().toISOString() });
    });
  }

  public active(credentialId: string): ActorCredential | undefined {
    const credential = this.credentials.get(credentialId);
    if (credential && !credential.revokedAt && !this.offboardedAt(credential.actorId) && Date.parse(credential.expiresAt) > Date.now()) return credential;
  }

  public authenticate(credentialId: string, secret: string): ActorCredential | undefined {
    const credential = this.active(credentialId);
    if (credential && timingSafeEqual(Buffer.from(credential.digest, "hex"), Buffer.from(digest(secret), "hex"))) {
      return credential;
    }
  }

  public authenticateSession(session: ActorSession): ActorCredential | undefined {
    if ((this.signedOut.get(session.sessionId) ?? 0) > Date.now()) return;
    return this.active(session.credentialId);
  }

  public async signOut(session: ActorSession): Promise<void> {
    if (this.signedOut.has(session.sessionId)) return;
    const now = Date.now();
    for (const [id, expiry] of this.signedOut) if (expiry <= now) this.signedOut.delete(id);
    const entry = await this.ledger.appendDurable("ACTOR_SESSION_SIGNED_OUT", {
      sessionId: session.sessionId, expiresAt: session.expiresAt, credentialId: session.credentialId,
    });
    this.replay(entry);
  }
}
