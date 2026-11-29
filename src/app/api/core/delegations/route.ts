import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { can, CoreError, requirePermission, resolveScope, validateCapacityAmount } from "@/lib/core/authority";
import { actorInScope, scopedTokens, validDelegation } from "@/lib/core/delegations";
import { canonicalJson } from "@/lib/crypto/hasher";
import { buildStatePath } from "@/lib/hierarchy/state-paths";

const id = z.string().min(1).max(160);
const terms = z.object({ subject: id, resourceId: id, amount: z.number().positive(), until: z.iso.datetime(),
  depth: z.number().int().min(0).max(4), parent: id.optional(), keyId: id });
const tokenSchema = z.strictObject({
  tokenId: z.string().regex(/^cap-[a-f0-9-]{36}$/), nonce: z.string().regex(/^nonce-[a-f0-9-]{36}$/), issuerActorId: id,
  issuerKeyId: id, subjectActorId: id, audienceTenantId: id, actionPattern: z.literal("core:request"), parentTokenId: id.optional(),
  constraints: z.strictObject({ maxAmount: z.number().positive(), resourceIds: z.array(id).length(1), stateFootprintScope: z.array(z.string().max(512)).length(1) }),
  delegationDepth: z.number().int().min(0).max(4), validFrom: z.iso.datetime(), validUntil: z.iso.datetime(), signature: z.string().regex(/^[0-9a-f]{128}$/),
});
const commands = z.discriminatedUnion("action", [
  terms.extend({ action: z.literal("prepare") }), z.strictObject({ action: z.literal("issue"), token: tokenSchema }),
  z.strictObject({ action: z.literal("revoke"), tokenId: id, reason: z.string().trim().min(1).max(500) }),
]);

async function context(request: Request) {
  const q = requestScope(request);
  const { runtime, principal } = await authenticateRequest(request, q.companyId);
  const scope = resolveScope(runtime, q);
  requirePermission(runtime, principal, "core:view", scope);
  return { runtime, principal, scope };
}
export async function GET(request: Request) {
  try {
    const { runtime, principal, scope } = await context(request);
    const tokens = scopedTokens(runtime, scope);
    const manager = can(runtime, principal, "core:manage", scope);
    const grants = [...tokens.values()].filter(t => manager || [t.subjectActorId, t.issuerActorId].includes(principal.actorId)).map(token => ({
      token, active: validDelegation(runtime, scope, tokens, token, token.subjectActorId, token.constraints.resourceIds![0], token.constraints.maxAmount!),
      canRevoke: manager || token.issuerActorId === principal.actorId,
    }));
    const mayIssue = manager || grants.some(g => g.active && g.token.subjectActorId === principal.actorId && g.token.delegationDepth > 0);
    return NextResponse.json({ grants, manager,
      members: mayIssue ? runtime.identity.listActors().filter(member => member.actorId !== principal.actorId && actorInScope(runtime, member.actorId, scope, "core:view"))
        .map(member => ({ id: member.actorId, name: member.name })) : [],
      resources: !mayIssue ? [] : scope.level === "company" ? runtime.worldModel.listResources().map(({ id, name }) => ({ id, name })) :
        runtime.hierarchy.listScopedResources(scope).map(resource => ({ id: resource.resourceId, name: resource.resourceName })),
      actorId: principal.actorId,
      keys: runtime.identity.getActor(principal.actorId)?.keys.filter(k => k.state === "active" && k.purpose === "signing" && k.keyId.startsWith("commitment-"))
        .map(({ keyId, publicKeyHex }) => ({ keyId, publicKeyHex })) ?? [] });
  } catch (error) { return coreFailure(error); }
}
export async function POST(request: Request) {
  try {
    const { runtime, scope } = await context(request);
    const body = commands.parse(await request.json());
    return await runtime.resourceOperations.transact(async () => {
      const { principal } = await authenticateRequest(request, scope.companyId);
      requirePermission(runtime, principal, "core:view", scope);
      const tokens = scopedTokens(runtime, scope);
      if (body.action === "revoke") {
        const token = tokens.get(body.tokenId);
        if (!token || (token.issuerActorId !== principal.actorId && !can(runtime, principal, "core:manage", scope))) throw new CoreError("Delegation is unavailable.", 403);
        if (!runtime.identity.isTokenRevoked(token.tokenId)) runtime.identity.revokeToken(token.tokenId, principal.actorId, body.reason);
        await runtime.ledger.whenDurable();
        return NextResponse.json({ revoked: true });
      }
      if (body.action === "prepare") {
        const token = { tokenId: "cap-" + randomUUID(), nonce: "nonce-" + randomUUID(), audienceTenantId: scope.companyId,
          issuerKeyId: body.keyId, issuerActorId: principal.actorId, subjectActorId: body.subject, actionPattern: "core:request",
          delegationDepth: body.depth, parentTokenId: body.parent, validFrom: new Date().toISOString(), validUntil: body.until,
          constraints: { maxAmount: body.amount, resourceIds: [body.resourceId], stateFootprintScope: [buildStatePath(scope)] } };
        return NextResponse.json({ token, message: canonicalJson(token) });
      }
      const token = body.token;
      const resourceId = token.constraints.resourceIds[0];
      const allocation = runtime.hierarchy.getScopedResource(scope, resourceId);
      if (!allocation || token.issuerActorId !== principal.actorId || token.subjectActorId === token.issuerActorId ||
          !validDelegation(runtime, scope, tokens, token, token.subjectActorId, resourceId, token.constraints.maxAmount)) {
        throw new CoreError("Signature, authority, scope, expiry, or delegation limits are invalid.", 403);
      }
      validateCapacityAmount(token.constraints.maxAmount, runtime.ontology.getUnit(allocation.unit));
      const prior = runtime.ledger.getEntries({ types: ["CORE_DELEGATION_ISSUED"] }).map(entry => entry.payload.token as typeof token)
        .find(existing => existing.tokenId === token.tokenId);
      if (prior && canonicalJson(prior) !== canonicalJson(token)) throw new CoreError("Token identifier already used.", 409);
      if (!prior) await runtime.ledger.appendDurable("CORE_DELEGATION_ISSUED", { scope, actorId: principal.actorId, subjectActorId: token.subjectActorId, token });
      return NextResponse.json({ tokenId: token.tokenId });
    });
  } catch (error) { return coreFailure(error); }
}
