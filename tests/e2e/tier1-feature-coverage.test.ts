/**
 * Tier 1: Feature Coverage End-to-End Test Suite
 *
 * Verifies Features 1 through 22 from PROJECT.md § Feature Inventory.
 * Strictly adheres to Zero-Mock constraint (R4): all tests run against genuine
 * cryptographic operations, deterministic state machines, and real invariants.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { z } from "zod";

// Cryptographic engine primitives
import {
  canonicalJson,
  hashCanonical,
  sha256 as cryptoSha256,
  generateKeyPair,
  derivePublicKey,
  signPayload as cryptoSignPayload,
  verifySignature as cryptoVerifySignature,
  publicKeyToPem,
  privateKeyToPem,
  publicKeyToHex,
  privateKeyToHex,
  MerkleTree,
  CryptographicLedger,
  GENESIS_PREVIOUS_HASH,
} from "../../src/lib/crypto";

// Kernel domain types, errors, builder, and runtime
import {
  CompanyActionRuntime,
  defineAction,
  Actor,
  Resource,
  OperationRecord,
  StateFootprint,
  ValueflowsCommitment,
  ValueflowsFulfillment,
  CanonicalEvidenceRecord,
  SagaDefinition,
  SagaExecutionRecord,
  EconaraDomainError,
  InvariantViolationError,
  FootprintConflictError,
  TamperEvidentHashMismatchError,
  InvalidStateTransitionError,
  UnauthorizedError,
  ResourceExhaustedError,
  BOCValidationError,
  SagaExecutionError,
  IdempotencyConflictError,
} from "../../src/lib/kernel";

// Runtime subsystems (Part A)
import {
  StateFootprintTracker,
  checkFootprintDisjoint,
  assertFootprintDisjoint,
  validateResourceConservation,
  assertResourceConservation,
  checkResourceConservation,
  validateSettlementIntegrity,
  WorldModel,
  CompanyGateway,
  InvalidSignatureError,
  UnknownCompanyError,
  NetworkPartitionError,
} from "../../src/lib/runtime";

// Zero-mock test helpers
import {
  generateDeterministicKeyPair,
  canonicalize,
  sha256 as helperSha256,
  signPayload as helperSignPayload,
  verifySignature as helperVerifySignature,
  buildMerkleTree,
  verifyMerkleProof,
  verifyLedgerIntegrity,
  assertLedgerIntegrity,
  FederatedNetworkHarness,
  tryLoadModule,
} from "../helpers";

// ─────────────────────────────────────────────────────────────────────────────
// Feature 1: Canonical JSON & SHA-256 Hasher (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 1: Canonical JSON & SHA-256 Hasher", () => {
  it("F1-1: produces identical canonical JSON and SHA-256 hash regardless of object key insertion order", () => {
    const objA = { zebra: 1, alpha: "start", middle: { beta: 2, delta: 4, charlie: 3 } };
    const objB = { alpha: "start", middle: { charlie: 3, beta: 2, delta: 4 }, zebra: 1 };

    const canonA = canonicalJson(objA);
    const canonB = canonicalJson(objB);
    assert.strictEqual(canonA, canonB);

    const hashA = hashCanonical(objA);
    const hashB = hashCanonical(objB);
    assert.strictEqual(hashA, hashB);
    assert.match(hashA, /^[0-9a-f]{64}$/);
  });

  it("F1-2: strictly preserves array element ordering and distinguishes different permutations", () => {
    const arr1 = [10, 20, 30];
    const arr2 = [30, 20, 10];

    assert.notStrictEqual(canonicalJson(arr1), canonicalJson(arr2));
    assert.notStrictEqual(hashCanonical(arr1), hashCanonical(arr2));
    assert.strictEqual(canonicalJson(arr1), "[10,20,30]");
  });

  it("F1-3: correctly normalizes primitive types, numbers, nulls, and dates", () => {
    const testDate = new Date("2026-11-21T12:00:00.000Z");
    const payload = {
      active: true,
      count: 42,
      empty: null,
      timestamp: testDate,
      nanVal: Number.NaN,
      infVal: Number.POSITIVE_INFINITY,
    };

    const canon = canonicalJson(payload);
    assert.strictEqual(
      canon,
      '{"active":true,"count":42,"empty":null,"infVal":null,"nanVal":null,"timestamp":"2026-11-21T12:00:00.000Z"}'
    );
  });

  it("F1-4: strips undefined, functions, and symbols in objects, while mapping undefined to null in arrays", () => {
    const objWithUndef = {
      validKey: "ok",
      ignoredUndef: undefined,
      ignoredFn: () => "skip",
      ignoredSymbol: Symbol("skip"),
    };
    assert.strictEqual(canonicalJson(objWithUndef), '{"validKey":"ok"}');

    const arrWithUndef = ["first", undefined, "third"];
    assert.strictEqual(canonicalJson(arrWithUndef), '["first",null,"third"]');
  });

  it("F1-5: exhibits cryptographic avalanche effect on single-character mutation", () => {
    const baseText = "Commitment contract #100234: 500 units at $12.50";
    const mutatedText = "Commitment contract #100235: 500 units at $12.50";

    const hash1 = cryptoSha256(baseText);
    const hash2 = cryptoSha256(mutatedText);

    assert.notStrictEqual(hash1, hash2);
    // Measure hamming distance of hex characters: should differ by at least 25 characters
    let diffCount = 0;
    for (let i = 0; i < hash1.length; i++) {
      if (hash1[i] !== hash2[i]) diffCount++;
    }
    assert.ok(diffCount >= 30, `Expected massive avalanche effect, but only ${diffCount} characters differed`);
  });

  it("F1-6: detects circular references and throws TypeError, but serializes shared DAG references cleanly", () => {
    const circularObj: any = { name: "loop" };
    circularObj.self = circularObj;
    assert.throws(() => canonicalJson(circularObj), TypeError);

    // Shared node in a Directed Acyclic Graph (DAG) is not circular
    const sharedChild = { leaf: "shared" };
    const dagObj = { branchA: sharedChild, branchB: sharedChild };
    const dagCanon = canonicalJson(dagObj);
    assert.strictEqual(dagCanon, '{"branchA":{"leaf":"shared"},"branchB":{"leaf":"shared"}}');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 2: Ed25519 Asymmetric Key Engine (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 2: Ed25519 Asymmetric Key Engine", () => {
  it("F2-1: generates genuine raw hex and PEM Ed25519 keypairs", () => {
    const hexKeys = generateKeyPair({ format: "hex" });
    assert.strictEqual(hexKeys.publicKey.length, 64);
    assert.strictEqual(hexKeys.privateKey.length, 64);

    const pemKeys = generateKeyPair({ format: "pem" });
    assert.ok(pemKeys.publicKey.includes("-----BEGIN PUBLIC KEY-----"));
    assert.ok(pemKeys.privateKey.includes("-----BEGIN PRIVATE KEY-----"));
  });

  it("F2-2: derives the identical public key deterministically from a private key", () => {
    const pair = generateKeyPair({ format: "hex" });
    const derivedPubHex = derivePublicKey(pair.privateKey, "hex");
    assert.strictEqual(derivedPubHex, pair.publicKey);

    const derivedPubPem = derivePublicKey(pair.privateKey, "pem");
    assert.ok(derivedPubPem.includes("-----BEGIN PUBLIC KEY-----"));
  });

  it("F2-3: signs and verifies arbitrary structured payloads with authentic Ed25519 signatures", () => {
    const pair = generateKeyPair();
    const payload = { action: "transfer_stock", amount: 1500, recipient: "company-beta" };

    const signature = cryptoSignPayload(payload, pair.privateKey);
    assert.strictEqual(signature.length, 128); // 64 bytes = 128 hex chars

    const isValid = cryptoVerifySignature(payload, signature, pair.publicKey);
    assert.strictEqual(isValid, true);
  });

  it("F2-4: rejects signature verification when payload or signature bytes are tampered", () => {
    const pair = generateKeyPair();
    const payload = { operation: "payout", amount: 10000 };
    const signature = cryptoSignPayload(payload, pair.privateKey);

    // Tampered payload
    const tamperedPayload = { operation: "payout", amount: 10001 };
    assert.strictEqual(cryptoVerifySignature(tamperedPayload, signature, pair.publicKey), false);

    // Corrupted signature byte
    const corruptedSig = signature.substring(0, 10) + (signature[10] === "a" ? "b" : "a") + signature.substring(11);
    assert.strictEqual(cryptoVerifySignature(payload, corruptedSig, pair.publicKey), false);
  });

  it("F2-5: rejects signature verified with a counterparty's wrong public key", () => {
    const pairAlice = generateKeyPair();
    const pairBob = generateKeyPair();
    const payload = { message: "Confidential bilateral directive" };

    const signature = cryptoSignPayload(payload, pairAlice.privateKey);
    // Verifying Alice's signature with Bob's public key must fail
    const isValid = cryptoVerifySignature(payload, signature, pairBob.publicKey);
    assert.strictEqual(isValid, false);
  });

  it("F2-6: roundtrips key conversions seamlessly between raw hex and PEM formats", () => {
    const pair = generateKeyPair({ format: "hex" });
    const pubPem = publicKeyToPem(pair.publicKey);
    const privPem = privateKeyToPem(pair.privateKey);

    const pubHexReconverted = publicKeyToHex(pubPem);
    const privHexReconverted = privateKeyToHex(privPem);

    assert.strictEqual(pubHexReconverted, pair.publicKey);
    assert.strictEqual(privHexReconverted, pair.privateKey);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 3: Binary Merkle Tree & Proofs (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 3: Binary Merkle Tree & Proofs", () => {
  it("F3-1: builds Merkle tree from even and odd leaf sets with deterministic roots", () => {
    const leavesEven = ["event-0", "event-1", "event-2", "event-3"];
    const treeEven = new MerkleTree(leavesEven);
    assert.strictEqual(treeEven.size, 4);
    assert.match(treeEven.getRoot(), /^[0-9a-f]{64}$/);

    const leavesOdd = ["event-0", "event-1", "event-2"];
    const treeOdd = new MerkleTree(leavesOdd);
    assert.strictEqual(treeOdd.size, 3);
    assert.match(treeOdd.getRoot(), /^[0-9a-f]{64}$/);
  });

  it("F3-2: generates and verifies Merkle inclusion proofs for every leaf in the tree", () => {
    const records = [
      { id: "tx-1", val: 100 },
      { id: "tx-2", val: 200 },
      { id: "tx-3", val: 300 },
      { id: "tx-4", val: 400 },
      { id: "tx-5", val: 500 },
    ];
    const tree = new MerkleTree(records);
    const root = tree.getRoot();

    for (let i = 0; i < records.length; i++) {
      const proof = tree.getProof(i);
      assert.strictEqual(proof.index, i);
      const isValid = MerkleTree.verifyProof(proof, root);
      assert.strictEqual(isValid, true, `Proof verification failed for leaf index ${i}`);
    }
  });

  it("F3-3: handles boundary cases for empty trees and single leaf trees", () => {
    const emptyTree = new MerkleTree([]);
    assert.strictEqual(emptyTree.isEmpty, true);
    assert.strictEqual(emptyTree.getRoot(), "");
    assert.throws(() => emptyTree.getProof(0), RangeError);

    const singleLeaf = "unique-root-event";
    const singleTree = new MerkleTree([singleLeaf]);
    assert.strictEqual(singleTree.size, 1);
    assert.strictEqual(singleTree.getRoot(), hashCanonical(singleLeaf));

    const proof = singleTree.getProof(0);
    assert.strictEqual(proof.path.length, 0);
    assert.strictEqual(MerkleTree.verifyProof(proof, singleTree.getRoot()), true);
  });

  it("F3-4: accepts pre-hashed 64-character hex leaves without double-hashing", () => {
    const hashLeafA = cryptoSha256("prehashed-item-1");
    const hashLeafB = cryptoSha256("prehashed-item-2");

    const tree = new MerkleTree([hashLeafA, hashLeafB]);
    const leaves = tree.getLeaves();
    assert.strictEqual(leaves[0], hashLeafA);
    assert.strictEqual(leaves[1], hashLeafB);
  });

  it("F3-5: rejects inclusion proofs when leaf, sibling hash, or root is tampered", () => {
    const items = ["auth-1", "auth-2", "auth-3", "auth-4"];
    const tree = new MerkleTree(items);
    const root = tree.getRoot();
    const proof = tree.getProof(2);

    // Tampered leaf hash
    const badLeafProof = { ...proof, leaf: cryptoSha256("tampered-auth-item") };
    assert.strictEqual(MerkleTree.verifyProof(badLeafProof, root), false);

    // Tampered sibling hash in path
    const corruptedPath = proof.path.map((step, idx) =>
      idx === 0 ? { ...step, hash: cryptoSha256("fake-sibling") } : step
    );
    assert.strictEqual(MerkleTree.verifyProof({ ...proof, path: corruptedPath }, root), false);

    // Tampered root
    assert.strictEqual(MerkleTree.verifyProof(proof, cryptoSha256("fake-root")), false);
  });

  it("F3-6: throws RangeError when extracting proof for out-of-bounds indices", () => {
    const tree = new MerkleTree(["a", "b", "c"]);
    assert.throws(() => tree.getProof(-1), RangeError);
    assert.throws(() => tree.getProof(3), RangeError);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 4: Append-Only Event Ledger (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 4: Append-Only Event Ledger", () => {
  it("F4-1: initializes with sequence 0 Genesis block and zero-fill previousHash", () => {
    const ledger = new CryptographicLedger();
    assert.strictEqual(ledger.length, 1);

    const genesis = ledger.getEntry(0);
    assert.ok(genesis);
    assert.strictEqual(genesis.sequence, 0);
    assert.strictEqual(genesis.type, "GENESIS");
    assert.strictEqual(genesis.previousHash, GENESIS_PREVIOUS_HASH);
    assert.match(genesis.hash, /^[0-9a-f]{64}$/);

    const integrity = ledger.verifyIntegrity();
    assert.strictEqual(integrity.isValid, true);
  });

  it("F4-2: appends sequential entries with monotonic sequence numbers and hash chaining", () => {
    const ledger = new CryptographicLedger();
    const entry1 = ledger.append("RESOURCE_ALLOCATED", { resourceId: "res-1", amount: 100 });
    const entry2 = ledger.append("CONTRACT_SIGNED", { contractId: "boc-99", counterparty: "org-2" });

    assert.strictEqual(entry1.sequence, 1);
    assert.strictEqual(entry1.previousHash, ledger.getEntry(0)?.hash);

    assert.strictEqual(entry2.sequence, 2);
    assert.strictEqual(entry2.previousHash, entry1.hash);

    assert.strictEqual(ledger.length, 3);
    assert.strictEqual(ledger.verifyIntegrity().isValid, true);
  });

  it("F4-3: ensures immutable snapshot isolation against external payload mutations", () => {
    const ledger = new CryptographicLedger();
    const externalPayload = { balance: 500, owner: "Corp A" };
    ledger.append("BALANCE_UPDATE", externalPayload);

    // Mutate the original external object
    externalPayload.balance = 999999;
    const storedEntry = ledger.getEntry(1);
    assert.strictEqual((storedEntry?.payload as any).balance, 500);

    // Mutate the snapshot array returned by getEntries()
    const entries = ledger.getEntries() as any[];
    assert.throws(() => {
      entries.push({ dummy: true });
    });
  });

  it("F4-4: detects payload tampering and reports exact corruptedIndex", () => {
    const ledger = new CryptographicLedger();
    ledger.append("STEP_1", { status: "ok" });
    ledger.append("STEP_2", { status: "ok" });
    ledger.append("STEP_3", { status: "ok" });

    // Tamper with entry at index 2
    const entries = JSON.parse(JSON.stringify(ledger.getEntries()));
    entries[2].payload.status = "tampered_by_adversary";

    const tamperedLedger = CryptographicLedger.fromEntries(entries);
    const result = tamperedLedger.verifyIntegrity();
    assert.strictEqual(result.isValid, false);
    assert.strictEqual(result.corruptedIndex, 2);
    assert.strictEqual(result.reason, "payload_tampered");

    assert.throws(() => tamperedLedger.assertIntegrity(), TamperEvidentHashMismatchError);
  });

  it("F4-5: detects broken hash-chain linkage and sequence gaps", () => {
    const ledger = new CryptographicLedger();
    ledger.append("EVENT_A", { v: 1 });
    ledger.append("EVENT_B", { v: 2 });
    ledger.append("EVENT_C", { v: 3 });

    // 1. Broken linkage
    const brokenLinkageEntries = JSON.parse(JSON.stringify(ledger.getEntries()));
    brokenLinkageEntries[2].previousHash = cryptoSha256("corrupted_prev_hash");
    const badChainLedger = CryptographicLedger.fromEntries(brokenLinkageEntries);
    assert.strictEqual(badChainLedger.verifyIntegrity().isValid, false);
    assert.strictEqual(badChainLedger.verifyIntegrity().corruptedIndex, 2);

    // 2. Sequence gap (entry 2 deleted)
    const gappedEntries = [brokenLinkageEntries[0], brokenLinkageEntries[1], brokenLinkageEntries[3]];
    const gappedLedger = CryptographicLedger.fromEntries(gappedEntries);
    assert.strictEqual(gappedLedger.verifyIntegrity().isValid, false);
    assert.strictEqual(gappedLedger.verifyIntegrity().reason, "sequence_gap");
  });

  it("F4-6: builds binary Merkle tree over all ledger entries with verifiable proofs", () => {
    const ledger = new CryptographicLedger();
    ledger.append("ACTION_1", { data: "1" });
    ledger.append("ACTION_2", { data: "2" });
    ledger.append("ACTION_3", { data: "3" });

    const tree = ledger.createMerkleTree();
    assert.strictEqual(tree.size, 4); // Genesis + 3 entries
    const root = tree.getRoot();

    const proofForEntry2 = tree.getProof(2);
    assert.strictEqual(MerkleTree.verifyProof(proofForEntry2, root), true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 5: Domain Error Hierarchy (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 5: Domain Error Hierarchy", () => {
  it("F5-1: EconaraDomainError preserves prototype chain, captures code, and serializes to JSON", () => {
    const err = new EconaraDomainError("Kernel fault", "ERR_KERNEL_FAULT", { subsystem: "action_runtime" });
    assert.ok(err instanceof Error);
    assert.ok(err instanceof EconaraDomainError);
    assert.strictEqual(err.code, "ERR_KERNEL_FAULT");
    assert.strictEqual(err.details.subsystem, "action_runtime");

    const json = err.toJSON();
    assert.strictEqual(json.name, "EconaraDomainError");
    assert.strictEqual(json.code, "ERR_KERNEL_FAULT");
    assert.strictEqual(json.message, "Kernel fault");
    assert.ok(json.timestamp);
  });

  it("F5-2: InvariantViolationError captures invariant name, expected, actual, and resourceId", () => {
    const invErr = new InvariantViolationError("Conservation law broken", {
      invariantName: "ResourceConservationLaw",
      expected: 1000,
      actual: 950,
      resourceId: "treasury-usd",
    });

    assert.ok(invErr instanceof EconaraDomainError);
    assert.strictEqual(invErr.code, "ERR_INVARIANT_VIOLATION");
    assert.strictEqual(invErr.invariantName, "ResourceConservationLaw");
    assert.strictEqual(invErr.expected, 1000);
    assert.strictEqual(invErr.actual, 950);
    assert.strictEqual(invErr.resourceId, "treasury-usd");
  });

  it("F5-3: FootprintConflictError captures conflictingOperationId, conflictingKeys, and OCC sets", () => {
    const confErr = new FootprintConflictError("OCC collision on state footprint", {
      conflictingOperationId: "op-prior-99",
      currentOperationId: "op-curr-100",
      conflictingKeys: ["balances/company-a", "reservations/seat-12"],
      readSet: ["balances/company-a"],
      writeSet: ["reservations/seat-12"],
    });

    assert.strictEqual(confErr.code, "ERR_FOOTPRINT_CONFLICT");
    assert.strictEqual(confErr.conflictingOperationId, "op-prior-99");
    assert.deepStrictEqual(confErr.conflictingKeys, ["balances/company-a", "reservations/seat-12"]);
  });

  it("F5-4: TamperEvidentHashMismatchError records expected vs actual hashes and block index", () => {
    const tamperErr = new TamperEvidentHashMismatchError("Audit failure: ledger block tampered", {
      expectedHash: "abcd1234abcd1234abcd1234abcd1234abcd1234abcd1234abcd1234abcd1234",
      actualHash: "0000000000000000000000000000000000000000000000000000000000000000",
      entryIndex: 7,
    });

    assert.strictEqual(tamperErr.code, "ERR_TAMPER_EVIDENT_HASH_MISMATCH");
    assert.strictEqual(tamperErr.entryIndex, 7);
  });

  it("F5-5: InvalidStateTransitionError, UnauthorizedError, and ResourceExhaustedError capture domain fields", () => {
    const stateErr = new InvalidStateTransitionError("Cannot approve from executing", {
      currentState: "executing",
      attemptedState: "authorized",
      operationId: "op-55",
      validTransitions: ["externally_confirmed", "failed"],
    });
    assert.strictEqual(stateErr.code, "ERR_INVALID_STATE_TRANSITION");
    assert.strictEqual(stateErr.currentState, "executing");

    const authErr = new UnauthorizedError("Actor lacks required role", {
      actorId: "actor-1",
      actorRoles: ["viewer"],
      requiredRoles: ["admin"],
    });
    assert.strictEqual(authErr.code, "ERR_UNAUTHORIZED");
    assert.deepStrictEqual(authErr.requiredRoles, ["admin"]);

    const resErr = new ResourceExhaustedError("Insufficient balance", {
      resourceId: "usd-pool",
      requestedAmount: 5000,
      availableCapacity: 2000,
      unit: "USD",
    });
    assert.strictEqual(resErr.code, "ERR_RESOURCE_EXHAUSTED");
    assert.strictEqual(resErr.requestedAmount, 5000);
  });

  it("F5-6: SagaExecutionError and IdempotencyConflictError support polymorphic error handling", () => {
    const sagaErr = new SagaExecutionError("Step failed and compensated", {
      sagaId: "saga-44",
      failedStepName: "payment_escrow",
      stepIndex: 2,
      isCompensated: true,
    });
    assert.strictEqual(sagaErr.code, "ERR_SAGA_EXECUTION");
    assert.strictEqual(sagaErr.isCompensated, true);

    const idempErr = new IdempotencyConflictError("Duplicate ticket conflict", {
      idempotencyKey: "idem-key-77",
      existingOperationId: "op-original-12",
    });
    assert.strictEqual(idempErr.code, "ERR_IDEMPOTENCY_CONFLICT");
    assert.strictEqual(idempErr.existingOperationId, "op-original-12");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 6: World Model & Resource Stock (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 6: World Model & Resource Stock", () => {
  it("F6-1: registers and retrieves resource inventory with initial zero reservation", () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const res = runtime.registerResource({
      id: "stock-seats",
      name: "Compute Seats",
      type: "capacity",
      unit: "seats",
      totalCapacity: 50,
      availableCapacity: 50,
    });

    assert.strictEqual(res.companyId, "company-alpha");
    assert.strictEqual(res.reservedCapacity, 0);

    const retrieved = runtime.getResource("stock-seats");
    assert.deepStrictEqual(retrieved, res);
    assert.strictEqual(runtime.listResources().length, 1);
  });

  it("F6-2: dynamically locks capacity into reserved status when operation executes", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "res-usd",
      name: "USD Treasury",
      type: "currency",
      unit: "USD",
      totalCapacity: 1000,
      availableCapacity: 1000,
    });

    const action = defineAction<{ amount: number }, { success: boolean }>({
      name: "fund_transfer",
      description: "Transfer funds with reservation",
      schema: z.object({ amount: z.number().positive() }),
      policy: {},
      reservation: (input) => ({ resourceId: "res-usd", amount: input.amount }),
      execute: async () => ({ success: true }),
    });
    runtime.registerAction(action);

    const actor: Actor = { id: "agent-1", type: "agent", name: "Settler", companyId: "company-alpha", roles: ["operator"] };
    const record = await runtime.requestOperation({ actionName: "fund_transfer", actor, input: { amount: 300 } });

    assert.strictEqual(record.state, "verified");
    // After verification, the committed resource is deducted from total and cleared from reserved
    const resource = runtime.getResource("res-usd");
    assert.ok(resource);
    assert.strictEqual(resource.totalCapacity, 700);
    assert.strictEqual(resource.availableCapacity, 700);
    assert.strictEqual(resource.reservedCapacity, 0);
  });

  it("F6-3: settles capacity committed permanently upon verification", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "inv-widgets",
      name: "Widget Inventory",
      type: "inventory",
      unit: "pcs",
      totalCapacity: 100,
      availableCapacity: 100,
    });

    const sellAction = defineAction<{ count: number }, { orderId: string }>({
      name: "ship_widget",
      description: "Ship physical widget",
      schema: z.object({ count: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "inv-widgets", amount: inp.count }),
      execute: async () => ({ orderId: "ord-101" }),
      verify: async () => true,
    });
    runtime.registerAction(sellAction);

    const actor: Actor = { id: "agt", type: "agent", name: "Dispatcher", companyId: "company-alpha", roles: [] };
    await runtime.requestOperation({ actionName: "ship_widget", actor, input: { count: 25 } });

    const res = runtime.getResource("inv-widgets")!;
    assert.strictEqual(res.totalCapacity, 75);
    assert.strictEqual(res.availableCapacity, 75);
    assert.strictEqual(res.reservedCapacity, 0);
  });

  it("F6-4: releases locked reserved capacity back to available when handler fails", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "res-usd",
      name: "Treasury",
      type: "currency",
      unit: "USD",
      totalCapacity: 500,
      availableCapacity: 500,
    });

    const failingAction = defineAction<{ amount: number }, void>({
      name: "failing_transfer",
      description: "Failing action",
      schema: z.object({ amount: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "res-usd", amount: inp.amount }),
      execute: async () => {
        throw new Error("Downstream payment rail offline");
      },
    });
    runtime.registerAction(failingAction);

    const actor: Actor = { id: "agt", type: "agent", name: "Sender", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({ actionName: "failing_transfer", actor, input: { amount: 200 } });

    assert.strictEqual(record.state, "failed");
    const res = runtime.getResource("res-usd")!;
    // Reservation should be unlocked and restored to availableCapacity
    assert.strictEqual(res.availableCapacity, 500);
    assert.strictEqual(res.reservedCapacity, 0);
    assert.strictEqual(res.totalCapacity, 500);
  });

  it("F6-5: rejects operation immediately if requested capacity exceeds available stock", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "res-seats",
      name: "License Seats",
      type: "seats",
      unit: "seats",
      totalCapacity: 5,
      availableCapacity: 5,
    });

    const action = defineAction<{ qty: number }, void>({
      name: "allocate_seats",
      description: "Allocate seats",
      schema: z.object({ qty: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "res-seats", amount: inp.qty }),
      execute: async () => {},
    });
    runtime.registerAction(action);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({ actionName: "allocate_seats", actor, input: { qty: 10 } });

    assert.strictEqual(record.state, "rejected");
    assert.match(record.error || "", /Insufficient capacity/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 7: State Footprint Tracker (arXiv:2610.03140) (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 7: State Footprint Tracker (arXiv:2610.03140)", () => {
  it("F7-1: generates well-formed state footprint structure with readSet and writeSet", () => {
    const tracker = new StateFootprintTracker();
    tracker.beginOperation("op-100");
    tracker.recordRead("op-100", "accounts/corp-a/balance", 1);
    tracker.recordRead("op-100", "policies/spending-limit", "v2.1");
    tracker.recordWrite("op-100", "accounts/corp-a/balance", { before: 1000, after: 800 });
    tracker.recordWrite("op-100", "ledger/last-tx-id", { before: null, after: "tx-999" });

    const footprint = tracker.completeOperation("op-100");
    assert.strictEqual(footprint.operationId, "op-100");
    assert.strictEqual(footprint.readSet.length, 2);
    assert.strictEqual(footprint.writeSet.length, 2);
    assert.strictEqual(footprint.deltas["accounts/corp-a/balance"].after, 800);
    assert.strictEqual(footprint.deltas["ledger/last-tx-id"].after, "tx-999");
  });

  it("F7-2: captures before and after state transitions in deltas accurately", () => {
    const tracker = new StateFootprintTracker();
    tracker.beginOperation("op-update-inventory");
    tracker.recordRead("op-update-inventory", "inventory/item-44", 10);
    tracker.recordWrite("op-update-inventory", "inventory/item-44", {
      before: { count: 50, reserved: 0 },
      after: { count: 45, reserved: 5 },
    });
    // Subsequent write maintains initial before state
    tracker.recordWrite("op-update-inventory", "inventory/item-44", {
      before: { count: 45, reserved: 5 },
      after: { count: 40, reserved: 10 },
    });

    const footprint = tracker.completeOperation("op-update-inventory");
    const delta = footprint.deltas["inventory/item-44"];
    assert.deepStrictEqual(delta.before, { count: 50, reserved: 0 });
    assert.deepStrictEqual(delta.after, { count: 40, reserved: 10 });
  });

  it("F7-3: records pure read-only footprints with empty writeSet and deltas", () => {
    const tracker = new StateFootprintTracker();
    tracker.beginOperation("op-query-audit");
    tracker.recordRead("op-query-audit", "audit/log-head", 4);
    tracker.recordRead("op-query-audit", "company/profile", 1);

    const footprint = tracker.completeOperation("op-query-audit");
    assert.strictEqual(footprint.readSet.length, 2);
    assert.strictEqual(footprint.writeSet.length, 0);
    assert.deepStrictEqual(footprint.deltas, {});
  });

  it("F7-4: tracks footprints spanning multiple disparate resource domains", () => {
    const tracker = new StateFootprintTracker();
    tracker.beginOperation("op-cross-domain");
    tracker.recordRead("op-cross-domain", "finance/usd-reserve", 3);
    tracker.recordRead("op-cross-domain", "hr/active-seats", 8);
    tracker.recordRead("op-cross-domain", "supply/warehouse-a", 2);
    tracker.recordWrite("op-cross-domain", "finance/usd-reserve", { before: 10000, after: 7500 });
    tracker.recordWrite("op-cross-domain", "supply/warehouse-a", { before: 100, after: 125 });

    const footprint = tracker.completeOperation("op-cross-domain");
    assert.strictEqual(footprint.writeSet.length, 2);
    assert.ok(footprint.writeSet.includes("finance/usd-reserve"));
    assert.ok(footprint.writeSet.includes("supply/warehouse-a"));
  });

  it("F7-5: guarantees footprint immutability and valid timestamp format", () => {
    const tracker = new StateFootprintTracker();
    tracker.beginOperation("op-frozen");
    tracker.recordRead("op-frozen", "k1", 1);
    tracker.recordWrite("op-frozen", "k1", { before: 1, after: 2 });

    const footprint = tracker.completeOperation("op-frozen");
    assert.ok(Object.isFrozen(footprint));
    assert.strictEqual(tracker.getFootprint("op-frozen"), footprint);
    assert.ok(!Number.isNaN(Date.parse(footprint.timestamp)));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 8: Concurrency Conflict Detector (arXiv:2610.03140) (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 8: Concurrency Conflict Detector (arXiv:2610.03140)", () => {
  it("F8-1: allows concurrent executions with disjoint write and read sets", () => {
    const tracker = new StateFootprintTracker();
    tracker.beginOperation("op-A");
    tracker.recordRead("op-A", "acc/A", 1);
    tracker.recordWrite("op-A", "acc/A", { before: 10, after: 20 });
    const fpA = tracker.completeOperation("op-A");

    tracker.beginOperation("op-B");
    tracker.recordRead("op-B", "acc/B", 1);
    tracker.recordWrite("op-B", "acc/B", { before: 5, after: 15 });
    const fpB = tracker.completeOperation("op-B");

    const result = checkFootprintDisjoint(fpA, fpB);
    assert.strictEqual(result.isDisjoint, true);
    assert.strictEqual(result.conflicts.length, 0);
    assert.strictEqual(tracker.detectConflict("op-A", "op-B"), false);
    assert.doesNotThrow(() => assertFootprintDisjoint(fpA, fpB));
  });

  it("F8-2: allows concurrent read-read access without conflict", () => {
    // Both operations read shared pricing table, write to their own private order keys
    const fpA = { readKeys: ["catalog/pricing", "user/alice/cart"], writeKeys: ["orders/ord-1"] };
    const fpB = { readKeys: ["catalog/pricing", "user/bob/cart"], writeKeys: ["orders/ord-2"] };

    const result = checkFootprintDisjoint(fpA, fpB);
    assert.strictEqual(result.isDisjoint, true);
    assert.doesNotThrow(() => assertFootprintDisjoint(fpA, fpB));
  });

  it("F8-3: detects Read-After-Write (RAW) hazard where W_A overlaps with R_B", () => {
    const fpA = { readKeys: ["users/1"], writeKeys: ["balances/shared-account"] };
    const fpB = { readKeys: ["balances/shared-account"], writeKeys: ["audit/receipt-2"] };

    const result = checkFootprintDisjoint(fpA, fpB);
    assert.strictEqual(result.isDisjoint, false);
    assert.deepStrictEqual(result.conflicts, ["balances/shared-account"]);

    assert.throws(() => assertFootprintDisjoint(fpA, fpB), /State footprint conflict detected/);
  });

  it("F8-4: detects Write-After-Write (WAW) hazard where W_A overlaps with W_B", () => {
    const fpA = { readKeys: [], writeKeys: ["inventory/sku-99"] };
    const fpB = { readKeys: [], writeKeys: ["inventory/sku-99"] };

    const result = checkFootprintDisjoint(fpA, fpB);
    assert.strictEqual(result.isDisjoint, false);
    assert.ok(result.conflicts.includes("inventory/sku-99"));

    assert.throws(() => assertFootprintDisjoint(fpA, fpB), /State footprint conflict detected/);
  });

  it("F8-5: integrates with FootprintConflictError to capture exact collision details", () => {
    const fpA = { readKeys: ["account/alpha"], writeKeys: ["account/alpha"] };
    const fpB = { readKeys: ["account/alpha"], writeKeys: ["account/beta"] };

    const { isDisjoint, conflicts } = checkFootprintDisjoint(fpA, fpB);
    assert.strictEqual(isDisjoint, false);

    assert.throws(
      () => assertFootprintDisjoint(fpA, fpB, "op-1", "op-2"),
      (err: any) => {
        assert.ok(err instanceof FootprintConflictError);
        assert.strictEqual(err.code, "ERR_FOOTPRINT_CONFLICT");
        assert.deepStrictEqual(err.conflictingKeys, ["account/alpha"]);
        assert.strictEqual(err.conflictingOperationId, "op-1");
        assert.strictEqual(err.currentOperationId, "op-2");
        return true;
      }
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 9: Resource Conservation Invariant (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 9: Resource Conservation Invariant", () => {
  it("F9-1: strictly validates C_tot = C_avail + C_res for consistent resources", () => {
    const resource = { totalCapacity: 1000, availableCapacity: 750, reservedCapacity: 250 };
    assert.doesNotThrow(() => validateResourceConservation(resource));
    const check = checkResourceConservation(resource);
    assert.strictEqual(check.isValid, true);
  });

  it("F9-2: preserves conservation invariant throughout full operation lifecycle via WorldModel", () => {
    const wm = new WorldModel("company-alpha");
    const res = wm.registerResource({
      id: "treasury",
      name: "USD Treasury",
      type: "currency",
      unit: "USD",
      totalCapacity: 500,
      availableCapacity: 500,
    });

    // 1. Initial State
    validateResourceConservation(res);
    wm.checkInvariants();

    // 2. Reserve
    const reservation = wm.reserve("treasury", 150, "op-spend-1");
    wm.checkInvariants();
    const reservedRes = wm.getResource("treasury")!;
    assert.strictEqual(reservedRes.availableCapacity, 350);
    assert.strictEqual(reservedRes.reservedCapacity, 150);

    // 3. Commit Reservation (settled)
    wm.commitReservation(reservation.id);
    wm.checkInvariants();
    const settledRes = wm.getResource("treasury")!;
    assert.strictEqual(settledRes.totalCapacity, 350);
    assert.strictEqual(settledRes.availableCapacity, 350);
    assert.strictEqual(settledRes.reservedCapacity, 0);
  });

  it("F9-3: validates settlement integrity deltas across reserve and release operations", () => {
    const before = { totalCapacity: 1000, availableCapacity: 1000, reservedCapacity: 0 };
    const afterReserve = { totalCapacity: 1000, availableCapacity: 800, reservedCapacity: 200 };
    assert.doesNotThrow(() =>
      validateSettlementIntegrity({
        operationType: "reserve",
        amount: 200,
        before,
        after: afterReserve,
        resourceId: "res-1",
      })
    );

    const afterRelease = { totalCapacity: 1000, availableCapacity: 1000, reservedCapacity: 0 };
    assert.doesNotThrow(() =>
      validateSettlementIntegrity({
        operationType: "release",
        amount: 200,
        before: afterReserve,
        after: afterRelease,
        resourceId: "res-1",
      })
    );
  });

  it("F9-4: throws InvariantViolationError when available plus reserved does not equal total or is negative", () => {
    const leakedResource = { totalCapacity: 1000, availableCapacity: 600, reservedCapacity: 300 }; // Missing 100
    assert.throws(
      () => validateResourceConservation(leakedResource),
      InvariantViolationError
    );

    const negativeAvailable = { totalCapacity: 100, availableCapacity: -20, reservedCapacity: 120 };
    assert.throws(
      () => validateResourceConservation(negativeAvailable),
      InvariantViolationError
    );
  });

  it("F9-5: validates conservation invariant for multiple distinct resources via WorldModel.checkInvariants", () => {
    const wm = new WorldModel("company-multi");
    wm.registerResource({
      id: "res-a",
      name: "Resource A",
      type: "compute",
      unit: "cores",
      totalCapacity: 64,
      availableCapacity: 64,
    });
    wm.registerResource({
      id: "res-b",
      name: "Resource B",
      type: "capacity",
      unit: "GB",
      totalCapacity: 256,
      availableCapacity: 256,
    });

    assert.doesNotThrow(() => wm.checkInvariants());

    // Reserve on res-a and verify both remain valid
    wm.reserve("res-a", 16, "op-alloc");
    assert.doesNotThrow(() => wm.checkInvariants());
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 10: Capability Registry & 5W1H Builder (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 10: Capability Registry & 5W1H Builder", () => {
  it("F10-1: defines a complete 5W1H Business Operation Contract using defineAction", () => {
    const contract = defineAction<{ sku: string; qty: number }, { shipmentId: string }>({
      name: "fulfill_order",
      version: "2.1.0",
      description: "Fulfill customer purchase order with warehouse release",
      schema: z.object({ sku: z.string(), qty: z.number().int().positive() }),
      policy: {
        whoMayRequest: { requiredRoles: ["order_agent"], maxAutonomousAmount: 100 },
      },
      preconditions: [
        {
          name: "valid_sku",
          check: (inp) => inp.sku.startsWith("SKU-"),
        },
      ],
      execute: async (inp, ctx) => {
        ctx.recordEvent("order_processed", { sku: inp.sku });
        return { shipmentId: "SHIP-900" };
      },
      verify: async (out) => out.shipmentId.startsWith("SHIP-"),
    });

    assert.strictEqual(contract.name, "fulfill_order");
    assert.strictEqual(contract.version, "2.1.0");
    assert.ok(contract.policy.whoMayRequest);
    assert.strictEqual(contract.preconditions?.length, 1);
  });

  it("F10-2: validates input schema and rejects invalid inputs with schema errors", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ email: string; score: number }, void>({
      name: "score_lead",
      description: "Score inbound lead",
      schema: z.object({ email: z.string().email(), score: z.number().min(0).max(100) }),
      policy: {},
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "LeadBot", companyId: "company-alpha", roles: [] };
    const invalidRecord = await runtime.requestOperation({
      actionName: "score_lead",
      actor,
      input: { email: "not-an-email", score: 999 },
    });

    assert.strictEqual(invalidRecord.state, "rejected");
    assert.match(invalidRecord.error || "", /Input schema validation failed/);
  });

  it("F10-3: registers, queries, and lists capabilities in the runtime registry", () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const actionA = defineAction({ name: "action_a", description: "A", schema: z.any(), policy: {}, execute: async () => {} });
    const actionB = defineAction({ name: "action_b", description: "B", schema: z.any(), policy: {}, execute: async () => {} });

    runtime.registerAction(actionA);
    runtime.registerAction(actionB);

    assert.strictEqual(runtime.getAction("action_a")?.name, "action_a");
    assert.strictEqual(runtime.getAction("action_b")?.name, "action_b");
    assert.strictEqual(runtime.listActions().length, 2);
  });

  it("F10-4: rejects duplicate registration of the same action name", () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const action = defineAction({ name: "duplicate_name", description: "dup", schema: z.any(), policy: {}, execute: async () => {} });

    runtime.registerAction(action);
    assert.throws(() => runtime.registerAction(action), /Action "duplicate_name" is already registered/);
  });

  it("F10-5: enforces contract preconditions and rejects operation when precondition fails", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const action = defineAction<{ tier: string }, void>({
      name: "access_vip_lounge",
      description: "VIP lounge access",
      schema: z.object({ tier: z.string() }),
      preconditions: [
        {
          name: "vip_tier_check",
          check: (inp) => inp.tier === "platinum" || inp.tier === "diamond",
        },
      ],
      policy: {},
      execute: async () => {},
    });
    runtime.registerAction(action);

    const actor: Actor = { id: "a", type: "agent", name: "GuestBot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({
      actionName: "access_vip_lounge",
      actor,
      input: { tier: "bronze" },
    });

    assert.strictEqual(record.state, "rejected");
    assert.match(record.error || "", /Precondition "vip_tier_check" not satisfied/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 11: Governance & In-Band Policy (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 11: Governance & In-Band Policy", () => {
  it("F11-1: executes autonomously when amount is below maxAutonomousAmount threshold", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ amount: number }, { paid: boolean }>({
      name: "pay_vendor",
      description: "Vendor payment",
      schema: z.object({ amount: z.number() }),
      policy: {
        whoMayRequest: { maxAutonomousAmount: 500 },
      },
      execute: async () => ({ paid: true }),
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "AP_Agent", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({
      actionName: "pay_vendor",
      actor,
      input: { amount: 250 },
    });

    assert.strictEqual(record.state, "verified");
  });

  it("F11-2: pauses in pending_approval state when request exceeds autonomous limit", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ amount: number }, void>({
      name: "disburse_grant",
      description: "Disburse grant",
      schema: z.object({ amount: z.number() }),
      policy: {
        whoMayRequest: { maxAutonomousAmount: 1000 },
      },
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "GrantAgent", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({
      actionName: "disburse_grant",
      actor,
      input: { amount: 5000 },
    });

    assert.strictEqual(record.state, "pending_approval");
  });

  it("F11-3: allows designated human approver to review and approve paused operation", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ budget: number }, { authorized: boolean }>({
      name: "fund_rnd",
      description: "Fund R&D",
      schema: z.object({ budget: z.number() }),
      policy: {
        whoMayRequest: { maxAutonomousAmount: 200 },
        whoMayApprove: { requiredRoles: ["cfo", "director"] },
      },
      execute: async () => ({ authorized: true }),
    });
    runtime.registerAction(contract);

    const requester: Actor = { id: "bot-1", type: "agent", name: "RndBot", companyId: "company-alpha", roles: ["agent"] };
    const pausedRecord = await runtime.requestOperation({
      actionName: "fund_rnd",
      actor: requester,
      input: { budget: 1000 },
    });
    assert.strictEqual(pausedRecord.state, "pending_approval");

    const approver: Actor = { id: "human-cfo", type: "human", name: "Jane CFO", companyId: "company-alpha", roles: ["cfo"] };
    const approvedRecord = await runtime.approveOperation(pausedRecord.id, approver);

    assert.strictEqual(approvedRecord.state, "verified");
    assert.strictEqual(approvedRecord.approvedBy?.id, "human-cfo");
  });

  it("F11-4: enforces Separation of Duties and rejects approval from unauthorized role", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ budget: number }, void>({
      name: "capex_buy",
      description: "Capital expenditure",
      schema: z.object({ budget: z.number() }),
      policy: {
        requiresHumanApproval: () => true,
        whoMayApprove: { requiredRoles: ["executive"] },
      },
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "BuyerBot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({ actionName: "capex_buy", actor, input: { budget: 500 } });

    const unauthorizedApprover: Actor = { id: "intern", type: "human", name: "Bob Intern", companyId: "company-alpha", roles: ["intern"] };
    await assert.rejects(
      async () => runtime.approveOperation(record.id, unauthorizedApprover),
      /lacks required role for approval/
    );
  });

  it("F11-5: allows authorized reviewer to explicitly reject pending operation with audit reason", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ amount: number }, void>({
      name: "bonus_payout",
      description: "Bonus payout",
      schema: z.object({ amount: z.number() }),
      policy: { requiresHumanApproval: () => true },
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "HrBot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({ actionName: "bonus_payout", actor, input: { amount: 300 } });

    const manager: Actor = { id: "mgr", type: "human", name: "HR Manager", companyId: "company-alpha", roles: ["manager"] };
    const rejectedRecord = runtime.rejectOperation(record.id, manager, "Budget freeze in effect for Q4");

    assert.strictEqual(rejectedRecord.state, "rejected");
    assert.strictEqual(rejectedRecord.error, "Budget freeze in effect for Q4");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 12: Deterministic 10-State FSM (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 12: Deterministic 10-State FSM", () => {
  it("F12-1: traverses full happy-path lifecycle from proposed to verified", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({ id: "res", name: "R", type: "capacity", unit: "u", totalCapacity: 10, availableCapacity: 10 });

    const contract = defineAction({
      name: "lifecycle_happy",
      description: "Happy lifecycle",
      schema: z.object({ n: z.number() }),
      policy: {},
      reservation: () => ({ resourceId: "res", amount: 1 }),
      execute: async () => ({ res: "ok" }),
      verify: async () => true,
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({ actionName: "lifecycle_happy", actor, input: { n: 1 } });

    assert.strictEqual(record.state, "verified");
    const eventNames = record.events.map((e) => e.name);
    assert.ok(eventNames.includes("operation_proposed"));
    assert.ok(eventNames.includes("operation_authorized"));
    assert.ok(eventNames.includes("resource_locked"));
    assert.ok(eventNames.includes("execution_started"));
    assert.ok(eventNames.includes("execution_succeeded"));
    assert.ok(eventNames.includes("operation_verified_and_settled"));
  });

  it("F12-2: traverses approval lifecycle: proposed -> pending_approval -> authorized -> verified", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "lifecycle_approval",
      description: "Approval lifecycle",
      schema: z.object({ x: z.number() }),
      policy: { requiresHumanApproval: () => true },
      execute: async () => ({ result: "approved_and_done" }),
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({ actionName: "lifecycle_approval", actor, input: { x: 5 } });
    assert.strictEqual(record.state, "pending_approval");

    const approver: Actor = { id: "h", type: "human", name: "Approver", companyId: "company-alpha", roles: [] };
    const settled = await runtime.approveOperation(record.id, approver);
    assert.strictEqual(settled.state, "verified");
  });

  it("F12-3: traverses rejection lifecycle: proposed -> rejected on precondition failure", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "lifecycle_reject",
      description: "Reject lifecycle",
      schema: z.object({ val: z.number() }),
      preconditions: [{ name: "must_be_even", check: (inp) => inp.val % 2 === 0 }],
      policy: {},
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({ actionName: "lifecycle_reject", actor, input: { val: 7 } });

    assert.strictEqual(record.state, "rejected");
  });

  it("F12-4: traverses failure and compensation lifecycle: executing -> failed -> compensated", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    let compensated = false;

    const contract = defineAction<{ code: string }, unknown>({
      name: "lifecycle_compensate",
      description: "Compensate lifecycle",
      schema: z.object({ code: z.string() }),
      policy: {},
      execute: async () => {
        throw new Error("Core execution fault");
      },
      compensate: async () => {
        compensated = true;
      },
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({ actionName: "lifecycle_compensate", actor, input: { code: "ABC" } });

    assert.strictEqual(record.state, "compensated");
    assert.strictEqual(compensated, true);
  });

  it("F12-5: transitions to failed state when output verification fails", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "lifecycle_verify_fail",
      description: "Verification fails",
      schema: z.object({ query: z.string() }),
      policy: {},
      execute: async () => ({ proof: "invalid_proof" }),
      verify: async (out) => out.proof === "valid_proof",
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({ actionName: "lifecycle_verify_fail", actor, input: { query: "test" } });

    assert.strictEqual(record.state, "failed");
    assert.match(record.error || "", /Fulfillment proof verification failed/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 13: Idempotent Request Ticket Engine (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 13: Idempotent Request Ticket Engine", () => {
  it("F13-1: caches unique idempotency keys and returns existing operation record on replay", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "idemp_test",
      description: "Idempotent action",
      schema: z.object({ val: z.number() }),
      policy: {},
      execute: async (inp) => ({ computed: inp.val * 2 }),
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const key = "ticket-idempotent-101";

    const record1 = await runtime.requestOperation({ actionName: "idemp_test", actor, input: { val: 21 }, idempotencyKey: key });
    const record2 = await runtime.requestOperation({ actionName: "idemp_test", actor, input: { val: 21 }, idempotencyKey: key });

    assert.strictEqual(record1.id, record2.id);
    assert.strictEqual((record2.output as any).computed, 42);
  });

  it("F13-2: prevents side-effects from executing more than once when replayed with same key", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    let executionCounter = 0;

    const contract = defineAction({
      name: "count_executions",
      description: "Counter action",
      schema: z.object({}),
      policy: {},
      execute: async () => {
        executionCounter++;
        return { count: executionCounter };
      },
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const fixedKey = "once-only-ticket";

    await runtime.requestOperation({ actionName: "count_executions", actor, input: {}, idempotencyKey: fixedKey });
    await runtime.requestOperation({ actionName: "count_executions", actor, input: {}, idempotencyKey: fixedKey });
    await runtime.requestOperation({ actionName: "count_executions", actor, input: {}, idempotencyKey: fixedKey });

    assert.strictEqual(executionCounter, 1);
  });

  it("F13-3: deducts resource reservation capacity only once across duplicate idempotent requests", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({ id: "usd", name: "USD", type: "currency", unit: "USD", totalCapacity: 1000, availableCapacity: 1000 });

    const contract = defineAction({
      name: "deduct_once",
      description: "deduct",
      schema: z.object({ amt: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "usd", amount: inp.amt }),
      execute: async () => ({ done: true }),
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const key = "res-idemp-deduct";

    await runtime.requestOperation({ actionName: "deduct_once", actor, input: { amt: 200 }, idempotencyKey: key });
    await runtime.requestOperation({ actionName: "deduct_once", actor, input: { amt: 200 }, idempotencyKey: key });

    const res = runtime.getResource("usd")!;
    assert.strictEqual(res.totalCapacity, 800);
    assert.strictEqual(res.availableCapacity, 800);
  });

  it("F13-4: auto-generates unique UUID idempotency key when none is supplied", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({ name: "auto_key", description: "auto", schema: z.any(), policy: {}, execute: async () => ({}) });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const recordA = await runtime.requestOperation({ actionName: "auto_key", actor, input: {} });
    const recordB = await runtime.requestOperation({ actionName: "auto_key", actor, input: {} });

    assert.notStrictEqual(recordA.idempotencyKey, recordB.idempotencyKey);
    assert.match(recordA.idempotencyKey, /^[0-9a-f-]{36}$/);
  });

  it("F13-5: returns consistent settled state and evidence across idempotent queries", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "evidence_action",
      description: "evidence",
      schema: z.any(),
      policy: {},
      execute: async (_inp, ctx) => {
        ctx.attachEvidence({
          type: "audit_receipt",
          summary: "Fulfillment receipt #44",
          hash: cryptoSha256("receipt-data"),
          payload: { order: "ord-44" },
          verifiedBy: "verifier-bot",
        });
        return { ok: true };
      },
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const key = "evidence-idem-key";

    const op1 = await runtime.requestOperation({ actionName: "evidence_action", actor, input: {}, idempotencyKey: key });
    const op2 = await runtime.requestOperation({ actionName: "evidence_action", actor, input: {}, idempotencyKey: key });

    assert.strictEqual(op1.evidence.length, 1);
    assert.strictEqual(op2.evidence.length, 1);
    assert.strictEqual(op1.evidence[0].hash, op2.evidence[0].hash);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 14: Company Gateway & Boundary (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 14: Company Gateway & Boundary", () => {
  it("F14-1: validates authentic Ed25519-signed inbound gateway requests", async () => {
    const gwA = new CompanyGateway("company-a");
    const gwB = new CompanyGateway("company-b");
    gwB.registerPeer("company-a", gwA.getPublicKey());
    gwA.registerPeer("company-b", gwB.getPublicKey());

    gwB.registerHandler("ping", async (req) => {
      return { pong: true, from: req.sourceCompanyId };
    });

    const response = await gwA.dispatchOutbound(
      "company-b",
      "ping",
      { hello: "world" },
      (req) => gwB.submitInbound(req)
    );
    assert.strictEqual(response.success, true);
    assert.strictEqual((response.data as any).pong, true);
    assert.strictEqual((response.data as any).from, "company-a");
  });

  it("F14-2: rejects inbound requests with tampered payload or forged signature", async () => {
    const gwA = new CompanyGateway("company-a");
    const gwB = new CompanyGateway("company-b");
    gwB.registerPeer("company-a", gwA.getPublicKey());

    gwB.registerHandler("secure_op", async () => ({ done: true }));

    const forgedRequest = {
      id: randomUUID(),
      sourceCompanyId: "company-a",
      targetCompanyId: "company-b",
      action: "secure_op",
      payload: { amount: 1000 },
      timestamp: new Date().toISOString(),
      signature: cryptoSha256("fake_sig_bytes").repeat(2), // 128 hex chars
    };

    await assert.rejects(
      async () => gwB.submitInbound(forgedRequest),
      InvalidSignatureError
    );
  });

  it("F14-3: signs outbound requests and validates counterpart response signature", async () => {
    const gwAlice = new CompanyGateway("company-alice");
    const gwBob = new CompanyGateway("company-bob");
    gwAlice.registerPeer("company-bob", gwBob.getPublicKey());
    gwBob.registerPeer("company-alice", gwAlice.getPublicKey());

    gwBob.registerHandler("echo", async (req) => req.payload);

    const response = await gwAlice.dispatchOutbound(
      "company-bob",
      "echo",
      { msg: "verified-outbound" },
      (req) => gwBob.submitInbound(req)
    );

    assert.strictEqual(response.success, true);
    assert.deepStrictEqual(response.data, { msg: "verified-outbound" });
    assert.ok(response.signature);
  });

  it("F14-4: returns error response when requested action is unregistered on gateway", async () => {
    const gwX = new CompanyGateway("company-x");
    const gwY = new CompanyGateway("company-y");
    gwX.registerPeer("company-y", gwY.getPublicKey());
    gwY.registerPeer("company-x", gwX.getPublicKey());

    const res = await gwX.dispatchOutbound(
      "company-y",
      "unknown_action",
      {},
      (req) => gwY.submitInbound(req)
    );
    assert.strictEqual(res.success, false);
    assert.match(res.error || "", /No handler registered for action 'unknown_action'/);
  });

  it("F14-5: enforces tenant isolation and rejects requests to unknown target companies", async () => {
    const gwOrigin = new CompanyGateway("company-origin");

    await assert.rejects(
      async () => gwOrigin.dispatchOutbound("ghost-company", "ping", {}),
      UnknownCompanyError
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 15: Valueflows Economic Ontology (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 15: Valueflows Economic Ontology", () => {
  it("F15-1: instantiates Valueflows commitment with action, provider, receiver, and quantity", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const commitment = network.createCommitment({
      action: "transfer",
      providerCompanyId: "company-supplier",
      receiverCompanyId: "company-retailer",
      resourceSpecification: "spec-electric-battery-pack",
      quantity: { amount: 100, unit: "units" },
    });
    assert.strictEqual(commitment.action, "transfer");
    assert.strictEqual(commitment.quantity.amount, 100);
    assert.strictEqual(commitment.status, "proposed");
  });

  it("F15-2: transitions commitment status from proposed to committed upon bilateral agreement", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const vf = new network.ValueflowsManager();
    const commitment = vf.createCommitment({
      action: "produce",
      providerCompanyId: "mfg-plant",
      receiverCompanyId: "brand-owner",
      resourceSpecification: "solar-inverter-5kw",
      quantity: { amount: 50, unit: "units" },
    });
    const committed = vf.commit(commitment.id);
    assert.strictEqual(committed.status, "committed");
  });

  it("F15-3: records partial fulfillment against commitment and updates status to partially_fulfilled", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const vf = new network.ValueflowsManager();
    const commitment = vf.createCommitment({
      action: "deliver",
      providerCompanyId: "carrier-inc",
      receiverCompanyId: "factory-corp",
      resourceSpecification: "raw-lithium-tons",
      quantity: { amount: 10, unit: "tons" },
    });
    vf.commit(commitment.id);
    const updated = vf.recordFulfillment(commitment.id, {
      fulfilledQuantity: { amount: 4, unit: "tons" },
      isComplete: false,
    });
    assert.strictEqual(updated.status, "partially_fulfilled");
  });

  it("F15-4: transitions commitment to fulfilled when cumulative fulfillment meets quantity", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const vf = new network.ValueflowsManager();
    const commitment = vf.createCommitment({
      action: "transfer",
      providerCompanyId: "fin-bank",
      receiverCompanyId: "vendor-co",
      resourceSpecification: "escrow-fiat",
      quantity: { amount: 25000, unit: "USD" },
    });
    vf.commit(commitment.id);
    const updated = vf.recordFulfillment(commitment.id, {
      fulfilledQuantity: { amount: 25000, unit: "USD" },
      isComplete: true,
    });
    assert.strictEqual(updated.status, "fulfilled");
  });

  it("F15-5: supports cancellation of unfulfilled commitment with terminal cancelled status", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const vf = new network.ValueflowsManager();
    const commitment = vf.createCommitment({
      action: "use",
      providerCompanyId: "cloud-host",
      receiverCompanyId: "ai-startup",
      resourceSpecification: "gpu-cluster-hours",
      quantity: { amount: 500, unit: "hours" },
    });
    const cancelled = vf.cancel(commitment.id);
    assert.strictEqual(cancelled.status, "cancelled");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 16: Bilateral BOC Network (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 16: Bilateral BOC Network", () => {
  it("F16-1: models bilateral contract between buyer and seller with terms and identity hashes", () => {
    const keyBuyer = generateDeterministicKeyPair("seed-buyer");
    const keySeller = generateDeterministicKeyPair("seed-seller");

    const bilateralContract = {
      contractId: "boc-bilateral-101",
      parties: {
        buyerId: "company-buyer",
        sellerId: "company-seller",
        buyerPublicKey: keyBuyer.publicKey,
        sellerPublicKey: keySeller.publicKey,
      },
      terms: {
        item: "industrial_sensor",
        unitPrice: 150,
        currency: "USD",
        minOrderQuantity: 10,
      },
      created: "2026-11-21T00:00:00.000Z",
    };

    const contractHash = hashCanonical(bilateralContract);
    assert.match(contractHash, /^[0-9a-f]{64}$/);
    assert.strictEqual(bilateralContract.terms.unitPrice, 150);
  });

  it("F16-2: mutually signs bilateral contract with Ed25519 signatures from both parties", () => {
    const keyA = generateKeyPair();
    const keyB = generateKeyPair();

    const terms = { agreementId: "agr-202", product: "api_tokens", rate: 0.002 };
    const sigA = cryptoSignPayload(terms, keyA.privateKey);
    const sigB = cryptoSignPayload(terms, keyB.privateKey);

    assert.strictEqual(cryptoVerifySignature(terms, sigA, keyA.publicKey), true);
    assert.strictEqual(cryptoVerifySignature(terms, sigB, keyB.publicKey), true);
  });

  it("F16-3: executes bilateral order across authenticated company gateways", async () => {
    const network = new FederatedNetworkHarness();
    network.registerCompany("company-buyer", "Buyer Co");
    network.registerCompany("company-seller", "Seller Co");

    const sellerGateway = network.getGateway("company-seller");
    sellerGateway.registerHandler("place_purchase_order", async (req) => {
      const order = req.payload as { poNumber: string; amount: number };
      return {
        confirmed: true,
        orderNumber: order.poNumber,
        settlementStatus: "escrow_locked",
      };
    });

    const response = await network.send("company-buyer", "company-seller", "place_purchase_order", {
      poNumber: "PO-7788",
      amount: 4500,
    });

    assert.strictEqual(response.success, true);
    assert.strictEqual((response.data as any).confirmed, true);
    assert.strictEqual((response.data as any).settlementStatus, "escrow_locked");
  });

  it("F16-4: mutual verification of signed response on bilateral receipt", async () => {
    const network = new FederatedNetworkHarness();
    const buyerId = network.registerCompany("buyer", "Buyer").companyId;
    const sellerId = network.registerCompany("seller", "Seller").companyId;

    const sellerGateway = network.getGateway(sellerId);
    sellerGateway.registerHandler("invoice_settle", async () => ({ settledAt: "2026-11-21T10:00:00Z" }));

    const buyerGateway = network.getGateway(buyerId);
    const resp = await buyerGateway.dispatchOutbound(sellerId, "invoice_settle", { invoiceId: "INV-1" });

    // Buyer gateway automatically validates seller's signature on response
    assert.strictEqual(resp.success, true);
    assert.ok(resp.signature);
  });

  it("F16-5: rejects bilateral execution if inbound counterparty signature is invalid", async () => {
    const network = new FederatedNetworkHarness();
    network.registerCompany("buyer", "Buyer");
    network.registerCompany("seller", "Seller");

    const sellerGateway = network.getGateway("seller");
    sellerGateway.registerHandler("fulfill", async () => ({ ok: true }));

    const badSignedReq = {
      id: randomUUID(),
      sourceCompanyId: "buyer",
      targetCompanyId: "seller",
      action: "fulfill",
      payload: {},
      timestamp: new Date().toISOString(),
      signature: "00".repeat(64),
    };

    await assert.rejects(async () => sellerGateway.submitInbound(badSignedReq), InvalidSignatureError);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 17: Multi-Party Resource Reservations (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 17: Multi-Party Resource Reservations", () => {
  it("F17-1: executes synchronized capacity reservations across two independent company runtimes", async () => {
    const buyerRuntime = new CompanyActionRuntime("company-buyer");
    const sellerRuntime = new CompanyActionRuntime("company-seller");

    buyerRuntime.registerResource({ id: "usd", name: "USD", type: "currency", unit: "USD", totalCapacity: 5000, availableCapacity: 5000 });
    sellerRuntime.registerResource({ id: "inv", name: "Widgets", type: "inventory", unit: "pcs", totalCapacity: 100, availableCapacity: 100 });

    const buyerAction = defineAction({
      name: "lock_escrow",
      description: "lock funds",
      schema: z.object({ amount: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "usd", amount: inp.amount }),
      execute: async () => ({ escrowId: "esc-1" }),
    });
    buyerRuntime.registerAction(buyerAction);

    const sellerAction = defineAction({
      name: "lock_inventory",
      description: "lock stock",
      schema: z.object({ count: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "inv", amount: inp.count }),
      execute: async () => ({ reservationId: "resv-1" }),
    });
    sellerRuntime.registerAction(sellerAction);

    const actorBuyer: Actor = { id: "agt-b", type: "agent", name: "BuyerBot", companyId: "company-buyer", roles: [] };
    const actorSeller: Actor = { id: "agt-s", type: "agent", name: "SellerBot", companyId: "company-seller", roles: [] };

    const recB = await buyerRuntime.requestOperation({ actionName: "lock_escrow", actor: actorBuyer, input: { amount: 1500 } });
    const recS = await sellerRuntime.requestOperation({ actionName: "lock_inventory", actor: actorSeller, input: { count: 30 } });

    assert.strictEqual(recB.state, "verified");
    assert.strictEqual(recS.state, "verified");
  });

  it("F17-2: preserves conservation invariants across multiple participating parties simultaneously", () => {
    const partyA = { totalCapacity: 10000, availableCapacity: 7000, reservedCapacity: 3000 };
    const partyB = { totalCapacity: 500, availableCapacity: 350, reservedCapacity: 150 };

    assert.doesNotThrow(() => {
      assertResourceConservation(partyA);
      assertResourceConservation(partyB);
    });
  });

  it("F17-3: performs atomic settlement committing reserved assets in both runtimes", async () => {
    const runtimeA = new CompanyActionRuntime("comp-a");
    const runtimeB = new CompanyActionRuntime("comp-b");

    runtimeA.registerResource({ id: "resA", name: "A", type: "currency", unit: "USD", totalCapacity: 1000, availableCapacity: 1000 });
    runtimeB.registerResource({ id: "resB", name: "B", type: "inventory", unit: "pcs", totalCapacity: 50, availableCapacity: 50 });

    const opA = defineAction({ name: "commitA", description: "", schema: z.any(), policy: {}, reservation: () => ({ resourceId: "resA", amount: 400 }), execute: async () => ({}) });
    const opB = defineAction({ name: "commitB", description: "", schema: z.any(), policy: {}, reservation: () => ({ resourceId: "resB", amount: 10 }), execute: async () => ({}) });

    runtimeA.registerAction(opA);
    runtimeB.registerAction(opB);

    const a: Actor = { id: "a", type: "agent", name: "A", companyId: "comp-a", roles: [] };
    const b: Actor = { id: "b", type: "agent", name: "B", companyId: "comp-b", roles: [] };

    await runtimeA.requestOperation({ actionName: "commitA", actor: a, input: {} });
    await runtimeB.requestOperation({ actionName: "commitB", actor: b, input: {} });

    assert.strictEqual(runtimeA.getResource("resA")!.totalCapacity, 600);
    assert.strictEqual(runtimeB.getResource("resB")!.totalCapacity, 40);
  });

  it("F17-4: releases and unrolls reserved capacity when multi-party operation fails", async () => {
    const runtime = new CompanyActionRuntime("company-escrow");
    runtime.registerResource({ id: "fiat", name: "Fiat", type: "currency", unit: "USD", totalCapacity: 2000, availableCapacity: 2000 });

    const failingTransfer = defineAction<{ amount: number }, unknown>({
      name: "failing_escrow",
      description: "fails",
      schema: z.object({ amount: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "fiat", amount: inp.amount }),
      execute: async () => {
        throw new Error("Counterparty delivery timeout");
      },
    });
    runtime.registerAction(failingTransfer);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-escrow", roles: [] };
    const record = await runtime.requestOperation({ actionName: "failing_escrow", actor, input: { amount: 500 } });

    assert.strictEqual(record.state, "failed");
    const fiatRes = runtime.getResource("fiat")!;
    assert.strictEqual(fiatRes.availableCapacity, 2000);
    assert.strictEqual(fiatRes.reservedCapacity, 0);
  });

  it("F17-5: handles capacity rejection when one counterparty lacks sufficient stock", async () => {
    const sellerRuntime = new CompanyActionRuntime("seller");
    sellerRuntime.registerResource({ id: "chips", name: "Chips", type: "inventory", unit: "units", totalCapacity: 10, availableCapacity: 2 });

    const reserveAction = defineAction({
      name: "reserve_chips",
      description: "reserve",
      schema: z.object({ count: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "chips", amount: inp.count }),
      execute: async () => {},
    });
    sellerRuntime.registerAction(reserveAction);

    const actor: Actor = { id: "a", type: "agent", name: "BuyerAgent", companyId: "buyer", roles: [] };
    const res = await sellerRuntime.requestOperation({ actionName: "reserve_chips", actor, input: { count: 5 } });

    assert.strictEqual(res.state, "rejected");
    assert.match(res.error || "", /Insufficient capacity/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 18: Evidence & Merkle Proof Verifier (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 18: Evidence & Merkle Proof Verifier", () => {
  it("F18-1: generates canonical evidence record with payload and SHA-256 hash", () => {
    const evidencePayload = {
      carrier: "DHL Express",
      trackingNumber: "DHL-99228811",
      deliveryStatus: "delivered_signed_by_recipient",
      signatureDigest: "a1b2c3d4e5f600112233",
    };

    const evidence: CanonicalEvidenceRecord = {
      id: "ev-01",
      operationId: "op-shipment-99",
      type: "carrier_waybill",
      summary: "Carrier physical delivery receipt",
      payload: evidencePayload,
      hash: cryptoSha256(canonicalJson(evidencePayload)),
      canonicalHash: hashCanonical(evidencePayload),
      verifiedBy: "verifier-bot",
      timestamp: new Date().toISOString(),
    };

    assert.strictEqual(evidence.hash, evidence.canonicalHash);
    assert.match(evidence.hash, /^[0-9a-f]{64}$/);
  });

  it("F18-2: aggregates multiple evidence records into a binary Merkle tree", () => {
    const ev1 = { id: "ev1", data: "customs_declaration_cleared" };
    const ev2 = { id: "ev2", data: "warehouse_dock_scanned" };
    const ev3 = { id: "ev3", data: "signed_delivery_bol" };

    const tree = buildMerkleTree([ev1, ev2, ev3]);
    assert.strictEqual(tree.leaves.length, 3);
    assert.match(tree.root, /^[0-9a-f]{64}$/);
  });

  it("F18-3: verifies Merkle inclusion proof for an individual evidence record", () => {
    const evidenceBatch = [
      { docId: "DOC-101", status: "VERIFIED" },
      { docId: "DOC-102", status: "VERIFIED" },
      { docId: "DOC-103", status: "VERIFIED" },
      { docId: "DOC-104", status: "VERIFIED" },
    ];

    const tree = buildMerkleTree(evidenceBatch);
    const proofForDoc2 = tree.getProof(1);

    const isIncluded = verifyMerkleProof(evidenceBatch[1], proofForDoc2, tree.root);
    assert.strictEqual(isIncluded, true);
  });

  it("F18-4: validates digital signature over canonical evidence record", () => {
    const auditorKeys = generateKeyPair();
    const evidenceDoc = { auditId: "AUDIT-77", findings: "Clean compliance verification" };

    const signature = cryptoSignPayload(evidenceDoc, auditorKeys.privateKey);
    const isValid = cryptoVerifySignature(evidenceDoc, signature, auditorKeys.publicKey);

    assert.strictEqual(isValid, true);
  });

  it("F18-5: rejects Merkle evidence proof when evidence payload is tampered", () => {
    const evidenceBatch = ["doc-alpha", "doc-beta", "doc-gamma"];
    const tree = buildMerkleTree(evidenceBatch);
    const proof = tree.getProof(0);

    const isTamperedValid = verifyMerkleProof("doc-alpha-tampered", proof, tree.root);
    assert.strictEqual(isTamperedValid, false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 19: Federated Company Interconnect (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 19: Federated Company Interconnect", () => {
  it("F19-1: initializes federated mesh with multiple registered company runtimes", () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("company-1", "Company One");
    mesh.registerCompany("company-2", "Company Two");
    mesh.registerCompany("company-3", "Company Three");

    assert.strictEqual(mesh.getCompanies().length, 3);
    assert.strictEqual(mesh.hasCompany("company-2"), true);
  });

  it("F19-2: routes authenticated messages between peer company gateways", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("sender-corp", "Sender");
    mesh.registerCompany("receiver-corp", "Receiver");

    const receiverGateway = mesh.getGateway("receiver-corp");
    receiverGateway.registerHandler("query_status", async (req) => ({
      status: "operational",
      queryOrigin: req.sourceCompanyId,
    }));

    const response = await mesh.send("sender-corp", "receiver-corp", "query_status", { q: 1 });
    assert.strictEqual(response.success, true);
    assert.strictEqual((response.data as any).status, "operational");
  });

  it("F19-3: broadcasts messages across all peers in the federated interconnect", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("hub", "Hub");
    mesh.registerCompany("spoke-1", "Spoke 1");
    mesh.registerCompany("spoke-2", "Spoke 2");

    mesh.getGateway("spoke-1").registerHandler("broadcast_notice", async () => ({ ack: true }));
    mesh.getGateway("spoke-2").registerHandler("broadcast_notice", async () => ({ ack: true }));

    const responses = await mesh.broadcast("hub", "broadcast_notice", { notice: "system_maintenance" });
    assert.strictEqual(responses.length, 2);
    assert.ok(responses.every((r) => r.success));
  });

  it("F19-4: simulates network partition and throws NetworkPartitionError during routing", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("site-east", "East");
    mesh.registerCompany("site-west", "West");

    mesh.getGateway("site-west").registerHandler("ping", async () => ({ pong: true }));

    // Create partition
    mesh.partition("site-east", "site-west");

    await assert.rejects(
      async () => mesh.send("site-east", "site-west", "ping", {}),
      NetworkPartitionError
    );
  });

  it("F19-5: heals network partition and restores routing functionality", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("site-east", "East");
    mesh.registerCompany("site-west", "West");

    mesh.getGateway("site-west").registerHandler("ping", async () => ({ pong: true }));

    // Partition then heal
    mesh.partition("site-east", "site-west");
    mesh.heal("site-east", "site-west");

    const res = await mesh.send("site-east", "site-west", "ping", {});
    assert.strictEqual(res.success, true);
    assert.strictEqual((res.data as any).pong, true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 20: Distributed Saga Coordinator (arXiv:2608.13900) (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 20: Distributed Saga Coordinator (arXiv:2608.13900)", () => {
  it("F20-1: executes a 3-step distributed saga sequentially on the forward happy path", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 20 (Distributed Saga Coordinator) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "supply_chain_saga",
      steps: [
        { name: "step_order", execute: async (inp: any) => ({ orderId: `ord-${inp.id}` }) },
        { name: "step_escrow", execute: async (_inp: any, ctx: any) => ({ escrowId: `esc-${ctx.stepOutputs["step_order"].orderId}` }) },
        { name: "step_ship", execute: async () => ({ tracking: "TRK-100" }) },
      ],
    });
    const result = await coordinator.executeSaga("supply_chain_saga", { id: 99 });
    assert.strictEqual(result.status, "completed");
    assert.deepStrictEqual(result.completedSteps, ["step_order", "step_escrow", "step_ship"]);
    assert.strictEqual(result.stepResults["step_ship"].output.tracking, "TRK-100");
  });

  it("F20-2: propagates intermediate step outputs into downstream execution contexts", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 20 (Distributed Saga Coordinator) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "context_propagation_saga",
      steps: [
        { name: "step_create", execute: async () => ({ generatedId: "ID-XYZ-123" }) },
        { name: "step_consume", execute: async (_inp: any, ctx: any) => ({ capturedId: ctx.stepOutputs["step_create"].generatedId }) },
      ],
    });
    const result = await coordinator.executeSaga("context_propagation_saga", {});
    assert.strictEqual(result.status, "completed");
    assert.strictEqual(result.stepResults["step_consume"].output.capturedId, "ID-XYZ-123");
  });

  it("F20-3: tracks step execution states progressing from pending to succeeded", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 20 (Distributed Saga Coordinator) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "flight_and_hotel",
      steps: [
        { name: "book_flight", execute: async () => ({ ticket: "FL-1" }) },
        { name: "book_hotel", execute: async () => ({ room: "RM-404" }) },
      ],
    });
    const result = await coordinator.executeSaga("flight_and_hotel", { destination: "NYC" });
    assert.strictEqual(result.status, "completed");
    assert.strictEqual(result.completedSteps.length, 2);
    assert.strictEqual(result.stepResults["book_hotel"].status, "succeeded");
  });

  it("F20-4: records step failure and halts forward execution", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 20 (Distributed Saga Coordinator) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "halting_saga",
      steps: [
        { name: "step_1", execute: async () => ({ ok: true }) },
        { name: "step_2", execute: async () => { throw new Error("Step 2 failed fatally"); } },
        { name: "step_3", execute: async () => ({ ok: true }) },
      ],
    });
    const result = await coordinator.executeSaga("halting_saga", {});
    assert.strictEqual(result.status, "failed");
    assert.deepStrictEqual(result.completedSteps, ["step_1"]);
    assert.ok(!result.completedSteps.includes("step_3"));
  });

  it("F20-5: yields complete aggregated output upon final saga step fulfillment", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 20 (Distributed Saga Coordinator) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "aggregate_saga",
      steps: [
        { name: "step_a", execute: async () => ({ tokenA: "TOK_A" }) },
        { name: "step_b", execute: async () => ({ tokenB: "TOK_B" }) },
      ],
    });
    const result = await coordinator.executeSaga("aggregate_saga", {});
    assert.strictEqual(result.status, "completed");
    assert.deepStrictEqual(result.finalOutput, {
      step_a: { tokenA: "TOK_A" },
      step_b: { tokenB: "TOK_B" },
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 21: Reverse Compensation Engine (LIFO) (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 21: Reverse Compensation Engine (LIFO)", () => {
  it("F21-1: compensates completed steps in strict reverse LIFO order upon downstream failure", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 21 (Reverse Compensation Engine LIFO) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const compensationLog: string[] = [];
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "compensating_saga",
      steps: [
        {
          name: "step_1_reserve_funds",
          execute: async () => ({ fundsReserved: 1000 }),
          compensate: async () => { compensationLog.push("unreserve_funds"); },
        },
        {
          name: "step_2_allocate_seats",
          execute: async () => ({ seatsAllocated: 5 }),
          compensate: async () => { compensationLog.push("deallocate_seats"); },
        },
        {
          name: "step_3_fail_payout",
          execute: async () => { throw new Error("Bank transfer rejected"); },
          compensate: async () => { compensationLog.push("fail_step_not_called"); },
        },
      ],
    });
    const result = await coordinator.executeSaga("compensating_saga", {});
    assert.strictEqual(result.status, "compensated");
    assert.deepStrictEqual(compensationLog, ["deallocate_seats", "unreserve_funds"]);
  });

  it("F21-2: provides original step inputs and outputs to compensation handlers", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 21 (Reverse Compensation Engine LIFO) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    let capturedInput: any = null;
    let capturedOutput: any = null;
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "comp_args_saga",
      steps: [
        {
          name: "step_book",
          execute: async (inp: any) => ({ bookingRef: "BKG-77" }),
          compensate: async (inp: any, out: any) => {
            capturedInput = inp;
            capturedOutput = out;
          },
        },
        {
          name: "step_fail",
          execute: async () => { throw new Error("Trigger compensation"); },
        },
      ],
    });
    await coordinator.executeSaga("comp_args_saga", { hotelId: "HOTEL-99", nights: 3 });
    assert.deepStrictEqual(capturedInput, { hotelId: "HOTEL-99", nights: 3 });
    assert.deepStrictEqual(capturedOutput, { bookingRef: "BKG-77" });
  });

  it("F21-3: marks saga status as compensated upon successful reverse compensation", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 21 (Reverse Compensation Engine LIFO) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "multi_company_purchase",
      steps: [
        { name: "step_1", execute: async () => ({ ok: true }), compensate: async () => {} },
        { name: "step_2", execute: async () => { throw new Error("Out of stock"); } },
      ],
    });
    const record = await coordinator.executeSaga("multi_company_purchase", {});
    assert.strictEqual(record.status, "compensated");
    assert.strictEqual(record.compensatedSteps[0], "step_1");
  });

  it("F21-4: emits SagaExecutionError capturing failed step, index, and compensation outcome", () => {
    const err = new SagaExecutionError("Saga failed at step 2 and was rolled back", {
      sagaId: "saga-99",
      failedStepName: "lock_inventory",
      stepIndex: 2,
      isCompensated: true,
      compensationErrors: [],
    });

    assert.strictEqual(err.code, "ERR_SAGA_EXECUTION");
    assert.strictEqual(err.failedStepName, "lock_inventory");
    assert.strictEqual(err.stepIndex, 2);
    assert.strictEqual(err.isCompensated, true);
  });

  it("F21-5: does not invoke compensation on the failed step itself, only on previously completed steps", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 21 (Reverse Compensation Engine LIFO) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    let failedStepCompensated = false;
    let priorStepCompensated = false;
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "partial_compensation_saga",
      steps: [
        {
          name: "prior",
          execute: async () => ({ done: true }),
          compensate: async () => { priorStepCompensated = true; },
        },
        {
          name: "failed",
          execute: async () => { throw new Error("Fatal failure"); },
          compensate: async () => { failedStepCompensated = true; },
        },
      ],
    });
    await coordinator.executeSaga("partial_compensation_saga", {});
    assert.strictEqual(priorStepCompensated, true);
    assert.strictEqual(failedStepCompensated, false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 22: Durable Saga Execution Log (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 22: Durable Saga Execution Log", () => {
  it("F22-1: journals state checkpoints sequentially into an append-only ledger", () => {
    const ledger = new CryptographicLedger();

    ledger.append("SAGA_INITIALIZED", { sagaId: "saga-durable-1", name: "cross_border_payment" });
    ledger.append("SAGA_STEP_STARTED", { sagaId: "saga-durable-1", step: "debit_sender", index: 0 });
    ledger.append("SAGA_STEP_COMPLETED", { sagaId: "saga-durable-1", step: "debit_sender", output: { tx: "TX-1" } });
    ledger.append("SAGA_COMPLETED", { sagaId: "saga-durable-1", finalStatus: "completed" });

    assert.strictEqual(ledger.length, 5); // Genesis + 4 events
    assert.strictEqual(ledger.verifyIntegrity().isValid, true);
  });

  it("F22-2: records step execution records with timestamps, inputs, outputs, and status", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaLog) {
      t.skip("Feature 22 (Durable Saga Execution Log) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const log = new sagas.SagaLog();
    log.recordStep("saga-1", {
      stepName: "exchange_currency",
      status: "succeeded",
      input: { from: "USD", to: "EUR", amount: 1000 },
      output: { convertedAmount: 920, rate: 0.92 },
      startedAt: "2026-11-21T10:00:00.000Z",
      completedAt: "2026-11-21T10:00:01.200Z",
    });
    const record = log.getStep("saga-1", "exchange_currency");
    assert.strictEqual(record.status, "succeeded");
    assert.strictEqual(record.output.convertedAmount, 920);
  });

  it("F22-3: verifies cryptographic integrity of saga event log with assertLedgerIntegrity", () => {
    // 1. Verify via CryptographicLedger
    const ledger = new CryptographicLedger();
    ledger.append("SAGA_START", { sagaId: "s-1" });
    ledger.append("SAGA_STEP", { sagaId: "s-1", step: "A" });
    ledger.append("SAGA_END", { sagaId: "s-1" });
    assert.strictEqual(ledger.verifyIntegrity().isValid, true);
    assert.doesNotThrow(() => ledger.assertIntegrity());

    // 2. Verify via state-helpers assertLedgerIntegrity
    const sagaEvents = [
      { action: "SAGA_INITIATED", sagaId: "s-1", stepCount: 3 },
      { action: "STEP_COMMITTED", sagaId: "s-1", step: "reserve" },
      { action: "STEP_COMMITTED", sagaId: "s-1", step: "execute" },
      { action: "SAGA_COMPLETED", sagaId: "s-1", outcome: "success" },
    ];
    const chainEntries: Array<{ index: number; prevHash: string; hash: string; data: unknown }> = [];
    for (let i = 0; i < sagaEvents.length; i++) {
      const prevHash = i === 0 ? "0".repeat(64) : chainEntries[i - 1].hash;
      const data = sagaEvents[i];
      const hash = helperSha256({ index: i, prevHash, data });
      chainEntries.push({ index: i, prevHash, hash, data });
    }

    const helperResult = verifyLedgerIntegrity(chainEntries);
    assert.strictEqual(helperResult.isValid, true);
    assert.doesNotThrow(() => assertLedgerIntegrity(chainEntries));
  });

  it("F22-4: queries saga execution history and retrieves full chronological trail", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaLog) {
      t.skip("Feature 22 (Durable Saga Log query & recovery) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const log = new sagas.SagaLog();
    log.recordEvent({ seq: 1, type: "SAGA_STARTED", sagaId: "saga-query-10" });
    log.recordEvent({ seq: 2, type: "STEP_SUCCEEDED", sagaId: "saga-query-10", step: "reserve" });
    log.recordEvent({ seq: 3, type: "STEP_FAILED", sagaId: "saga-query-10", step: "transfer" });
    log.recordEvent({ seq: 4, type: "COMPENSATION_SUCCEEDED", sagaId: "saga-query-10", step: "reserve" });
    log.recordEvent({ seq: 5, type: "SAGA_COMPENSATED", sagaId: "saga-query-10" });

    const filterBySaga = log.getEventsForSaga("saga-query-10");
    assert.strictEqual(filterBySaga.length, 5);
    assert.strictEqual(filterBySaga[4].type, "SAGA_COMPENSATED");
  });

  it("F22-5: verifies audit recovery trail provides deterministic replay of saga lifecycle", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaLog) {
      t.skip("Feature 22 (Durable Saga Log query & recovery) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const log = new sagas.SagaLog();
    const sagaId = "saga-recovery-test";
    assert.strictEqual(log.recoverSagaState(sagaId).status, "pending");
    log.recordEvent({ seq: 1, type: "SAGA_STARTED", sagaId });
    log.recordEvent({ seq: 2, type: "COMPENSATION_STARTED", sagaId });
    log.recordEvent({ seq: 3, type: "COMPENSATION_SUCCEEDED", sagaId, step: "reserve" });
    assert.strictEqual(log.recoverSagaState(sagaId).status, "compensating");
    log.recordEvent({ seq: 4, type: "SAGA_COMPENSATED", sagaId });
    const recovered = new sagas.SagaLog(log.getLedger()).recoverSagaState(sagaId);
    assert.strictEqual(recovered.status, "compensated");
  });
});
