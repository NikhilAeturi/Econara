import type { HierarchyEngine } from "../hierarchy/hierarchy-engine";
import type { HierarchyScope } from "../hierarchy/types";
import { randomUUID } from "node:crypto";
import { WorldModel } from "../runtime/world-model";
import { DoubleEntryFinancialEngine } from "../financial/double-entry-engine";
import { MultiPartyEscrow } from "../network/escrow";
import { CryptographicLedger, type LedgerEntry } from "../crypto/ledger";
import { RuntimeEventBus } from "../runtime/events";
import { StateFootprintTracker } from "../runtime/state-footprint";
import { hashCanonical } from "../crypto/hasher";
import { signPayload, verifySignature } from "../crypto/keys";
import { MerkleTree } from "../crypto/merkle";
import { verifyResourceReceipt } from "../core/resource-operations";
import type { ResourceOperationEvent, ResourceReceipt } from "../core/resource-types";
import {
  EconaraDomainError,
  InvalidStateTransitionError,
  TamperEvidentHashMismatchError,
  UnauthorizedError,
} from "../kernel/errors";
import {
  ContractFSMState,
  CONTRACT_STATE_TRANSITIONS,
  ExecutableContract,
  ContractAmendment,
  MerkleFulfillmentClaim,
  BilateralCommitment,
  SLATerm,
  ContractParty,
  CommitmentProposal,
  CommitmentProposalChange,
} from "./types";

export class ContractSubstrateError extends EconaraDomainError {
  constructor(message: string, code = "ERR_CONTRACT_SUBSTRATE", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "ContractSubstrateError";
  }
}

type DraftTerms = Omit<ExecutableContract, "id" | "version" | "state" | "contractHash" | "createdAt"> & { id?: string };

export function canProposeCommitmentChange(state: ContractFSMState, kind: CommitmentProposal["kind"]) {
  return state === "disputed" || state === "countersigned" || state === "active" || (state === "breached" && kind === "termination");
}

export function commitmentCancelAction(contract: ExecutableContract, actorId: string) {
  const role = contract.parties.find((party) => party.actorId === actorId)?.role;
  if (role === "proposer" && (contract.state === "draft" || contract.state === "proposed")) return "withdraw";
  if (role === "counterparty" && contract.state === "proposed") return "decline";
}

function proposalDigest(proposal: CommitmentProposal): string {
  return hashCanonical({ kind: proposal.kind, terms: proposal.terms, reason: proposal.reason,
    proposerActorId: proposal.proposerActorId, parties: proposal.parties.map(({ actorId, role, companyId, publicKeyHex }) =>
      ({ actorId, role, companyId, publicKeyHex })) });
}

export class ContractCommitmentEngine {
  public readonly companyId: string;
  protected readonly worldModel: WorldModel;
  protected readonly financialEngine?: DoubleEntryFinancialEngine;
  protected readonly escrowEngine?: MultiPartyEscrow;
  protected readonly ledger?: CryptographicLedger;
  protected readonly eventBus?: RuntimeEventBus;
  protected readonly tracker?: StateFootprintTracker;

  private readonly contracts = new Map<string, ExecutableContract>();
  private readonly amendments = new Map<string, ContractAmendment>();
  private readonly coreProposals = new Map<string, CommitmentProposal>();
  private readonly pendingProposalIds = new Map<string, string>();
  private readonly commitmentReservations = new Map<string, string>(); // commitmentId -> reservationId

  constructor(
    companyId: string,
    worldModel: WorldModel,
    financialEngine?: DoubleEntryFinancialEngine,
    escrowEngine?: MultiPartyEscrow,
    ledger?: CryptographicLedger,
    eventBus?: RuntimeEventBus,
    tracker?: StateFootprintTracker,
    private readonly scopedHierarchy?: () => HierarchyEngine,
  ) {
    this.companyId = companyId;
    this.worldModel = worldModel;
    this.financialEngine = financialEngine;
    this.escrowEngine = escrowEngine;
    this.ledger = ledger;
    this.eventBus = eventBus;
    this.tracker = tracker;
  }

  // ── 1. FSM Lifecycle Management ──

  /**
   * Drafts an executable bilateral contract with initial canonical terms hash.
   */
  private buildDraft(terms: DraftTerms): ExecutableContract {
    const contractId = terms.id || `contract-${randomUUID()}`;
    const now = new Date().toISOString();
    if (this.contracts.has(contractId)) throw new ContractSubstrateError("This contract already exists.", "ERR_CONTRACT_CONFLICT");

    if (!terms.parties || terms.parties.length < 2) {
      throw new ContractSubstrateError(
        "A bilateral contract requires at least 2 parties (proposer and counterparty)",
        "ERR_INVALID_PARTIES"
      );
    }

    const proposer = terms.parties.find((p) => p.role === "proposer");
    const counterparty = terms.parties.find((p) => p.role === "counterparty");
    if (!proposer || !counterparty) {
      throw new ContractSubstrateError(
        "A contract must define at least one proposer and one counterparty",
        "ERR_MISSING_CONTRACT_ROLES"
      );
    }

    const commitments: BilateralCommitment[] = (terms.commitments || []).map((c) => ({
      ...c,
      id: c.id || `commit-${randomUUID().slice(0, 8)}`,
      contractId,
      status: "pending",
    }));

    const slaTerms: SLATerm[] = (terms.slaTerms || []).map((s) => ({
      ...s,
      id: s.id || `sla-${randomUUID().slice(0, 8)}`,
    }));

    const contractHash = hashCanonical({
      contractId,
      parties: terms.parties.map((p) => ({
        companyId: p.companyId,
        role: p.role,
        actorId: p.actorId,
        publicKeyHex: p.publicKeyHex,
      })),
      commitments,
      slaTerms,
      metadata: terms.metadata,
    });

    return {
      id: contractId,
      version: 1,
      state: "draft",
      parties: terms.parties.map((p) => ({ ...p })),
      commitments,
      slaTerms,
      escrowAgreementId: terms.escrowAgreementId,
      contractHash,
      createdAt: now,
      metadata: terms.metadata,
    };
  }

  public draftContract(terms: DraftTerms): ExecutableContract {
    const contract = this.buildDraft(terms);
    const { id: contractId, contractHash } = contract;

    this.contracts.set(contractId, contract);

    if (this.tracker) {
      this.tracker.recordWrite(contractId, `contracts/${contractId}/state`, {
        before: null,
        after: "draft",
      });
    }

    this.ledger?.append("CONTRACT_DRAFTED", {
      contractId,
      contractHash,
      version: 1,
      contract,
      ...this.scopeOf(contract),
      proposerActorId: contract.parties.find(({ role }) => role === "proposer")?.actorId,
      parties: contract.parties.map((p) => ({ companyId: p.companyId, role: p.role })),
    });

    this.eventBus?.emit("contract_drafted", { contractId, contractHash });

    return structuredClone(contract);
  }

  public async reissueCommitment(contractId: string, actorId: string, publicKeys: ReadonlyMap<string, string>) {
    await this.enforceDeadline(contractId);
    const current = this.getContractOrThrow(contractId);
    if (!current.parties.some((party) => party.actorId === actorId)) {
      throw new UnauthorizedError("Only a signing party can reissue a commitment.", { actorId, actorRoles: [] });
    }
    if (current.replacementContractId) return structuredClone(this.getContractOrThrow(current.replacementContractId));
    if (current.metadata?.coreCommitment !== true || (current.state !== "draft" && current.state !== "proposed")) {
      throw new ContractSubstrateError("This commitment has passed the recovery stage.", "ERR_CONTRACT_STATE_CONFLICT");
    }
    if (current.parties.some((party) => !publicKeys.has(party.actorId))) {
      throw new UnauthorizedError("Only a signing party can reissue a commitment with replacement keys.", { actorId, actorRoles: [] });
    }
    const replacement = this.buildDraft({
      parties: current.parties.map(({ actorId: partyActor, companyId, role }) => ({
        actorId: partyActor, companyId, role, publicKeyHex: publicKeys.get(partyActor)!,
      })),
      commitments: current.commitments.map((commitment) => ({ ...commitment, id: "" })),
      slaTerms: current.slaTerms,
      metadata: { ...current.metadata, replacesContractId: current.id, replacesContractHash: current.contractHash },
    });
    const original: ExecutableContract = { ...current, state: "terminated", completedAt: replacement.createdAt, replacementContractId: replacement.id };
    await this.ledger?.appendDurable("CONTRACT_REISSUED", {
      ...this.scopeOf(current), actorId, contractId, contract: original,
      replacementContractId: replacement.id, replacement,
    });
    this.contracts.set(original.id, original);
    this.contracts.set(replacement.id, replacement);
    this.tracker?.recordWrite(original.id, `contracts/${original.id}/state`, { before: current.state, after: original.state });
    this.tracker?.recordWrite(replacement.id, `contracts/${replacement.id}/state`, { before: null, after: replacement.state });
    this.eventBus?.emit("contract_reissued", { contractId, replacementContractId: replacement.id, actorId });
    return structuredClone(replacement);
  }

  public signaturePayload(contractId: string, role: "proposer" | "counterparty") {
    const contract = this.getContractOrThrow(contractId);
    const party = contract.parties.find((item) => item.role === role);
    if (!party) throw new ContractSubstrateError("Contract party not found.", "ERR_CONTRACT_PARTY_NOT_FOUND");
    return { contractId, contractHash: party.signedContractHash ?? contract.contractHash, role, companyId: party.companyId };
  }

  public signAndPropose(contractId: string, privateKey: string): Promise<ExecutableContract> {
    return this.submitPartySignature(contractId, "proposer", signPayload(this.signaturePayload(contractId, "proposer"), privateKey));
  }

  public countersign(contractId: string, privateKey: string): Promise<ExecutableContract> {
    return this.submitPartySignature(contractId, "counterparty", signPayload(this.signaturePayload(contractId, "counterparty"), privateKey));
  }

  public async submitPartySignature(
    contractId: string, role: "proposer" | "counterparty", signature: string,
  ): Promise<ExecutableContract> {
    await this.enforceDeadline(contractId);
    const contract = this.getContractOrThrow(contractId);
    const state = role === "proposer" ? "proposed" : "countersigned";
    this.assertTransition(contract, state);
    const payload = this.signaturePayload(contractId, role);
    const party = contract.parties.find((item) => item.role === role)!;
    if (!verifySignature(payload, signature, party.publicKeyHex)) {
      throw new UnauthorizedError("Invalid contract signature.", {
        actorId: party.actorId, actorRoles: [party.role], details: { contractId },
      });
    }

    party.signature = signature;
    party.signedAt = new Date().toISOString();
    if (contract.metadata?.coreCommitment === true) party.signedContractHash = contract.contractHash;
    const before = contract.state;
    contract.state = state;
    this.tracker?.recordWrite(contractId, `contracts/${contractId}/state`, { before, after: state });
    const actorField = role === "proposer" ? "proposerActorId" : "counterpartyActorId";
    await this.ledger?.appendDurable(role === "proposer" ? "CONTRACT_PROPOSED" : "CONTRACT_COUNTERSIGNED", {
      ...this.scopeOf(contract), contractId, contract, contractHash: contract.contractHash, [actorField]: party.actorId, signature,
    });
    this.eventBus?.emit(`contract_${state}`, { contractId, [actorField]: party.actorId });
    return structuredClone(contract);
  }

  private scopeOf(contract: ExecutableContract) {
    return { companyId: this.companyId, workspaceId: contract.metadata?.workspaceId, projectId: contract.metadata?.projectId };
  }

  public clearRestoredState() {
    this.contracts.clear();
    this.amendments.clear();
    this.coreProposals.clear();
    this.pendingProposalIds.clear();
    this.commitmentReservations.clear();
  }

  public restoreFromLedger(entry: LedgerEntry) {
    if (!entry.type.startsWith("CONTRACT_")) return;
    const proposal = entry.payload.proposal as CommitmentProposal | undefined;
    const contract = entry.payload.contract as ExecutableContract | undefined;
    if (proposal) this.restoreProposal(proposal, contract);
    if (contract && contract.id === entry.payload.contractId) {
      this.updateScopedCollateral(this.contracts.get(contract.id), contract);
      this.contracts.set(contract.id, structuredClone(contract));
    }
    if (entry.type === "CONTRACT_REISSUED") {
      const replacement = entry.payload.replacement as ExecutableContract;
      if (!contract || replacement?.id !== contract.replacementContractId || replacement.id !== entry.payload.replacementContractId) {
        throw new Error("Invalid commitment recovery link in the ledger.");
      }
      this.contracts.set(replacement.id, structuredClone(replacement));
    }
  }

  /**
   * Activates contract, locking escrow collateral in WorldModel and general ledger.
   */
  public async activateWithEscrow(contractId: string, actorId?: string): Promise<ExecutableContract> {
    await this.enforceDeadline(contractId);
    const contract = this.getContractOrThrow(contractId);
    this.assertTransition(contract, "active");

    const now = new Date().toISOString();
    if (contract.metadata?.coreCommitment && contract.commitments[0]?.escrowRequired) {
      const next = { ...contract, state: "active" as const, activatedAt: now,
        commitments: contract.commitments.map(term => ({ ...term, status: "locked" as const })) };
      return this.recordCoreState("CONTRACT_ACTIVATED", contract, next, { actorId });
    }
    const escrowParticipants: Array<{ companyId: string; resourceId: string; amount: number }> = [];

    for (const commit of contract.commitments) {
      if (commit.escrowRequired) {
        const { resourceId, amount } = commit.escrowRequired;

        // 1. Reserve collateral capacity directly in WorldModel (Conservation Invariant: C_avail -> C_res)
        const reservation = this.worldModel.reserve(resourceId, amount, contractId);
        this.commitmentReservations.set(commit.id, reservation.id);
        commit.status = "locked";

        escrowParticipants.push({
          companyId: commit.providerCompanyId,
          resourceId,
          amount,
        });

        // 2. Post balanced journal entry in DoubleEntryFinancialEngine if cash/escrow accounts exist
        if (this.financialEngine) {
          try {
            const escrowAccount = this.financialEngine.getAccount("acc_2100_escrow");
            const offsetAccount =
              this.financialEngine.getAccount("acc_2010_ap") ||
              this.financialEngine.getAccount("acc_1200_ar") ||
              this.financialEngine.getAccount("acc_3010_equity");

            if (escrowAccount && offsetAccount) {
              await this.financialEngine.postJournalEntry({
                description: `Collateral escrow lock for contract ${contractId} (commitment ${commit.id})`,
                postedByActorId: "system:contracts:escrow",
                idempotencyKey: `escrow-lock-${contractId}-${commit.id}`,
                lines: [
                  { accountId: offsetAccount.id, direction: "debit", amount, currency: offsetAccount.currency },
                  { accountId: escrowAccount.id, direction: "credit", amount, currency: escrowAccount.currency },
                ],
              });
            }
          } catch {
            // Non-blocking financial posting if accounts aren't configured for this resource
          }
        }
      }
    }

    // 3. Register multi-party escrow agreement if escrow engine is wired
    if (this.escrowEngine && escrowParticipants.length > 0) {
      const escrowAgreement = await this.escrowEngine.createEscrow(escrowParticipants);
      contract.escrowAgreementId = escrowAgreement.escrowId;
    }

    contract.state = "active";
    contract.activatedAt = now;

    if (this.tracker) {
      this.tracker.recordWrite(contractId, `contracts/${contractId}/state`, {
        before: "countersigned",
        after: "active",
      });
    }

    await this.ledger?.appendDurable("CONTRACT_ACTIVATED", {
      ...this.scopeOf(contract), contract,
      contractId,
      actorId,
      contractHash: contract.contractHash,
      activatedAt: now,
      escrowAgreementId: contract.escrowAgreementId,
    });

    this.eventBus?.emit("contract_activated", { contractId, activatedAt: now });

    return structuredClone(contract);
  }

  // ── 2. Objective Fulfillment & Merkle Proof Verification ──

  /**
   * Validates objective fulfillment by verifying a binary Merkle inclusion proof
   * against the anchored root in the cryptographic ledger.
   */
  public async submitMerkleFulfillment(
    claim: MerkleFulfillmentClaim, actorId?: string,
  ): Promise<{ isFulfilled: boolean; commitment: BilateralCommitment }> {
    const contract = this.getContractOrThrow(claim.contractId);
    if (contract.metadata?.coreCommitment === true) {
      throw new ContractSubstrateError("Scoped commitments require signed capacity evidence.", "ERR_CONTRACT_EVIDENCE_CONFLICT");
    }
    if (contract.state !== "active") {
      throw new InvalidStateTransitionError(
        `Cannot fulfill commitment on non-active contract '${contract.id}' (state is '${contract.state}')`,
        {
          currentState: contract.state,
          attemptedState: "fulfilled",
          operationId: claim.commitmentId,
          validTransitions: ["active"],
        }
      );
    }

    const commitment = contract.commitments.find((c) => c.id === claim.commitmentId);
    if (!commitment) {
      throw new ContractSubstrateError(
        `Commitment '${claim.commitmentId}' not found on contract '${claim.contractId}'`,
        "ERR_COMMITMENT_NOT_FOUND"
      );
    }

    if (commitment.status === "fulfilled") {
      throw new ContractSubstrateError("This commitment is already fulfilled.", "ERR_COMMITMENT_CONFLICT");
    }
    if (claim.fulfilledQuantity.unit !== commitment.quantity.unit ||
        !Number.isFinite(claim.fulfilledQuantity.amount) || claim.fulfilledQuantity.amount < commitment.quantity.amount) {
      throw new ContractSubstrateError("The proven quantity does not fulfill the commitment.", "ERR_COMMITMENT_QUANTITY");
    }

    // 1. Verify computed leaf matches fulfillment evidence
    const computedLeaf = hashCanonical(claim.fulfillmentEvidence);
    if (computedLeaf.toLowerCase() !== claim.merkleProof.leafHash.toLowerCase()) {
      throw new TamperEvidentHashMismatchError(
        `Merkle fulfillment leaf hash mismatch: evidence does not produce claimed leaf hash`,
        {
          expectedHash: claim.merkleProof.leafHash,
          actualHash: computedLeaf,
          leafIndex: claim.merkleProof.leafIndex,
        }
      );
    }

    // 2. Verify Merkle inclusion proof against proof root
    const proofObject = {
      leaf: claim.merkleProof.leafHash,
      root: claim.merkleProof.root,
      index: claim.merkleProof.leafIndex,
      path: claim.merkleProof.path,
    };

    const isProofValid = MerkleTree.verifyProof(proofObject, claim.merkleProof.root);
    if (!isProofValid) {
      throw new ContractSubstrateError(
        "Cryptographic Merkle inclusion proof verification failed for fulfillment claim",
        "ERR_MERKLE_PROOF_INVALID"
      );
    }

    if (this.ledger) {
      const anchor = this.ledger.getEntry(claim.ledgerAnchorSequence);
      if (!anchor || anchor.type !== "CONTRACT_FULFILLMENT_ANCHORED" ||
          anchor.payload.contractId !== contract.id || anchor.payload.commitmentId !== commitment.id ||
          anchor.payload.merkleRoot !== claim.merkleProof.root) {
        throw new ContractSubstrateError("The proof root is not anchored for this commitment.", "ERR_MERKLE_ANCHOR_INVALID");
      }
    }

    // 3. Mark commitment fulfilled and release/commit escrow
    commitment.status = "fulfilled";
    commitment.fulfilledEvidenceHash = computedLeaf;

    const reservationId = this.commitmentReservations.get(commitment.id);
    if (reservationId) {
      this.worldModel.commitReservation(reservationId);
      this.commitmentReservations.delete(commitment.id);
    }

    // 4. If all commitments fulfilled, transition entire contract to 'fulfilled'
    const allFulfilled = contract.commitments.every((c) => c.status === "fulfilled");
    if (allFulfilled) {
      contract.state = "fulfilled";
      contract.completedAt = new Date().toISOString();

      if (contract.escrowAgreementId && this.escrowEngine) {
        await this.escrowEngine.settleEscrow(contract.escrowAgreementId);
      }
    }

    if (this.tracker) {
      this.tracker.recordWrite(claim.contractId, `contracts/${claim.contractId}/commitments/${claim.commitmentId}`, {
        before: "locked",
        after: "fulfilled",
      });
    }

    await this.ledger?.appendDurable("CONTRACT_FULFILLMENT_COMMITTED", {
      ...this.scopeOf(contract), contract, ledgerAnchorSequence: claim.ledgerAnchorSequence,
      contractId: contract.id,
      actorId,
      commitmentId: commitment.id,
      fulfilledQuantity: claim.fulfilledQuantity,
      merkleLeafHash: computedLeaf,
      merkleRoot: claim.merkleProof.root,
      allFulfilled,
    });

    this.eventBus?.emit("contract_commitment_fulfilled", {
      contractId: contract.id,
      commitmentId: commitment.id,
      allFulfilled,
    });

    return {
      isFulfilled: true,
      commitment: { ...commitment },
    };
  }

  private requireCoreContract(contractId: string) {
    const contract = this.getContractOrThrow(contractId);
    if (contract.metadata?.coreCommitment !== true || contract.commitments.length !== 1 || (contract.commitments[0].escrowRequired && !this.scopedHierarchy)) {
      throw new ContractSubstrateError("Scoped commitment not found.", "ERR_CONTRACT_NOT_FOUND");
    }
    return contract;
  }

  private updateScopedCollateral(previous: ExecutableContract | undefined, next: ExecutableContract) {
    const term = next.commitments[0];
    if (!previous || !next.metadata?.coreCommitment || !term?.escrowRequired) return;
    const hierarchy = this.scopedHierarchy?.();
    if (!hierarchy) throw new ContractSubstrateError("Scoped collateral storage is unavailable.");
    const scope = next.metadata as unknown as HierarchyScope;
    const resourceId = term.escrowRequired.resourceId;
    const reservationId = "collateral-" + next.id;
    if (previous.state === "countersigned" && next.state === "active") {
      hierarchy.reserveScopedCapacity({ scope, resourceId, amount: term.escrowRequired.amount, reservationId, operationId: next.id });
    } else if (["active", "disputed", "breached"].includes(previous.state) && ["terminated", "fulfilled"].includes(next.state)) {
      hierarchy.releaseScopedCapacity({ scope, resourceId, reservationId, amount: term.escrowRequired.amount });
    }
  }

  public async dispute(contractId: string, actorId: string, reason: string) {
    const contract = this.requireCoreContract(contractId);
    if (!contract.parties.some(party => party.actorId === actorId)) throw new UnauthorizedError("A party is required.", { actorId, actorRoles: [] });
    this.assertTransition(contract, "disputed");
    return this.recordCoreState("CONTRACT_DISPUTED", contract, { ...contract, state: "disputed", dispute: { actorId, reason } }, { actorId, reason });
  }

  private async recordCoreState(type: string, previous: ExecutableContract, next: ExecutableContract, details: Record<string, unknown>) {
    this.updateScopedCollateral(previous, next);
    await this.ledger?.appendDurable(type, {
      ...this.scopeOf(next), ...details, contractId: next.id, contract: next,
      previousState: previous.state, state: next.state, contractHash: next.contractHash,
    });
    this.contracts.set(next.id, next);
    if (previous.state !== next.state) {
      this.tracker?.recordWrite(next.id, `contracts/${next.id}/state`, { before: previous.state, after: next.state });
    }
    if (previous.version !== next.version) {
      this.tracker?.recordWrite(next.id, `contracts/${next.id}/version`, { before: previous.version, after: next.version });
    }
    this.eventBus?.emit(type.toLowerCase(), { ...this.scopeOf(next), contractId: next.id, state: next.state });
    return structuredClone(next);
  }

  public async enforceDeadline(contractId: string, now = Date.now()): Promise<void> {
    const current = this.getContractOrThrow(contractId);
    if (current.metadata?.coreCommitment !== true || !["draft", "proposed", "countersigned", "active"].includes(current.state)) return;
    const term = current.commitments[0];
    if (!term || Date.parse(term.dueDate) > now || term.status === "fulfilled") return;

    const state = current.state === "active" ? "breached" : "expired";
    const completedAt = new Date(now).toISOString();
    const next: ExecutableContract = { ...current, state, completedAt,
      closedReason: state === "breached" ? "deadline_breached" : "deadline_expired", commitments: [{ ...term, status: state }],
    };
    await this.recordCoreState("CONTRACT_DEADLINE_MISSED", current, next, { dueDate: term.dueDate, completedAt, commitmentId: term.id });
  }

  public async enforceDeadlines(now = Date.now()): Promise<void> {
    for (const { id } of this.contracts.values()) await this.enforceDeadline(id, now);
  }

  public async cancelCoreCommitment(contractId: string, actorId: string): Promise<ExecutableContract> {
    await this.enforceDeadline(contractId);
    const current = this.requireCoreContract(contractId);
    if (!current.parties.some((party) => party.actorId === actorId)) {
      throw new UnauthorizedError("Only a signing party can close a commitment.", { actorId, actorRoles: [] });
    }
    if (current.state === "terminated" && (current.closedReason === "withdrawn" || current.closedReason === "declined")) return structuredClone(current);
    const action = commitmentCancelAction(current, actorId);
    if (!action) throw new ContractSubstrateError("Only an unsigned or partially signed commitment can be withdrawn or declined.", "ERR_CONTRACT_STATE_CONFLICT");
    const closedReason = action === "withdraw" ? "withdrawn" : "declined";
    return this.recordCoreState("CONTRACT_CANCELLED", current, {
      ...current, state: "terminated", closedReason, completedAt: new Date().toISOString(),
      commitments: current.commitments.map((term) => ({ ...term, status: "released" })),
    }, { actorId, closedReason });
  }

  public observationPayload(contract: ExecutableContract, metric: string, value: number, actorId: string, keyId: string) {
    if (contract.state !== "active" || !Number.isFinite(value) || !contract.slaTerms.some(term => term.metric === metric && term.evidenceType === "counterparty_observation") ||
        contract.parties.find(p => p.role === "counterparty")?.actorId !== actorId)
      throw new ContractSubstrateError("Only the counterparty can attest a measurement for an active service level.", "ERR_CONTRACT_STATE_CONFLICT");
    return { purpose: "econara:commitment-observation:v1", companyId: this.companyId, contractId: contract.id,
      contractHash: contract.contractHash, version: contract.version, metric, value, actorId, keyId };
  }

  public observations(contract: ExecutableContract) {
    const entries = this.ledger?.getEntries({ types: ["CONTRACT_OBSERVATION_SIGNED"] }) ?? [];
    return entries.filter(({ payload }) => payload.contractId === contract.id && payload.contractHash === contract.contractHash)
      .map(({ payload }) => ({ metric: String(payload.metric), value: Number(payload.value), actorId: String(payload.actorId),
        keyId: String(payload.keyId), signature: String(payload.signature), publicKey: String(payload.publicKey) }));
  }

  public async recordObservation(contract: ExecutableContract, metric: string, value: number, actorId: string,
    keyId: string, publicKey: string, signature: string) {
    const payload = this.observationPayload(contract, metric, value, actorId, keyId);
    if (!verifySignature(payload, signature, publicKey))
      throw new UnauthorizedError("Invalid service observation signature.", { actorId, actorRoles: [] });
    const existing = this.observations(contract).find(item => item.metric === metric);
    if (existing) {
      if (existing.signature !== signature) throw new ContractSubstrateError("A signed measurement already exists for this version.", "ERR_CONTRACT_STATE_CONFLICT");
      return;
    }
    await this.ledger?.appendDurable("CONTRACT_OBSERVATION_SIGNED", { ...this.scopeOf(contract), ...payload, signature, publicKey });
  }

  public async fulfillCoreCommitment(contractId: string, actorId: string, receipt: ResourceReceipt, trustedPublicKey: string) {
    const now = Date.now();
    await this.enforceDeadline(contractId, now);
    const current = this.requireCoreContract(contractId);
    if (current.parties.find(({ role }) => role === "proposer")?.actorId !== actorId) {
      throw new UnauthorizedError("The proposer must submit fulfillment evidence.", { actorId, actorRoles: [] });
    }
    const event = receipt.entry.payload.event as ResourceOperationEvent;
    if (!this.ledger || !verifyResourceReceipt(receipt, trustedPublicKey) || event?.transition !== "fulfill") {
      throw new ContractSubstrateError("The required signed capacity evidence could not be verified.", "ERR_CONTRACT_EVIDENCE_CONFLICT");
    }
    const operation = event.operation;
    const existing = this.ledger.getEntries().find(({ type, payload }) =>
      ["CONTRACT_FULFILLMENT_ANCHORED", "CONTRACT_FULFILLMENT_COMMITTED"].includes(type) && payload.operationId === operation.id);
    if (existing && existing.payload.contractId !== contractId) {
      throw new ContractSubstrateError("This operation already provides evidence for another commitment.", "ERR_CONTRACT_EVIDENCE_CONFLICT");
    }
    if (current.state === "fulfilled" && existing) return structuredClone(current);
    if (current.state !== "active") throw new ContractSubstrateError("The commitment must be active and within its deadline to accept proof.", "ERR_CONTRACT_STATE_CONFLICT");
    const term = current.commitments[0];
    const scope = this.scopeOf(current);
    const amount = operation.reservedAmount ?? operation.amount;
    if (operation.status !== "fulfilled" || operation.destination || operation.requester.id !== actorId ||
        operation.scope.companyId !== this.companyId || operation.scope.workspaceId !== scope.workspaceId ||
        operation.scope.projectId !== scope.projectId || operation.resourceId !== term.resourceSpecification ||
        operation.unit !== term.quantity.unit || amount < term.quantity.amount || Date.parse(event.timestamp) > Date.parse(term.dueDate)) {
      throw new ContractSubstrateError("Choose a completed capacity operation that satisfies the commitment and its deadline.", "ERR_CONTRACT_EVIDENCE_CONFLICT");
    }
    if (current.slaTerms.length) {
      const observations: Record<string, number> = { amount, fulfillmentMinutes: (Date.parse(event.timestamp) - Date.parse(operation.createdAt)) / 60000 };
      const observationsByMetric = this.observations(current);
      for (const term of current.slaTerms.filter(term => term.evidenceType === "counterparty_observation")) {
        const sample = observationsByMetric.find(item => item.metric === term.metric);
        if (!sample || !verifySignature(this.observationPayload(current, term.metric, sample.value, sample.actorId, sample.keyId), sample.signature, sample.publicKey))
          throw new ContractSubstrateError("The counterparty must sign the required service measurements before fulfillment.", "ERR_CONTRACT_EVIDENCE_CONFLICT");
        observations[term.metric] = sample.value;
      }
      const breached = current.slaTerms.filter(sla => {
        const actual = observations[sla.metric];
        if (!Number.isFinite(actual) || typeof sla.targetValue !== "number") return true;
        if (sla.comparator === "lte") return actual > sla.targetValue;
        if (sla.comparator === "gte") return actual < sla.targetValue;
        return sla.comparator !== "eq" || actual !== sla.targetValue;
      });
      if (breached.length) return this.recordCoreState("CONTRACT_SLA_BREACHED", current, {
        ...current, state: "breached", closedReason: "sla_breached", commitments: [{ ...term, status: "breached" }],
      }, { actorId, operationId: operation.id, receipt, observations, breached: breached.map(sla => sla.id) });
    }
    const fulfillmentEvidence = { operationId: operation.id, companyId: this.companyId, operationHash: receipt.entry.hash,
      amount, unit: operation.unit, completedAt: event.timestamp };
    const merkleProof = new MerkleTree([fulfillmentEvidence]).getProof(0);
    return this.recordCoreState("CONTRACT_FULFILLMENT_COMMITTED", current, {
      ...current, state: "fulfilled", completedAt: new Date(now).toISOString(),
      commitments: [{ ...term, status: "fulfilled", fulfilledEvidenceHash: merkleProof.leaf }],
    }, { actorId, commitmentId: term.id, operationId: operation.id, fulfillmentEvidence, receipt, merkleProof,
      merkleRoot: merkleProof.root, merkleLeafHash: merkleProof.leaf, allFulfilled: true,
      fulfilledQuantity: { amount, unit: operation.unit }, ...(existing ? { ledgerAnchorSequence: existing.sequence } : {}),
    });
  }

  // ── 3. SLA Monitoring & Breach Adjudication ──

  /**
   * Evaluates machine-verifiable quantitative SLA terms against telematics/sensor telemetry.
   */
  public evaluateSLA(
    contractId: string,
    telemetryData: Record<string, unknown>
  ): {
    inCompliance: boolean;
    breachedTerms: SLATerm[];
    penaltiesDue: number;
  } {
    const contract = this.getContractOrThrow(contractId);
    const breachedTerms: SLATerm[] = [];
    let penaltiesDue = 0;

    for (const term of contract.slaTerms) {
      const metricValue = telemetryData[term.metric];
      if (metricValue === undefined || metricValue === null) {
        continue;
      }

      let isCompliant = true;
      const numActual = typeof metricValue === "number" ? metricValue : Number(metricValue);

      switch (term.comparator) {
        case "lte": {
          const target = typeof term.targetValue === "number" ? term.targetValue : Number(term.targetValue);
          if (isNaN(numActual) || numActual > target) isCompliant = false;
          break;
        }
        case "gte": {
          const target = typeof term.targetValue === "number" ? term.targetValue : Number(term.targetValue);
          if (isNaN(numActual) || numActual < target) isCompliant = false;
          break;
        }
        case "eq": {
          if (typeof term.targetValue === "number") {
            if (numActual !== term.targetValue) isCompliant = false;
          } else if (String(metricValue) !== String(term.targetValue)) {
            isCompliant = false;
          }
          break;
        }
        case "between": {
          if (Array.isArray(term.targetValue) && term.targetValue.length === 2) {
            const [min, max] = term.targetValue;
            if (isNaN(numActual) || numActual < min || numActual > max) isCompliant = false;
          }
          break;
        }
      }

      if (!isCompliant) {
        breachedTerms.push(term);
        penaltiesDue += term.penaltyAmount || 0;
      }
    }

    if (breachedTerms.length > 0) {
      this.ledger?.append("CONTRACT_BREACH_RECORDED", {
        ...this.scopeOf(contract), contract,
        contractId,
        breachedTermCount: breachedTerms.length,
        penaltiesDue,
        telemetrySample: telemetryData,
      });

      this.eventBus?.emit("contract_sla_breach", { contractId, breachedTerms, penaltiesDue });
    }

    return {
      inCompliance: breachedTerms.length === 0,
      breachedTerms,
      penaltiesDue,
    };
  }

  // ── 4. Append-Only Contract Amendments ──

  private storeProposal(proposal: CommitmentProposal) {
    this.coreProposals.set(proposal.id, proposal);
    if (proposal.state === "draft" || proposal.state === "proposed") {
      this.pendingProposalIds.set(proposal.contractId, proposal.id);
    } else if (this.pendingProposalIds.get(proposal.contractId) === proposal.id) {
      this.pendingProposalIds.delete(proposal.contractId);
    }
  }

  private restoreProposal(proposal: CommitmentProposal, snapshot?: ExecutableContract) {
    const first = proposal.parties.find(({ actorId }) => actorId === proposal.proposerActorId);
    const second = proposal.parties.find(({ actorId }) => actorId !== proposal.proposerActorId);
    const invalidSignatures = !first || !second || proposal.parties.length !== 2 || first.role === second.role ||
      (proposal.state === "applied" && (!first.signature || !second.signature)) ||
      (proposal.state === "proposed" && (!first.signature || Boolean(second.signature))) ||
      (proposal.state === "draft" && Boolean(first.signature || second.signature)) ||
      proposal.parties.some((party) => party.signature &&
        !verifySignature(this.proposalSignaturePayload(proposal, party.actorId), party.signature, party.publicKeyHex));
    if (proposalDigest(proposal) !== proposal.proposalHash || invalidSignatures) {
      throw new Error("Commitment proposal evidence failed cryptographic verification during recovery.");
    }
    if (proposal.state === "applied") {
      const previous = this.requireCoreContract(proposal.contractId);
      const expected = this.applySignedProposal(previous, proposal);
      if (!this.hasCurrentProposalBase(previous, proposal) || !snapshot ||
          proposal.resultVersion !== expected.version || proposal.resultContractHash !== expected.contractHash ||
          hashCanonical(expected) !== hashCanonical(snapshot)) {
        throw new Error("Commitment proposal has an invalid version lineage.");
      }
    }
    this.storeProposal(structuredClone(proposal));
  }

  public getCoreProposal(contractId: string, proposalId: string): CommitmentProposal | undefined {
    const proposal = this.coreProposals.get(proposalId);
    return proposal?.contractId === contractId ? structuredClone(proposal) : undefined;
  }

  public getPendingCoreProposal(contract: ExecutableContract): CommitmentProposal | undefined {
    const id = this.pendingProposalIds.get(contract.id);
    const proposal = id ? this.coreProposals.get(id) : undefined;
    return proposal && this.hasCurrentProposalBase(contract, proposal) ? structuredClone(proposal) : undefined;
  }

  private hasCurrentProposalBase(contract: ExecutableContract, proposal: CommitmentProposal) {
    return proposal.baseVersion === contract.version && proposal.previousContractHash === contract.contractHash && proposal.baseState === contract.state;
  }

  public proposalSigningParty(proposal: CommitmentProposal, actorId: string): ContractParty | undefined {
    if ((proposal.state === "draft" && proposal.proposerActorId === actorId) ||
        (proposal.state === "proposed" && proposal.proposerActorId !== actorId)) {
      return proposal.parties.find((party) => party.actorId === actorId);
    }
  }

  public proposalSignaturePayload(proposal: CommitmentProposal, actorId: string) {
    const party = proposal.parties.find((item) => item.actorId === actorId);
    if (!party) throw new ContractSubstrateError("Party not found on the commitment proposal.", "ERR_CONTRACT_PARTY_NOT_FOUND");
    return { purpose: "econara:commitment-proposal:v1", companyId: this.companyId, contractId: proposal.contractId,
      proposalId: proposal.id, previousContractHash: proposal.previousContractHash, baseVersion: proposal.baseVersion,
      baseState: proposal.baseState, proposalHash: proposal.proposalHash, actorId, role: party.role,
    };
  }

  public async draftCoreProposal(
    contractId: string, actorId: string, expectedVersion: number, change: CommitmentProposalChange,
    publicKeys: ReadonlyMap<string, string>,
  ): Promise<CommitmentProposal> {
    await this.enforceDeadline(contractId);
    const contract = this.requireCoreContract(contractId);
    if (!canProposeCommitmentChange(contract.state, change.kind)) {
      throw new ContractSubstrateError("This commitment cannot accept that change in its current state.", "ERR_CONTRACT_STATE_CONFLICT");
    }
    if (contract.version !== expectedVersion) throw new ContractSubstrateError("The commitment version changed. Reload the current terms.", "ERR_CONTRACT_STATE_CONFLICT");
    if (change.kind === "amendment" && Date.parse(change.terms.dueDate) <= Date.now()) {
      throw new ContractSubstrateError("Choose an amended deadline in the future.", "ERR_CONTRACT_STATE_CONFLICT");
    }
    if (!contract.parties.some((party) => party.actorId === actorId) || contract.parties.some((party) => !publicKeys.has(party.actorId))) {
      throw new UnauthorizedError("Both parties need eligible signing keys for the change.", { actorId, actorRoles: [] });
    }
    const proposal: CommitmentProposal = {
      ...change, id: `proposal-${randomUUID()}`, contractId, proposerActorId: actorId,
      baseVersion: contract.version, baseState: contract.state, previousContractHash: contract.contractHash,
      proposalHash: "", state: "draft", createdAt: new Date().toISOString(),
      parties: contract.parties.map(({ actorId: partyId, role, companyId }) => ({ actorId: partyId, role, companyId, publicKeyHex: publicKeys.get(partyId)! })),
    };
    proposal.proposalHash = proposalDigest(proposal);
    const pending = this.getPendingCoreProposal(contract);
    if (pending) {
      if (pending.proposalHash === proposal.proposalHash) return pending;
      throw new ContractSubstrateError("Resolve the pending proposal before drafting another change.", "ERR_CONTRACT_STATE_CONFLICT");
    }
    await this.ledger?.appendDurable("CONTRACT_CORE_PROPOSAL_DRAFTED", {
      ...this.scopeOf(contract), contractId, proposalId: proposal.id, actorId, proposal, proposalKind: proposal.kind,
      baseVersion: proposal.baseVersion, previousContractHash: proposal.previousContractHash,
    });
    this.storeProposal(proposal);
    return structuredClone(proposal);
  }

  public proposalCanWithdraw(proposal: CommitmentProposal, actorId: string) {
    return proposal.parties.some((party) => party.actorId === actorId) &&
      (proposal.state === "proposed" || (proposal.state === "draft" && proposal.proposerActorId === actorId));
  }

  public async withdrawCoreProposal(contractId: string, proposalId: string, actorId: string): Promise<CommitmentProposal> {
    const contract = this.requireCoreContract(contractId);
    const proposal = this.getCoreProposal(contractId, proposalId);
    if (!proposal) throw new ContractSubstrateError("Commitment proposal not found.", "ERR_CONTRACT_PROPOSAL_NOT_FOUND");
    if (proposal.state === "withdrawn" && proposal.parties.some((party) => party.actorId === actorId)) return proposal;
    if (!this.proposalCanWithdraw(proposal, actorId)) throw new ContractSubstrateError("This party cannot withdraw or decline the proposal.", "ERR_CONTRACT_STATE_CONFLICT");
    proposal.state = "withdrawn";
    proposal.resolvedAt = new Date().toISOString();
    await this.ledger?.appendDurable("CONTRACT_CORE_PROPOSAL_WITHDRAWN", {
      ...this.scopeOf(contract), contractId, proposalId, actorId, proposal, proposalKind: proposal.kind,
    });
    this.storeProposal(proposal);
    return structuredClone(proposal);
  }

  public async signCoreProposal(contractId: string, proposalId: string, actorId: string, signature: string) {
    await this.enforceDeadline(contractId);
    const contract = this.requireCoreContract(contractId);
    const proposal = this.getCoreProposal(contractId, proposalId);
    if (!proposal) throw new ContractSubstrateError("Commitment proposal not found.", "ERR_CONTRACT_PROPOSAL_NOT_FOUND");
    if (proposal.parties.some((party) => party.actorId === actorId && party.signature === signature)) {
      return { contract: structuredClone(contract), proposal };
    }
    if (!this.hasCurrentProposalBase(contract, proposal) || !canProposeCommitmentChange(contract.state, proposal.kind)) {
      throw new ContractSubstrateError("The commitment changed while the proposal was pending. Reload before signing.", "ERR_CONTRACT_STATE_CONFLICT");
    }
    if (proposal.kind === "amendment" && Date.parse(proposal.terms.dueDate) <= Date.now()) {
      throw new ContractSubstrateError("The proposed deadline has elapsed. Draft an amendment with a future deadline.", "ERR_CONTRACT_STATE_CONFLICT");
    }
    const party = this.proposalSigningParty(proposal, actorId);
    if (!party) throw new ContractSubstrateError("The other party must sign in their own turn.", "ERR_CONTRACT_STATE_CONFLICT");
    if (!verifySignature(this.proposalSignaturePayload(proposal, actorId), signature, party.publicKeyHex)) {
      throw new UnauthorizedError("Invalid commitment proposal signature.", { actorId, actorRoles: [party.role] });
    }
    party.signature = signature;
    party.signedAt = new Date().toISOString();
    const details = { actorId, proposalId, proposal, proposalKind: proposal.kind, baseVersion: proposal.baseVersion,
      previousContractHash: proposal.previousContractHash };
    if (proposal.state === "draft") {
      proposal.state = "proposed";
      await this.ledger?.appendDurable("CONTRACT_CORE_PROPOSAL_SIGNED", { ...this.scopeOf(contract), contractId, ...details });
      this.storeProposal(proposal);
      return { contract: structuredClone(contract), proposal: structuredClone(proposal) };
    }
    proposal.state = "applied";
    proposal.resolvedAt = party.signedAt;
    const next = this.applySignedProposal(contract, proposal);
    proposal.resultVersion = next.version;
    proposal.resultContractHash = next.contractHash;
    const applied = await this.recordCoreState(proposal.kind === "amendment" ? "CONTRACT_AMENDMENT_COMMITTED" : "CONTRACT_TERMINATED",
      contract, next, { ...details, parentContractHash: next.parentContractHash, newVersion: next.version, newContractHash: next.contractHash,
        closedReason: next.closedReason });
    this.storeProposal(proposal);
    return { contract: applied, proposal: structuredClone(proposal) };
  }

  private applySignedProposal(contract: ExecutableContract, proposal: CommitmentProposal): ExecutableContract {
    if (proposal.kind === "termination") return {
      ...contract, state: "terminated", completedAt: proposal.resolvedAt, closedReason: "mutual_termination",
      commitments: contract.commitments.map((term) => term.status === "pending" || term.status === "locked" ? { ...term, status: "released" } : term),
    };
    const { title, terms, resourceId, amount, unit, dueDate } = proposal.terms;
    const parties = contract.parties.map((party) => ({ ...party,
      signedContractHash: party.signature ? party.signedContractHash ?? contract.contractHash : undefined,
    }));
    const version = contract.version + 1;
    const parentContractHash = contract.contractHash;
    const commitments = contract.commitments.map((term) => ({ ...term, ...(contract.state === "disputed" ? { status: term.escrowRequired ? "locked" as const : "pending" as const } : {}), resourceSpecification: resourceId, dueDate, quantity: { amount, unit } }));
    const metadata = { ...contract.metadata, title, terms };
    const contractHash = hashCanonical({ contractId: contract.id, version, parentContractHash,
      parties: parties.map(({ companyId, role, actorId, publicKeyHex }) => ({ companyId, role, actorId, publicKeyHex })),
      commitments, slaTerms: contract.slaTerms, metadata,
    });
    return { ...contract, version, parentContractHash, contractHash, commitments, metadata, parties,
      ...(contract.state === "disputed" ? { state: "active" as const, dispute: undefined, completedAt: undefined,
        closedReason: undefined } : {}) };
  }

  /**
   * Proposes an amendment, chaining the previous contract hash without mutating history.
   */
  public proposeAmendment(
    contractId: string,
    amendment: Omit<
      ContractAmendment,
      "amendmentId" | "contractId" | "amendmentIndex" | "previousContractHash" | "signatures"
    > & {
      proposerActorId?: string;
      proposerPrivateKeyHex?: string;
    }
  ): ContractAmendment {
    const contract = this.getContractOrThrow(contractId);
    if (contract.metadata?.coreCommitment === true) {
      throw new ContractSubstrateError("Scoped commitments require a bilateral proposal.", "ERR_CONTRACT_STATE_CONFLICT");
    }
    if (contract.state !== "active" && contract.state !== "countersigned") {
      throw new InvalidStateTransitionError(
        `Cannot propose amendment on contract in '${contract.state}' state`,
        {
          currentState: contract.state,
          attemptedState: "amendment_proposed",
          operationId: contractId,
          validTransitions: ["active", "countersigned"],
        }
      );
    }

    const amendmentId = `amend-${randomUUID()}`;
    const amendmentRecord: ContractAmendment = {
      amendmentId,
      contractId,
      amendmentIndex: contract.version,
      previousContractHash: contract.contractHash,
      modifiedCommitments: amendment.modifiedCommitments,
      modifiedSLATerms: amendment.modifiedSLATerms,
      signatures: [],
      effectiveDate: amendment.effectiveDate || new Date().toISOString(),
    };

    if (amendment.proposerActorId && amendment.proposerPrivateKeyHex) {
      const sig = signPayload(
        {
          amendmentId,
          contractId,
          previousContractHash: contract.contractHash,
          actorId: amendment.proposerActorId,
        },
        amendment.proposerPrivateKeyHex
      );
      amendmentRecord.signatures.push({
        actorId: amendment.proposerActorId,
        signature: sig,
        timestamp: new Date().toISOString(),
      });
    }

    this.amendments.set(amendmentId, amendmentRecord);

    this.ledger?.append("CONTRACT_AMENDMENT_PROPOSED", {
      amendmentId,
      contractId,
      version: contract.version,
      previousContractHash: contract.contractHash,
    });

    return { ...amendmentRecord };
  }

  /**
   * Counterparty signs amendment, incrementing contract version and chaining hash lineage.
   */
  public async countersignAmendment(
    amendmentId: string,
    counterpartyPrivateKeyHex: string
  ): Promise<ExecutableContract> {
    const amendment = this.amendments.get(amendmentId);
    if (!amendment) {
      throw new ContractSubstrateError(`Amendment '${amendmentId}' not found`, "ERR_AMENDMENT_NOT_FOUND");
    }

    const contract = this.getContractOrThrow(amendment.contractId);
    const counterparty = contract.parties.find((p) => p.role === "counterparty");
    if (!counterparty) {
      throw new ContractSubstrateError("Counterparty not found on contract", "ERR_COUNTERPARTY_NOT_FOUND");
    }

    const payload = {
      amendmentId,
      contractId: contract.id,
      previousContractHash: amendment.previousContractHash,
      actorId: counterparty.actorId,
    };

    const signature = signPayload(payload, counterpartyPrivateKeyHex);
    const isValid = verifySignature(payload, signature, counterparty.publicKeyHex);
    if (!isValid) {
      throw new UnauthorizedError("Invalid counterparty signature on amendment", {
        actorId: counterparty.actorId,
        actorRoles: [counterparty.role],
        details: { amendmentId },
      });
    }

    amendment.signatures.push({
      actorId: counterparty.actorId,
      signature,
      timestamp: new Date().toISOString(),
    });

    // Apply modified commitments
    if (amendment.modifiedCommitments) {
      for (const mod of amendment.modifiedCommitments) {
        if (!mod.id) continue;
        const existing = contract.commitments.find((c) => c.id === mod.id);
        if (existing) {
          Object.assign(existing, mod);
        } else {
          contract.commitments.push(mod as BilateralCommitment);
        }
      }
    }

    // Apply modified SLA terms
    if (amendment.modifiedSLATerms) {
      for (const mod of amendment.modifiedSLATerms) {
        if (!mod.id) continue;
        const existing = contract.slaTerms.find((s) => s.id === mod.id);
        if (existing) {
          Object.assign(existing, mod);
        } else {
          contract.slaTerms.push(mod as SLATerm);
        }
      }
    }

    // Increment version and hash chain lineage
    contract.version += 1;
    contract.parentContractHash = contract.contractHash;
    contract.contractHash = hashCanonical({
      contractId: contract.id,
      version: contract.version,
      parentContractHash: contract.parentContractHash,
      parties: contract.parties.map((p) => ({
        companyId: p.companyId,
        role: p.role,
        actorId: p.actorId,
        publicKeyHex: p.publicKeyHex,
      })),
      commitments: contract.commitments,
      slaTerms: contract.slaTerms,
      metadata: contract.metadata,
    });

    if (this.tracker) {
      this.tracker.recordWrite(contract.id, `contracts/${contract.id}/version`, {
        before: contract.version - 1,
        after: contract.version,
      });
    }

    await this.ledger?.appendDurable("CONTRACT_AMENDMENT_COMMITTED", {
      ...this.scopeOf(contract), contract,
      contractId: contract.id,
      amendmentId,
      newVersion: contract.version,
      parentContractHash: contract.parentContractHash,
      newContractHash: contract.contractHash,
    });

    this.eventBus?.emit("contract_amendment_committed", {
      contractId: contract.id,
      version: contract.version,
      newContractHash: contract.contractHash,
    });

    return structuredClone(contract);
  }

  // ── Helpers ──

  public getContract(contractId: string): ExecutableContract | undefined {
    const c = this.contracts.get(contractId);
    return c ? structuredClone(c) : undefined;
  }

  public listContracts(filter?: { state?: ContractFSMState; companyId?: string }): ExecutableContract[] {
    let list = Array.from(this.contracts.values());
    if (filter) {
      if (filter.state) list = list.filter((c) => c.state === filter.state);
      if (filter.companyId) {
        list = list.filter((c) => c.parties.some((p) => p.companyId === filter.companyId));
      }
    }
    return list.map((c) => structuredClone(c));
  }

  private getContractOrThrow(contractId: string): ExecutableContract {
    const contract = this.contracts.get(contractId);
    if (!contract) {
      throw new ContractSubstrateError(`Contract '${contractId}' not found`, "ERR_CONTRACT_NOT_FOUND");
    }
    return contract;
  }

  private assertTransition(contract: ExecutableContract, attemptedState: ContractFSMState): void {
    const valid = CONTRACT_STATE_TRANSITIONS[contract.state];
    if (!valid || !valid.includes(attemptedState)) {
      throw new InvalidStateTransitionError(
        `Invalid contract state transition from '${contract.state}' to '${attemptedState}'`,
        {
          currentState: contract.state,
          attemptedState,
          operationId: contract.id,
          validTransitions: valid ? Array.from(valid) : [],
        }
      );
    }
  }
}

export { ContractCommitmentEngine as ContractCommitmentSubstrate };
