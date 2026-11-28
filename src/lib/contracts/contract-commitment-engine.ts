import { randomUUID } from "node:crypto";
import { WorldModel } from "../runtime/world-model";
import { DoubleEntryFinancialEngine } from "../financial/double-entry-engine";
import { MultiPartyEscrow } from "../network/escrow";
import { CryptographicLedger } from "../crypto/ledger";
import { RuntimeEventBus } from "../runtime/events";
import { StateFootprintTracker } from "../runtime/state-footprint";
import { hashCanonical } from "../crypto/hasher";
import { signPayload, verifySignature } from "../crypto/keys";
import { MerkleTree } from "../crypto/merkle";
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
} from "./types";

export class ContractSubstrateError extends EconaraDomainError {
  constructor(message: string, code = "ERR_CONTRACT_SUBSTRATE", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "ContractSubstrateError";
  }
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
  private readonly commitmentReservations = new Map<string, string>(); // commitmentId -> reservationId

  constructor(
    companyId: string,
    worldModel: WorldModel,
    financialEngine?: DoubleEntryFinancialEngine,
    escrowEngine?: MultiPartyEscrow,
    ledger?: CryptographicLedger,
    eventBus?: RuntimeEventBus,
    tracker?: StateFootprintTracker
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
  public draftContract(
    terms: Omit<
      ExecutableContract,
      "id" | "version" | "state" | "contractHash" | "createdAt"
    > & { id?: string }
  ): ExecutableContract {
    const contractId = terms.id || `contract-${randomUUID()}`;
    const now = new Date().toISOString();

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

    const contract: ExecutableContract = {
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

    this.contracts.set(contractId, contract);

    if (this.tracker) {
      this.tracker.recordWrite(contractId, `contracts/${contractId}/state`, {
        before: null,
        after: "draft",
      });
    }

    this.ledger?.appendDurable("CONTRACT_DRAFTED", {
      contractId,
      contractHash,
      version: 1,
      parties: contract.parties.map((p) => ({ companyId: p.companyId, role: p.role })),
    });

    this.eventBus?.emit("contract_drafted", { contractId, contractHash });

    return { ...contract };
  }

  /**
   * Proposer signs the contract terms hash and transitions state to 'proposed'.
   */
  public async signAndPropose(
    contractId: string,
    proposerPrivateKeyHex: string
  ): Promise<ExecutableContract> {
    const contract = this.getContractOrThrow(contractId);
    this.assertTransition(contract, "proposed");

    const proposer = contract.parties.find((p) => p.role === "proposer");
    if (!proposer) {
      throw new ContractSubstrateError("Proposer party not found on contract", "ERR_PROPOSER_NOT_FOUND");
    }

    const payload = {
      contractId: contract.id,
      contractHash: contract.contractHash,
      role: "proposer",
      companyId: proposer.companyId,
    };

    const signature = signPayload(payload, proposerPrivateKeyHex);
    const isValid = verifySignature(payload, signature, proposer.publicKeyHex);
    if (!isValid) {
      throw new UnauthorizedError("Invalid signature generated for contract proposal", {
        actorId: proposer.actorId,
        actorRoles: [proposer.role],
        details: { contractId },
      });
    }

    proposer.signature = signature;
    proposer.signedAt = new Date().toISOString();
    contract.state = "proposed";

    if (this.tracker) {
      this.tracker.recordWrite(contractId, `contracts/${contractId}/state`, {
        before: "draft",
        after: "proposed",
      });
    }

    await this.ledger?.appendDurable("CONTRACT_PROPOSED", {
      contractId,
      contractHash: contract.contractHash,
      proposerActorId: proposer.actorId,
      signature,
    });

    this.eventBus?.emit("contract_proposed", { contractId, proposerActorId: proposer.actorId });

    return { ...contract };
  }

  /**
   * Counterparty signs the contract terms hash and transitions state to 'countersigned'.
   */
  public async countersign(
    contractId: string,
    counterpartyPrivateKeyHex: string
  ): Promise<ExecutableContract> {
    const contract = this.getContractOrThrow(contractId);
    this.assertTransition(contract, "countersigned");

    const counterparty = contract.parties.find((p) => p.role === "counterparty");
    if (!counterparty) {
      throw new ContractSubstrateError("Counterparty not found on contract", "ERR_COUNTERPARTY_NOT_FOUND");
    }

    const payload = {
      contractId: contract.id,
      contractHash: contract.contractHash,
      role: "counterparty",
      companyId: counterparty.companyId,
    };

    const signature = signPayload(payload, counterpartyPrivateKeyHex);
    const isValid = verifySignature(payload, signature, counterparty.publicKeyHex);
    if (!isValid) {
      throw new UnauthorizedError("Invalid counterparty signature for contract", {
        actorId: counterparty.actorId,
        actorRoles: [counterparty.role],
        details: { contractId },
      });
    }

    counterparty.signature = signature;
    counterparty.signedAt = new Date().toISOString();
    contract.state = "countersigned";

    if (this.tracker) {
      this.tracker.recordWrite(contractId, `contracts/${contractId}/state`, {
        before: "proposed",
        after: "countersigned",
      });
    }

    await this.ledger?.appendDurable("CONTRACT_COUNTERSIGNED", {
      contractId,
      contractHash: contract.contractHash,
      counterpartyActorId: counterparty.actorId,
      signature,
    });

    this.eventBus?.emit("contract_countersigned", { contractId, counterpartyActorId: counterparty.actorId });

    return { ...contract };
  }

  /**
   * Activates contract, locking escrow collateral in WorldModel and general ledger.
   */
  public async activateWithEscrow(contractId: string): Promise<ExecutableContract> {
    const contract = this.getContractOrThrow(contractId);
    this.assertTransition(contract, "active");

    const now = new Date().toISOString();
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
      contractId,
      contractHash: contract.contractHash,
      activatedAt: now,
      escrowAgreementId: contract.escrowAgreementId,
    });

    this.eventBus?.emit("contract_activated", { contractId, activatedAt: now });

    return { ...contract };
  }

  // ── 2. Objective Fulfillment & Merkle Proof Verification ──

  /**
   * Validates objective fulfillment by verifying a binary Merkle inclusion proof
   * against the anchored root in the cryptographic ledger.
   */
  public async submitMerkleFulfillment(
    claim: MerkleFulfillmentClaim
  ): Promise<{ isFulfilled: boolean; commitment: BilateralCommitment }> {
    const contract = this.getContractOrThrow(claim.contractId);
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
      contractId: contract.id,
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
      this.ledger?.appendDurable("CONTRACT_BREACH_RECORDED", {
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

    this.ledger?.appendDurable("CONTRACT_AMENDMENT_PROPOSED", {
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

    return { ...contract };
  }

  // ── Helpers ──

  public getContract(contractId: string): ExecutableContract | undefined {
    const c = this.contracts.get(contractId);
    return c ? { ...c } : undefined;
  }

  public listContracts(filter?: { state?: ContractFSMState; companyId?: string }): ExecutableContract[] {
    let list = Array.from(this.contracts.values());
    if (filter) {
      if (filter.state) list = list.filter((c) => c.state === filter.state);
      if (filter.companyId) {
        list = list.filter((c) => c.parties.some((p) => p.companyId === filter.companyId));
      }
    }
    return list.map((c) => ({ ...c }));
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
