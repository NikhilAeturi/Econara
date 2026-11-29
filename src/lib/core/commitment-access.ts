import type { CommitmentProposal, ExecutableContract } from "../contracts/types";
import type { HierarchyScope } from "../hierarchy/types";
import type { ActorIdentity } from "../identity/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { can, type Principal } from "./authority";
import type { ResourceOperation } from "./resource-types";

export function usableKeys(actor: ActorIdentity | undefined) {
  const now = Date.now();
  return (actor?.keys ?? []).filter((key) => key.keyId.startsWith("commitment-") &&
    key.state === "active" && key.purpose === "signing" && Date.parse(key.validFrom) <= now &&
    (!key.validUntil || Date.parse(key.validUntil) > now));
}

export function actorCanView(runtime: ManagedCompanyRuntime, scope: HierarchyScope, actor: ActorIdentity | undefined): actor is ActorIdentity {
  return Boolean(actor && !actor.offboardedAt && can(runtime, {
    actorId: actor.actorId, name: actor.name, companyId: runtime.companyId, category: actor.category,
    roles: actor.assignedRoles, operator: false,
  }, "core:view", scope));
}

export function scopeIsActive(runtime: ManagedCompanyRuntime, scope: HierarchyScope) {
  return (!scope.workspaceId || runtime.hierarchy.getWorkspace(scope.workspaceId)?.status === "active") &&
    (!scope.projectId || runtime.hierarchy.getProject(scope.projectId)?.status === "active");
}

export function proposalKeys(runtime: ManagedCompanyRuntime, scope: HierarchyScope, contract: ExecutableContract) {
  const keys = new Map<string, string>();
  for (const { actorId } of contract.parties) {
    const actor = runtime.identity.getActor(actorId);
    if (!actorCanView(runtime, scope, actor)) return;
    const key = usableKeys(actor).at(-1);
    if (!key) return;
    keys.set(actorId, key.publicKeyHex);
  }
  return keys;
}

export function proposalKeysRemainUsable(runtime: ManagedCompanyRuntime, scope: HierarchyScope, proposal: CommitmentProposal) {
  return proposal.parties.every(({ actorId, publicKeyHex }) => {
    const actor = runtime.identity.getActor(actorId);
    return actorCanView(runtime, scope, actor) && usableKeys(actor).some((key) => key.publicKeyHex === publicKeyHex);
  });
}

export function partyCanSign(runtime: ManagedCompanyRuntime, principal: Principal, contract: ExecutableContract) {
  return contract.parties.find((party) => party.actorId === principal.actorId &&
    ((party.role === "proposer" && contract.state === "draft") ||
     (party.role === "counterparty" && contract.state === "proposed")) &&
    usableKeys(runtime.identity.getActor(party.actorId)).some((key) => key.publicKeyHex === party.publicKeyHex));
}

export function replacementKeys(runtime: ManagedCompanyRuntime, scope: HierarchyScope, contract: ExecutableContract) {
  if ((contract.state !== "draft" && contract.state !== "proposed") ||
      contract.commitments.some(({ dueDate }) => Date.parse(dueDate) <= Date.now())) return;
  const keys = new Map<string, string>();
  let changed = false;
  for (const party of contract.parties) {
    const actor = runtime.identity.getActor(party.actorId);
    if (!actorCanView(runtime, scope, actor)) return;
    const valid = usableKeys(actor);
    const current = valid.find((key) => key.publicKeyHex === party.publicKeyHex);
    const next = current ?? valid.at(-1);
    if (!next) return;
    changed ||= !current;
    keys.set(party.actorId, next.publicKeyHex);
  }
  return changed ? keys : undefined;
}

export function commitmentActionState(
  runtime: ManagedCompanyRuntime, principal: Principal, scope: HierarchyScope, contract: ExecutableContract,
) {
  const member = contract.parties.find(({ actorId }) => actorId === principal.actorId);
  const pending = runtime.contracts.getPendingCoreProposal(contract);
  const activeScope = scopeIsActive(runtime, scope);
  const proposalSigner = pending && proposalKeysRemainUsable(runtime, scope, pending) &&
    (pending.kind === "termination" || (activeScope && Date.parse(pending.terms.dueDate) > Date.now())) &&
    runtime.contracts.proposalSigningParty(pending, principal.actorId);
  return {
    member, pending, proposalSigner,
    party: partyCanSign(runtime, principal, contract),
    canActivate: Boolean(activeScope && (!contract.commitments[0]?.escrowRequired ||
      (principal.category === "human" && can(runtime, principal, "core:allocate", scope))) &&
      member && contract.state === "countersigned"),
    canReissue: Boolean(member && replacementKeys(runtime, scope, contract)),
  };
}

export function commitmentEvidenceAnchors(runtime: ManagedCompanyRuntime) {
  return new Map(runtime.ledger.getEntries({ types: ["CONTRACT_FULFILLMENT_ANCHORED", "CONTRACT_FULFILLMENT_COMMITTED"] })
    .filter(({ payload }) => typeof payload.operationId === "string" && typeof payload.contractId === "string")
    .map(({ payload }) => [String(payload.operationId), String(payload.contractId)]));
}

export function eligibleCommitmentEvidence(
  contract: ExecutableContract, scope: HierarchyScope, actorId: string,
  operations: readonly ResourceOperation[], anchored: ReadonlyMap<string, string>,
) {
  const term = contract.commitments[0];
  if (!term || contract.state !== "active" ||
      !contract.parties.some(({ role, actorId: partyId }) => role === "proposer" && partyId === actorId)) return [];
  return operations.filter((operation) => operation.status === "fulfilled" && !operation.destination &&
    operation.requester.id === actorId && operation.scope.companyId === scope.companyId &&
    operation.scope.workspaceId === scope.workspaceId && operation.scope.projectId === scope.projectId &&
    operation.resourceId === term.resourceSpecification && (operation.reservedAmount ?? operation.amount) >= term.quantity.amount &&
    operation.unit === term.quantity.unit && Date.parse(operation.updatedAt) <= Date.parse(term.dueDate) &&
    (!anchored.has(operation.id) || anchored.get(operation.id) === contract.id));
}
