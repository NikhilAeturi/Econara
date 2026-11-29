import { buildStatePath } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { CapBACAuthorityToken } from "../identity/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { can, CoreError, type Principal } from "./authority";

export function scopedTokens(runtime: ManagedCompanyRuntime, scope: HierarchyScope) {
  const tokens = new Map<string, CapBACAuthorityToken>();
  for (const { payload } of runtime.ledger.getEntries({ types: ["CORE_DELEGATION_ISSUED"] })) {
    const token = payload.token as CapBACAuthorityToken;
    if (token.constraints.stateFootprintScope?.[0] === buildStatePath(scope)) tokens.set(token.tokenId, token);
  }
  return tokens;
}

export function actorInScope(runtime: ManagedCompanyRuntime, actorId: string, scope: HierarchyScope, action: string) {
  const actor = runtime.identity.getActor(actorId);
  if (!actor || actor.offboardedAt) return false;
  const principal: Principal = { companyId: runtime.companyId, actorId, name: actor.name, roles: actor.assignedRoles,
    category: actor.category, operator: false };
  return can(runtime, principal, action, scope);
}

/** Revalidate every issuer, signature, permission and attenuation bound at time of use. */
export function validDelegation(runtime: ManagedCompanyRuntime, scope: HierarchyScope, tokens: Map<string, CapBACAuthorityToken>,
  token: CapBACAuthorityToken, subject: string, resourceId: string, amount: number): boolean {
  const now = Date.now();
  const seen = new Set<string>();
  let current = token;
  if (current.subjectActorId !== subject) return false;
  for (;;) {
    const { constraints, issuerActorId, subjectActorId, issuerKeyId } = current;
    const key = runtime.identity.getActor(issuerActorId)?.keys.find(item => item.keyId === issuerKeyId);
    if (seen.has(current.tokenId) || seen.size > 5 || current.audienceTenantId !== scope.companyId ||
        !actorInScope(runtime, subjectActorId, scope, "core:view") || !actorInScope(runtime, issuerActorId, scope, "core:view") ||
        !key || key.purpose !== "signing" || Date.parse(key.validFrom) > now || (key.validUntil && Date.parse(key.validUntil) <= now) ||
        current.actionPattern !== "core:request" || constraints.stateFootprintScope?.length !== 1 ||
        constraints.stateFootprintScope[0] !== buildStatePath(scope) || constraints.resourceIds?.length !== 1 ||
        constraints.resourceIds[0] !== resourceId || !constraints.maxAmount || amount > constraints.maxAmount ||
        Date.parse(current.validFrom) > now || Date.parse(current.validUntil) <= now ||
        !runtime.identity.verifyCapBACToken(current, "core:request", { resourceId, amount }).isValid) return false;
    seen.add(current.tokenId);
    if (!current.parentTokenId) return runtime.identity.getActor(issuerActorId)?.category === "human" && actorInScope(runtime, issuerActorId, scope, "core:manage") &&
      actorInScope(runtime, issuerActorId, scope, "core:request");
    const parent = tokens.get(current.parentTokenId);
    if (!parent || parent.subjectActorId !== issuerActorId || parent.delegationDepth <= current.delegationDepth ||
        Date.parse(current.validUntil) > Date.parse(parent.validUntil) || Date.parse(current.validFrom) < Date.parse(parent.validFrom) ||
        constraints.maxAmount > (parent.constraints.maxAmount ?? 0)) return false;
    current = parent;
  }
}

export function requireDelegatedRequest(runtime: ManagedCompanyRuntime, scope: HierarchyScope, principal: Principal,
  tokenId: string, resourceId: string, amount: number) {
  const tokens = scopedTokens(runtime, scope);
  const token = tokens.get(tokenId);
  if (!token || !validDelegation(runtime, scope, tokens, token, principal.actorId, resourceId, amount))
    throw new CoreError("This delegation cannot authorize the request.", 403);
}
