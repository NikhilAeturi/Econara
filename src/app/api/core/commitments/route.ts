import { z } from "zod";
import { NextResponse } from "next/server";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { can, CoreError, requirePermission, resolveScope, validateCapacityAmount, type Principal } from "@/lib/core/authority";
import { canonicalJson, hashCanonical } from "@/lib/crypto/hasher";
import { canProposeCommitmentChange, commitmentCancelAction } from "@/lib/contracts/contract-commitment-engine";
import type { CoreCommitmentTerms, ExecutableContract } from "@/lib/contracts/types";
import {
  actorCanView, commitmentActionState, commitmentEvidenceAnchors, eligibleCommitmentEvidence, partyCanSign,
  proposalKeys, proposalKeysRemainUsable, replacementKeys, scopeIsActive, usableKeys,
} from "@/lib/core/commitment-access";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import type { ManagedCompanyRuntime } from "@/lib/runtime/action-runtime";

const id = z.string().max(128).min(1);
const signature = z.string().regex(/^[a-f0-9]{128}$/);
const terms = {
  title: z.string().trim().min(1).max(120), terms: z.string().trim().min(1).max(1500), resourceId: id,
  amount: z.number().positive(), dueDate: z.iso.datetime(),
};
const proposalBase = { contractId: id, expectedVersion: z.number().int().positive() };
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("draft"), ...terms, counterpartyId: id,
    escrowAmount: z.number().positive().optional(),
    serviceLevels: z.array(z.strictObject({ metric: z.union([z.enum(["amount", "fulfillmentMinutes"]), z.string().regex(/^observed:[a-zA-Z][a-zA-Z0-9_-]{0,48}$/)]),
      comparator: z.enum(["lte", "gte", "eq"]), targetValue: z.number().nonnegative() })).max(8).default([]) }),
  z.object({ action: z.enum(["prepare_observation", "observe"]), contractId: id, metric: id, value: z.number(), keyId: id, signature: signature.optional() }),
  z.object({ action: z.literal("dispute"), contractId: id, reason: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("sign"), contractId: id, signature }),
  z.object({ action: z.literal("reissue"), contractId: id }),
  z.object({ action: z.literal("activate"), contractId: id }),
  z.object({ action: z.literal("fulfill"), contractId: id, operationId: z.uuid() }),
  z.object({ action: z.literal("draft_amendment"), ...proposalBase, ...terms }),
  z.object({ action: z.literal("draft_termination"), ...proposalBase, reason: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("sign_proposal"), contractId: id, proposalId: id, signature }),
  z.object({ action: z.literal("withdraw_proposal"), contractId: id, proposalId: id }),
  z.object({ action: z.literal("cancel"), contractId: id }),
]);

function matches(contract: ExecutableContract, scope: HierarchyScope) {
  const metadata = contract.metadata;
  return metadata?.coreCommitment === true && metadata.companyId === scope.companyId &&
    metadata.workspaceId === scope.workspaceId && metadata.projectId === scope.projectId;
}

function getAmendedTerms(runtime: ManagedCompanyRuntime, scope: HierarchyScope, change: Omit<CoreCommitmentTerms, "unit">): CoreCommitmentTerms {
  const { title, terms, resourceId, amount, dueDate } = change;
  const resource = runtime.hierarchy.getScopedResource(scope, resourceId);
  if (!resource) throw new CoreError("Resource not found in this scope.", 404);
  validateCapacityAmount(amount, runtime.ontology.getUnit(resource.unit));
  if (Date.parse(dueDate) <= Date.now()) throw new CoreError("Choose a deadline in the future.", 400);
  return { title, terms, resourceId: resource.resourceId, amount, unit: resource.unit, dueDate };
}

async function getScope(request: Request) {
  const query = requestScope(request);
  const { runtime, principal } = await authenticateRequest(request, query.companyId);
  const scope = resolveScope(runtime, query);
  requirePermission(runtime, principal, "core:view", scope);
  return { runtime, principal, scope };
}

function getCommitment(runtime: ManagedCompanyRuntime, scope: HierarchyScope, contractId: string) {
  const contract = runtime.contracts.getContract(contractId);
  if (!contract || !matches(contract, scope)) throw new CoreError("Commitment not found in this scope.", 404);
  return contract;
}

export async function GET(request: Request) {
  try {
    const { runtime, principal, scope } = await getScope(request);
    await runtime.resourceOperations.transact(() => runtime.contracts.enforceDeadlines());
    const params = new URL(request.url).searchParams;
    const reportId = params.get("evidence");
    if (reportId) {
      const contract = getCommitment(runtime, scope, id.parse(reportId));
      const evidence = runtime.ledger.getEntries().filter(({ payload, type }) => type.startsWith("CONTRACT_") &&
        (payload.contractId === contract.id || (type === "CONTRACT_REISSUED" && payload.replacementContractId === contract.id)));
      return NextResponse.json({ contract, evidence }, { headers: {
        "Content-Disposition": `attachment; filename="${contract.id}.json"`, "Cache-Control": "private, no-store",
      } });
    }
    const activeScope = scopeIsActive(runtime, scope);
    const canDraft = activeScope && can(runtime, principal, "core:request", scope);
    const availableResources = scope.level === "company" ? runtime.worldModel.listResources()
      .map(({ id, name, unit }) => ({ id, name, unit })) : runtime.hierarchy.listScopedResources(scope)
      .map(({ resourceId, resourceName, unit }) => ({ id: resourceId, name: resourceName, unit }));
    const actors = runtime.identity.listActors();
    const actorById = new Map(actors.map((actor) => [actor.actorId, actor]));
    const counterparties = !canDraft ? [] : actors.filter((actor) => actor.actorId !== principal.actorId &&
      usableKeys(actor).length > 0 && actorCanView(runtime, scope, actor)).map(({ actorId, name }) => ({ actorId, name }));
    const anchored = commitmentEvidenceAnchors(runtime);
    const fulfilled = runtime.resourceOperations.list().filter((operation) => operation.status === "fulfilled" &&
      operation.requester.id === principal.actorId && !operation.destination);
    const commitments = runtime.contracts.listContracts().filter((contract) => matches(contract, scope)).reverse()
      .map((contract) => {
        const { member, pending, proposalSigner, party, canActivate, canReissue } = commitmentActionState(runtime, principal, scope, contract);
        const term = contract.commitments[0];
        const cancelAction = commitmentCancelAction(contract, principal.actorId);
        const eligibleKeys = !pending && member &&
          (canProposeCommitmentChange(contract.state, "amendment") || canProposeCommitmentChange(contract.state, "termination")) &&
          proposalKeys(runtime, scope, contract);
        return {
          id: contract.id, title: contract.metadata?.title, terms: contract.metadata?.terms,
          contractHash: contract.contractHash, state: contract.state, createdAt: contract.createdAt,
          version: contract.version, parentContractHash: contract.parentContractHash,
          completedAt: contract.completedAt, closedReason: contract.closedReason,
          parties: contract.parties.map(({ actorId, role, signedAt }) => ({ name: actorById.get(actorId)?.name ?? actorId, role, signedAt })),
          canObserve: member?.role === "counterparty" && contract.state === "active",
          observations: contract.slaTerms.some(term => term.evidenceType === "counterparty_observation") ? runtime.contracts.observations(contract) : [],
          serviceLevels: contract.slaTerms, dispute: contract.dispute, canDispute: !!member && ["active", "breached"].includes(contract.state),
          term, resourceName: runtime.worldModel.getResource(term.resourceSpecification)?.name ?? term.resourceSpecification,
          signed: party ? {
            message: canonicalJson(runtime.contracts.signaturePayload(contract.id, party.role as "proposer" | "counterparty")),
            publicKey: party.publicKeyHex, role: party.role,
          } : undefined,
          canActivate, canReissue,
          canCancel: Boolean(cancelAction), cancelAction,
          canAmend: Boolean(activeScope && eligibleKeys && canProposeCommitmentChange(contract.state, "amendment")),
          canTerminate: Boolean(eligibleKeys && canProposeCommitmentChange(contract.state, "termination")),
          proposal: pending ? {
            id: pending.id, kind: pending.kind, state: pending.state, proposerActorId: pending.proposerActorId,
            terms: pending.terms, reason: pending.reason, canWithdraw: runtime.contracts.proposalCanWithdraw(pending, principal.actorId),
            signed: proposalSigner ? {
              message: canonicalJson(runtime.contracts.proposalSignaturePayload(pending, principal.actorId)),
              publicKey: proposalSigner.publicKeyHex, role: proposalSigner.role,
            } : undefined,
          } : undefined,
          replacementContractId: contract.replacementContractId,
          replacesContractId: contract.metadata?.replacesContractId,
          evidenceOptions: eligibleCommitmentEvidence(contract, scope, principal.actorId, fulfilled, anchored)
            .map(({ id, reason }) => ({ id, reason })),
        };
      });
    return NextResponse.json({
      commitments, resources: canDraft ? availableResources : [], counterparties, canDraft, actorId: principal.actorId,
      amendmentResources: commitments.some((contract) => contract.canAmend || contract.proposal?.kind === "amendment") ? availableResources : [],
      signingPublicKeys: usableKeys(actorById.get(principal.actorId)).map(({ publicKeyHex }) => publicKeyHex),
      signingKeys: usableKeys(actorById.get(principal.actorId)).map(({ keyId, publicKeyHex, validFrom }) => ({ keyId, publicKeyHex, validFrom })),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { runtime, scope } = await getScope(request);
    const change = command.parse(await request.json());
    const result = await runtime.resourceOperations.transact(async () => {
      const { principal } = await authenticateRequest(request, runtime.companyId);
      requirePermission(runtime, principal, "core:view", scope);
      if (change.action === "draft") {
        requirePermission(runtime, principal, "core:request", scope);
        if (!scopeIsActive(runtime, scope)) throw new CoreError("This scope cannot accept new commitments.", 409);
        const proposer = runtime.identity.getActor(principal.actorId)!;
        const recipient = runtime.identity.getActor(change.counterpartyId);
        if (!actorCanView(runtime, scope, recipient) || recipient.actorId === proposer.actorId) {
          throw new CoreError("Choose a different counterparty with access to this scope.", 400);
        }
        const proposerKey = usableKeys(proposer).at(-1);
        const recipientKey = usableKeys(recipient).at(-1);
        if (!proposerKey || !recipientKey) throw new CoreError("Both parties need an active signing key.", 409);
        const key = request.headers.get("Idempotency-Key");
        const commandId = key && "contract-" + hashCanonical([principal.actorId, z.string().min(8).max(128).parse(key)]);
        const digest = commandId && hashCanonical([change, scope]);
        if (commandId) {
          const prior = runtime.contracts.getContract(commandId);
          if (prior) {
            if (prior.metadata?.draftCommand !== digest) throw new CoreError("This request key belongs to another commitment draft.", 409);
            await runtime.ledger.whenDurable();
            return { contract: prior };
          }
        }
        const draft = getAmendedTerms(runtime, scope, change);
        if (change.escrowAmount) validateCapacityAmount(change.escrowAmount, runtime.ontology.getUnit(draft.unit));
        const contract = runtime.contracts.draftContract({
          id: commandId || undefined,
          parties: [
            { companyId: runtime.companyId, actorId: proposer.actorId, role: "proposer", publicKeyHex: proposerKey.publicKeyHex },
            { companyId: runtime.companyId, actorId: recipient.actorId, role: "counterparty", publicKeyHex: recipientKey.publicKeyHex },
          ],
          commitments: [{
            id: "", contractId: "", providerCompanyId: runtime.companyId, receiverCompanyId: runtime.companyId,
            escrowRequired: change.escrowAmount ? { resourceId: draft.resourceId, amount: change.escrowAmount } : undefined,
            action: "use", resourceSpecification: draft.resourceId, dueDate: draft.dueDate,
            quantity: { amount: draft.amount, unit: draft.unit }, status: "pending",
          }],
          slaTerms: change.serviceLevels.map(rule => ({ ...rule, id: "", description: rule.metric === "amount" ? "Fulfilled amount" : rule.metric === "fulfillmentMinutes" ? "Minutes from request to fulfillment" : rule.metric.slice(9),
            evidenceType: rule.metric.startsWith("observed:") ? "counterparty_observation" : "signed_resource_receipt" })), metadata: { ...scope, ...(digest && { draftCommand: digest }), coreCommitment: true, title: draft.title, terms: draft.terms },
        });
        await runtime.ledger.whenDurable();
        return { contract };
      }

      const selected = getCommitment(runtime, scope, change.contractId);
      const party = selected.parties.find(({ actorId }) => actorId === principal.actorId);
      if (!party) throw new CoreError("Only a party to this commitment can act on it.", 403);
      await runtime.contracts.enforceDeadline(selected.id);
      const current = getCommitment(runtime, scope, selected.id);
      if (change.action === "prepare_observation" || change.action === "observe") {
        const key = usableKeys(runtime.identity.getActor(principal.actorId)).find(key => key.keyId === change.keyId);
        if (!key) throw new CoreError("Choose an active signing key.", 409);
        const fields = [current, change.metric, change.value, principal.actorId, key.keyId] as const;
        const payload = runtime.contracts.observationPayload(...fields);
        if (change.action === "prepare_observation") return { message: canonicalJson(payload) };
        await runtime.contracts.recordObservation(...fields, key.publicKeyHex, signature.parse(change.signature));
        return { recorded: true };
      }
      if (change.action === "dispute") return { contract: await runtime.contracts.dispute(current.id, principal.actorId, change.reason) };
      if (change.action === "cancel") return { contract: await runtime.contracts.cancelCoreCommitment(current.id, principal.actorId) };
      if (change.action === "draft_amendment" || change.action === "draft_termination") {
        const keys = proposalKeys(runtime, scope, current);
        if (!keys) throw new CoreError("Both parties need active signing keys and access to this scope.", 409);
        if (change.action === "draft_amendment" && !scopeIsActive(runtime, scope)) {
          throw new CoreError("This scope cannot amend commitments.", 409);
        }
        const proposal = await runtime.contracts.draftCoreProposal(current.id, principal.actorId, change.expectedVersion,
          change.action === "draft_amendment" ? { kind: "amendment", terms: getAmendedTerms(runtime, scope, change) }
            : { kind: "termination", reason: change.reason }, keys);
        return { contract: current, proposal };
      }
      if (change.action === "withdraw_proposal") {
        const proposal = await runtime.contracts.withdrawCoreProposal(current.id, change.proposalId, principal.actorId);
        return { contract: current, proposal };
      }
      if (change.action === "sign_proposal") {
        const proposal = runtime.contracts.getCoreProposal(current.id, change.proposalId);
        if (!proposal) throw new CoreError("Commitment proposal not found.", 404);
        const replay = proposal.parties.some(({ actorId, signature }) => actorId === principal.actorId && signature === change.signature);
        if (!replay) {
          if (!proposalKeysRemainUsable(runtime, scope, proposal)) throw new CoreError("A party’s signing key or access changed. Withdraw and draft a new proposal.", 409);
          if (proposal.kind === "amendment") {
            if (!scopeIsActive(runtime, scope)) throw new CoreError("This scope cannot amend commitments.", 409);
            const resource = runtime.hierarchy.getScopedResource(scope, proposal.terms.resourceId);
            if (!resource || resource.unit !== proposal.terms.unit) throw new CoreError("The proposed resource changed in this scope.", 409);
            validateCapacityAmount(proposal.terms.amount, runtime.ontology.getUnit(resource.unit));
          }
        }
        return runtime.contracts.signCoreProposal(current.id, proposal.id, principal.actorId, change.signature);
      }
      if (change.action === "reissue") {
        const keys = replacementKeys(runtime, scope, current);
        if (!keys && !current.replacementContractId) {
          throw new CoreError("Both parties need an active signing key and a future deadline to reissue a draft whose key was retired.", 409);
        }
        return { contract: await runtime.contracts.reissueCommitment(current.id, principal.actorId, keys ?? new Map()) };
      }
      if (change.action === "sign") {
        if (party.role !== "proposer" && party.role !== "counterparty") throw new CoreError("A signing party is required.", 403);
        if (!partyCanSign(runtime, principal, current)) {
          if (party.signature === change.signature) return { contract: current };
          throw new CoreError("This party cannot sign in the current state or with its current keys.", 409);
        }
        return { contract: await runtime.contracts.submitPartySignature(current.id, party.role, change.signature) };
      }
      if (change.action === "activate") {
        if (current.commitments.some(term => term.escrowRequired)) {
          requirePermission(runtime, principal, "core:allocate", scope);
          if (principal.category !== "human") throw new CoreError("Collateral requires a human capacity manager.", 403);
        }
        if (current.state === "active") return { contract: current };
        if (!scopeIsActive(runtime, scope)) throw new CoreError("This scope cannot activate commitments.", 409);
        return { contract: await runtime.contracts.activateWithEscrow(current.id, principal.actorId) };
      }

      if (change.action !== "fulfill") throw new CoreError("Unsupported commitment action.", 400);
      const receipt = runtime.resourceOperations.receipts(change.operationId).at(-1);
      if (!receipt) throw new CoreError("The required signed operation evidence could not be verified.", 409);
      return { contract: await runtime.contracts.fulfillCoreCommitment(current.id, principal.actorId, receipt, runtime.keyPair.publicKey) };
    });
    return NextResponse.json(result, {
      status: ["draft", "draft_amendment", "draft_termination"].includes(change.action) ? 201 : 200,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return coreFailure(error);
  }
}
