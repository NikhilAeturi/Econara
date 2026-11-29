import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Principal } from "../../src/lib/core/authority";
import { generateKeyPair, signPayload, verifySignature } from "../../src/lib/crypto/keys";
import { MerkleTree, type MerkleProof } from "../../src/lib/crypto/merkle";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import type { CommitmentProposal, ExecutableContract } from "../../src/lib/contracts/types";

const companyId = "commitment-lifecycle";
const proposer = { actorId: "proposer", companyId, name: "Proposer", category: "human", operator: false, roles: [] } satisfies Principal;
const recipient = { ...proposer, actorId: "recipient", name: "Recipient" } satisfies Principal;
const proposerKey = generateKeyPair();
const recipientKey = generateKeyPair();
const publicKeys = new Map([[proposer.actorId, proposerKey.publicKey], [recipient.actorId, recipientKey.publicKey]]);
const resourceId = "available-hours";
const scope = { level: "company", companyId } as const;

function draft(runtime: ManagedCompanyRuntime, dueDate: string): ExecutableContract {
  return runtime.contracts.draftContract({
    parties: [
      { actorId: proposer.actorId, companyId, role: "proposer", publicKeyHex: proposerKey.publicKey },
      { actorId: recipient.actorId, companyId, role: "counterparty", publicKeyHex: recipientKey.publicKey },
    ],
    commitments: [{ id: "", contractId: "", providerCompanyId: companyId, receiverCompanyId: companyId,
      action: "use", resourceSpecification: resourceId, dueDate, quantity: { amount: 4, unit: "hours" }, status: "pending" }],
    slaTerms: [], metadata: { ...scope, coreCommitment: true, title: "Inspection coverage", terms: "Cover four hours." },
  });
}

async function countersign(runtime: ManagedCompanyRuntime, contract: ExecutableContract) {
  await runtime.contracts.signAndPropose(contract.id, proposerKey.privateKey);
  return runtime.contracts.countersign(contract.id, recipientKey.privateKey);
}

function signature(runtime: ManagedCompanyRuntime, proposal: CommitmentProposal, subject: Principal) {
  return signPayload(runtime.contracts.proposalSignaturePayload(proposal, subject.actorId),
    subject.actorId === proposer.actorId ? proposerKey.privateKey : recipientKey.privateKey);
}

test("amendments preserve the signed parent and take effect only after both authenticated signatures", async () => {
  const storageDir = await mkdtemp(join(tmpdir(), "econara-commitment-version-"));
  let runtime = new ManagedCompanyRuntime(companyId, { storageDir });
  const restart = async () => {
    await runtime.close();
    runtime = new ManagedCompanyRuntime(companyId, { storageDir });
    await runtime.rehydrateFromStorage();
  };
  try {
    const original = await countersign(runtime, draft(runtime, new Date(Date.now() + 60_000).toISOString()));
    const change = { kind: "amendment", terms: {
      title: "Extended inspection", terms: "Cover six hours.", amount: 6, unit: "hours", resourceId,
      dueDate: new Date(Date.now() + 120_000).toISOString(),
    } } as const;
    const proposal = await runtime.contracts.draftCoreProposal(original.id, recipient.actorId, 1, change, publicKeys);
    await assert.rejects(runtime.contracts.signCoreProposal(original.id, proposal.id, proposer.actorId,
      signature(runtime, proposal, proposer)), /own turn/);
    const changedTerms = { ...proposal, proposalHash: "0".repeat(64) };
    await assert.rejects(runtime.contracts.signCoreProposal(original.id, proposal.id, recipient.actorId,
      signature(runtime, changedTerms, recipient)), /Invalid commitment proposal signature/);
    await runtime.contracts.signCoreProposal(original.id, proposal.id, recipient.actorId, signature(runtime, proposal, recipient));
    assert.equal(runtime.contracts.getContract(original.id)?.contractHash, original.contractHash);
    await restart();
    assert.equal(runtime.contracts.getPendingCoreProposal(original)?.state, "proposed");
    const finalSignature = signature(runtime, proposal, proposer);
    const amended = await runtime.contracts.signCoreProposal(original.id, proposal.id, proposer.actorId, finalSignature);
    assert.equal(amended.contract.version, 2);
    assert.equal(amended.contract.parentContractHash, original.contractHash);
    assert.notEqual(amended.contract.contractHash, original.contractHash);
    assert.equal(amended.contract.commitments[0].quantity.amount, 6);
    assert.equal(amended.proposal.parties.filter(({ signature }) => signature).length, 2);
    assert.equal((await runtime.contracts.signCoreProposal(original.id, proposal.id, proposer.actorId, finalSignature)).contract.version, 2);
    for (const party of amended.contract.parties) {
      assert.equal(party.signedContractHash, original.contractHash);
      assert.ok(verifySignature(runtime.contracts.signaturePayload(original.id, party.role as "proposer" | "counterparty"),
        party.signature!, party.publicKeyHex));
    }
    await assert.rejects(runtime.contracts.draftCoreProposal(original.id, proposer.actorId, 1, change, publicKeys), /version changed/);

    const obsolete = await runtime.contracts.draftCoreProposal(original.id, proposer.actorId, 2, change, publicKeys);
    await runtime.contracts.signCoreProposal(original.id, obsolete.id, proposer.actorId, signature(runtime, obsolete, proposer));
    await runtime.contracts.activateWithEscrow(original.id, proposer.actorId);
    await assert.rejects(runtime.contracts.signCoreProposal(original.id, obsolete.id, recipient.actorId,
      signature(runtime, obsolete, recipient)), /changed while/);
    await assert.rejects(runtime.contracts.cancelCoreCommitment(original.id, proposer.actorId), /unsigned/);

    const termination = await runtime.contracts.draftCoreProposal(original.id, proposer.actorId, 2,
      { kind: "termination", reason: "Inspection no longer required." }, publicKeys);
    await runtime.contracts.signCoreProposal(original.id, termination.id, proposer.actorId, signature(runtime, termination, proposer));
    assert.equal(runtime.contracts.getContract(original.id)?.state, "active");
    const closed = await runtime.contracts.signCoreProposal(original.id, termination.id, recipient.actorId, signature(runtime, termination, recipient));
    assert.equal(closed.contract.state, "terminated");
    assert.equal(closed.contract.closedReason, "mutual_termination");
    await restart();
    assert.equal(runtime.contracts.getCoreProposal(original.id, proposal.id)?.state, "applied");
    assert.deepEqual(runtime.contracts.getContract(original.id), closed.contract);
    assert.ok(runtime.ledger.verifyIntegrity().isValid);
  } finally {
    await runtime.close();
    await rm(storageDir, { recursive: true, force: true });
  }
});

test("deadline enforcement is durable and signed evidence can only fulfill once before the deadline", async () => {
  const runtime = new ManagedCompanyRuntime(companyId);
  try {
    runtime.registerDynamicResource({ id: resourceId, name: "Available hours", unit: "hours", type: "custom", totalCapacity: 20 });
    const dueDate = new Date(Date.now() + 60_000).toISOString();
    const withdrawn = draft(runtime, dueDate);
    await assert.rejects(runtime.contracts.cancelCoreCommitment(withdrawn.id, recipient.actorId), /unsigned/);
    const cancelled = await runtime.contracts.cancelCoreCommitment(withdrawn.id, proposer.actorId);
    assert.equal(cancelled.closedReason, "withdrawn");
    const declined = draft(runtime, dueDate);
    await runtime.contracts.signAndPropose(declined.id, proposerKey.privateKey);
    assert.equal((await runtime.contracts.cancelCoreCommitment(declined.id, recipient.actorId)).closedReason, "declined");

    const active = await countersign(runtime, draft(runtime, dueDate));
    await runtime.contracts.activateWithEscrow(active.id, proposer.actorId);
    const future = await countersign(runtime, draft(runtime, dueDate));
    const fulfilled = await countersign(runtime, draft(runtime, dueDate));
    await runtime.contracts.activateWithEscrow(fulfilled.id, proposer.actorId);

    const operations = runtime.resourceOperations;
    const operation = await operations.transact(() => operations.request({ actor: proposer, scope, resourceId,
      amount: 4, reason: "Completed inspection coverage", idempotencyKey: "request-operation" }));
    await operations.transact(() => operations.decide({ actor: recipient, operationId: operation.id, transition: "approve", idempotencyKey: "approved-operation" }));
    await operations.transact(() => operations.decide({ actor: proposer, operationId: operation.id, transition: "fulfill", idempotencyKey: "fulfilled-operation" }));
    const receipt = operations.receipts(operation.id).at(-1)!;
    const submit = () => runtime.contracts.fulfillCoreCommitment(fulfilled.id, proposer.actorId, receipt, runtime.keyPair.publicKey);
    assert.equal((await submit()).state, "fulfilled");
    assert.equal((await submit()).state, "fulfilled");
    const [proof, ...duplicates] = runtime.ledger.getEntries().filter(({ type }) => type === "CONTRACT_FULFILLMENT_COMMITTED");
    assert.equal(duplicates.length, 0);
    assert.ok(MerkleTree.verifyProof(proof.payload.merkleProof as MerkleProof, String(proof.payload.merkleRoot)));
    await assert.rejects(runtime.contracts.fulfillCoreCommitment(active.id, proposer.actorId, receipt, runtime.keyPair.publicKey), /already provides evidence/);

    await runtime.contracts.enforceDeadlines(Date.parse(dueDate));
    await runtime.contracts.enforceDeadlines(Date.parse(dueDate));
    assert.equal(runtime.contracts.getContract(active.id)?.closedReason, "deadline_breached");
    assert.equal(runtime.contracts.getContract(future.id)?.state, "expired");
    assert.equal(runtime.ledger.getEntries().filter(({ type }) => type === "CONTRACT_DEADLINE_MISSED").length, 2);
    await assert.rejects(runtime.contracts.activateWithEscrow(future.id, proposer.actorId), /expired/);
    assert.ok(runtime.ledger.verifyIntegrity().isValid);
  } finally {
    await runtime.close();
  }
});
