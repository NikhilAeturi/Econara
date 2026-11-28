import { randomUUID } from "node:crypto";
import { CapBACAuthorityToken, TokenVerificationContext, TokenVerificationResult } from "./types";
import { signPayload, verifySignature } from "../crypto/keys";
import { canonicalJson } from "../crypto/hasher";
import { RoleGraph } from "./role-graph";
import { EconaraDomainError } from "../kernel/errors";

export class CapBACTokenError extends EconaraDomainError {
  constructor(message: string, code = "ERR_CAPBAC_TOKEN", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "CapBACTokenError";
  }
}

export class CapBACAttenuator {
  /**
   * Mints and signs a fresh root CapBAC authority token.
   */
  public static mintToken(
    issuerPrivateKeyHex: string,
    params: Omit<CapBACAuthorityToken, "tokenId" | "nonce" | "signature">
  ): CapBACAuthorityToken {
    const tokenId = `cap-${randomUUID()}`;
    const nonce = `nonce-${randomUUID()}`;

    const tokenPayload = {
      tokenId,
      issuerActorId: params.issuerActorId,
      issuerKeyId: params.issuerKeyId,
      subjectActorId: params.subjectActorId,
      audienceTenantId: params.audienceTenantId,
      actionPattern: params.actionPattern,
      constraints: params.constraints || {},
      validFrom: params.validFrom,
      validUntil: params.validUntil,
      nonce,
      delegationDepth: params.delegationDepth ?? 0,
      parentTokenId: params.parentTokenId,
    };

    const signature = signPayload(tokenPayload, issuerPrivateKeyHex);

    return {
      ...tokenPayload,
      signature,
    };
  }

  /**
   * Delegates and attenuates an existing token to a new subject actor.
   * Mathematically guarantees that child tokens cannot expand permissions.
   */
  public static delegateToken(
    delegatorPrivateKeyHex: string,
    parentToken: CapBACAuthorityToken,
    delegateeActorId: string,
    attenuatedConstraints: CapBACAuthorityToken["constraints"],
    shorterValidUntil?: string,
    issuerKeyId?: string
  ): CapBACAuthorityToken {
    if (parentToken.delegationDepth <= 0) {
      throw new CapBACTokenError(
        `Token '${parentToken.tokenId}' has delegationDepth 0 and cannot be delegated`,
        "ERR_NON_DELEGABLE_TOKEN",
        { tokenId: parentToken.tokenId }
      );
    }

    const now = Date.now();
    const parentUntil = Date.parse(parentToken.validUntil);
    const requestedUntil = shorterValidUntil ? Date.parse(shorterValidUntil) : parentUntil;

    if (isNaN(requestedUntil)) {
      throw new CapBACTokenError("Invalid validUntil timestamp format", "ERR_INVALID_TIMESTAMP");
    }

    // Attenuation rule 1: validUntil cannot exceed parent's validUntil
    if (requestedUntil > parentUntil) {
      throw new CapBACTokenError(
        `Attenuated expiration (${shorterValidUntil}) exceeds parent expiration (${parentToken.validUntil})`,
        "ERR_UNAUTHORIZED_EXPANSION",
        { parentUntil: parentToken.validUntil, requestedUntil: shorterValidUntil }
      );
    }

    // Attenuation rule 2: maxAmount cannot exceed parent's maxAmount
    if (parentToken.constraints.maxAmount !== undefined) {
      if (
        attenuatedConstraints.maxAmount === undefined ||
        attenuatedConstraints.maxAmount > parentToken.constraints.maxAmount
      ) {
        throw new CapBACTokenError(
          `Attenuated maxAmount (${attenuatedConstraints.maxAmount}) cannot exceed parent limit (${parentToken.constraints.maxAmount})`,
          "ERR_UNAUTHORIZED_EXPANSION"
        );
      }
    }

    // Attenuation rule 3: resourceIds must be a subset of parent resourceIds
    if (parentToken.constraints.resourceIds && parentToken.constraints.resourceIds.length > 0) {
      if (!attenuatedConstraints.resourceIds || attenuatedConstraints.resourceIds.length === 0) {
        throw new CapBACTokenError(
          "Attenuated token cannot remove parent resourceIds restriction",
          "ERR_UNAUTHORIZED_EXPANSION"
        );
      }
      for (const resId of attenuatedConstraints.resourceIds) {
        if (!parentToken.constraints.resourceIds.includes(resId)) {
          throw new CapBACTokenError(
            `Resource '${resId}' is not permitted by parent token resource restrictions`,
            "ERR_UNAUTHORIZED_EXPANSION"
          );
        }
      }
    }

    // Attenuation rule 4: allowedCounterparties must be a subset of parent counterparties
    if (parentToken.constraints.allowedCounterparties && parentToken.constraints.allowedCounterparties.length > 0) {
      if (!attenuatedConstraints.allowedCounterparties || attenuatedConstraints.allowedCounterparties.length === 0) {
        throw new CapBACTokenError(
          "Attenuated token cannot remove parent allowedCounterparties restriction",
          "ERR_UNAUTHORIZED_EXPANSION"
        );
      }
      for (const cp of attenuatedConstraints.allowedCounterparties) {
        if (!parentToken.constraints.allowedCounterparties.includes(cp)) {
          throw new CapBACTokenError(
            `Counterparty '${cp}' is not permitted by parent token restrictions`,
            "ERR_UNAUTHORIZED_EXPANSION"
          );
        }
      }
    }

    const tokenId = `cap-${randomUUID()}`;
    const nonce = `nonce-${randomUUID()}`;
    const validFrom = new Date(now).toISOString();
    const validUntil = new Date(requestedUntil).toISOString();

    const childPayload = {
      tokenId,
      issuerActorId: parentToken.subjectActorId, // Delegator becomes the issuer of child token
      issuerKeyId: issuerKeyId || parentToken.issuerKeyId,
      subjectActorId: delegateeActorId,
      audienceTenantId: parentToken.audienceTenantId,
      actionPattern: parentToken.actionPattern,
      constraints: {
        ...parentToken.constraints,
        ...attenuatedConstraints,
      },
      validFrom,
      validUntil,
      nonce,
      delegationDepth: parentToken.delegationDepth - 1,
      parentTokenId: parentToken.tokenId,
    };

    const signature = signPayload(childPayload, delegatorPrivateKeyHex);

    return {
      ...childPayload,
      signature,
    };
  }

  /**
   * Verifies an attenuated CapBAC token cryptographically and structurally.
   */
  public static verifyToken(
    token: CapBACAuthorityToken,
    issuerPublicKeyHex: string,
    requiredAction: string,
    context?: TokenVerificationContext,
    isRevokedFn?: (tokenId: string) => boolean,
    clockDriftSeconds = 300
  ): TokenVerificationResult {
    // 1. Revocation Check (O(1))
    if (isRevokedFn && isRevokedFn(token.tokenId)) {
      return { isValid: false, reason: `Token '${token.tokenId}' has been revoked` };
    }

    if (token.parentTokenId && isRevokedFn && isRevokedFn(token.parentTokenId)) {
      return { isValid: false, reason: `Parent token '${token.parentTokenId}' in lineage has been revoked` };
    }

    // 2. Cryptographic Ed25519 Signature Verification over RFC 8785 Canonical JSON
    const payloadWithoutSignature = {
      tokenId: token.tokenId,
      issuerActorId: token.issuerActorId,
      issuerKeyId: token.issuerKeyId,
      subjectActorId: token.subjectActorId,
      audienceTenantId: token.audienceTenantId,
      actionPattern: token.actionPattern,
      constraints: token.constraints,
      validFrom: token.validFrom,
      validUntil: token.validUntil,
      nonce: token.nonce,
      delegationDepth: token.delegationDepth,
      parentTokenId: token.parentTokenId,
    };

    try {
      const isSigValid = verifySignature(
        payloadWithoutSignature,
        token.signature,
        issuerPublicKeyHex
      );
      if (!isSigValid) {
        return { isValid: false, reason: "Ed25519 signature verification failed on CapBAC token" };
      }
    } catch (err: any) {
      return { isValid: false, reason: `Cryptographic error during token signature verification: ${err.message}` };
    }

    // 3. Temporal Validity Window Check
    const now = Date.now();
    const validFrom = Date.parse(token.validFrom);
    const validUntil = Date.parse(token.validUntil);
    const driftMs = clockDriftSeconds * 1000;

    if (now < validFrom - driftMs) {
      return { isValid: false, reason: `Token is not yet valid (validFrom: ${token.validFrom})` };
    }

    if (now > validUntil + driftMs) {
      return { isValid: false, reason: `Token has expired (validUntil: ${token.validUntil})` };
    }

    // 4. Action Pattern Matching
    if (!RoleGraph.matchesAction(token.actionPattern, requiredAction)) {
      return {
        isValid: false,
        reason: `Action '${requiredAction}' does not match permitted pattern '${token.actionPattern}'`,
      };
    }

    // 5. Context Constraints Validation
    if (context) {
      if (
        context.amount !== undefined &&
        token.constraints.maxAmount !== undefined &&
        context.amount > token.constraints.maxAmount
      ) {
        return {
          isValid: false,
          reason: `Requested amount (${context.amount}) exceeds token maxAmount (${token.constraints.maxAmount})`,
        };
      }

      if (
        context.resourceId &&
        token.constraints.resourceIds &&
        token.constraints.resourceIds.length > 0 &&
        !token.constraints.resourceIds.includes(context.resourceId)
      ) {
        return {
          isValid: false,
          reason: `Resource '${context.resourceId}' not allowed by token resource constraints`,
        };
      }

      if (
        context.counterpartyId &&
        token.constraints.allowedCounterparties &&
        token.constraints.allowedCounterparties.length > 0 &&
        !token.constraints.allowedCounterparties.includes(context.counterpartyId)
      ) {
        return {
          isValid: false,
          reason: `Counterparty '${context.counterpartyId}' not allowed by token constraints`,
        };
      }

      if (
        context.footprintKey &&
        token.constraints.stateFootprintScope &&
        token.constraints.stateFootprintScope.length > 0
      ) {
        const matchesScope = token.constraints.stateFootprintScope.some((prefix) =>
          context.footprintKey!.startsWith(prefix)
        );
        if (!matchesScope) {
          return {
            isValid: false,
            reason: `Footprint key '${context.footprintKey}' is outside token stateFootprintScope`,
          };
        }
      }
    }

    return { isValid: true };
  }
}
