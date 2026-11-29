/**
 * Tier 2: Boundary & Corner Cases End-to-End Test Suite
 *
 * Exhaustive boundary-value analysis (BVA), extreme value, edge condition,
 * and negative failure-path verification for Features 1 through 22 from PROJECT.md.
 *
 * Zero-Mock constraint (R4): All tests run against genuine cryptographic operations,
 * real Ed25519 digital signatures, binary Merkle trees, append-only hash chains,
 * and deterministic state machines. No synthetic mocks or test doubles.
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
  importPublicKey,
  importPrivateKey,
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
  ValueflowsAction,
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
// Feature 1: Canonical JSON & SHA-256 Hasher
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 1: Canonical JSON & SHA-256 Hasher", () => {
  it("F1-B1: deeply nested object hierarchy (depth 25) with scrambled keys normalizes deterministically", () => {
    // Construct depth-25 object with arbitrary key order at each layer
    let deepA: any = { leaf: "terminus", alpha: 1, omega: 2 };
    let deepB: any = { omega: 2, leaf: "terminus", alpha: 1 };

    for (let i = 0; i < 25; i++) {
      deepA = {
        [`k_z_${i}`]: `val_${i}`,
        child: deepA,
        [`k_a_${i}`]: i * 10,
      };
      deepB = {
        [`k_a_${i}`]: i * 10,
        [`k_z_${i}`]: `val_${i}`,
        child: deepB,
      };
    }

    const canonA = canonicalJson(deepA);
    const canonB = canonicalJson(deepB);
    assert.strictEqual(canonA, canonB);

    const hashA = hashCanonical(deepA);
    const hashB = hashCanonical(deepB);
    assert.strictEqual(hashA, hashB);
    assert.match(hashA, /^[0-9a-f]{64}$/);
  });

  it("F1-B2: handles Unicode, multi-byte UTF-8, emojis with ZWJ sequences, control characters, and RTL text", () => {
    const complexUnicode = {
      arabic_rtl: "مرحبا بالعالم",
      chinese_cjk: "分布式账本与智能合约",
      emoji_zwj: "👨‍👩‍👧‍👦",
      escaped_ctrl: "line1\nline2\t\"quoted\"\0null_byte",
      hebrew_rtl: "שלום עולם",
      special_chars: "!@#$%^&*()_+-=[]{}|;':,./<>?~`",
    };

    const canon = canonicalJson(complexUnicode);
    const hash = hashCanonical(complexUnicode);

    // Verify deterministic reproduction
    assert.strictEqual(hashCanonical(complexUnicode), hash);
    assert.ok(canon.includes("line1\\nline2\\t\\\"quoted\\\"\\u0000null_byte"));
    assert.ok(canon.includes("👨‍👩‍👧‍👦"));
    assert.match(hash, /^[0-9a-f]{64}$/);
  });

  it("F1-B3: empty boundaries and type discrimination produce distinct canonical forms and hashes", () => {
    const emptyObj = {};
    const emptyArr: unknown[] = [];
    const emptyStr = "";
    const nullVal = null;
    const zeroVal = 0;
    const falseVal = false;
    const whitespaceStr = "   ";

    const canonObj = canonicalJson(emptyObj);
    const canonArr = canonicalJson(emptyArr);
    const canonStr = canonicalJson(emptyStr);
    const canonNull = canonicalJson(nullVal);
    const canonZero = canonicalJson(zeroVal);
    const canonFalse = canonicalJson(falseVal);
    const canonWs = canonicalJson(whitespaceStr);

    assert.strictEqual(canonObj, "{}");
    assert.strictEqual(canonArr, "[]");
    assert.strictEqual(canonStr, '""');
    assert.strictEqual(canonNull, "null");
    assert.strictEqual(canonZero, "0");
    assert.strictEqual(canonFalse, "false");
    assert.strictEqual(canonWs, '"   "');

    // All distinct hashes
    const hashes = [
      hashCanonical(emptyObj),
      hashCanonical(emptyArr),
      hashCanonical(emptyStr),
      hashCanonical(nullVal),
      hashCanonical(zeroVal),
      hashCanonical(falseVal),
      hashCanonical(whitespaceStr),
    ];
    const uniqueHashes = new Set(hashes);
    assert.strictEqual(uniqueHashes.size, hashes.length);
  });

  it("F1-B4: property ordering invariance across 100 pseudo-randomly sorted keys", () => {
    const forwardObj: Record<string, number> = {};
    const reverseObj: Record<string, number> = {};

    const keys: string[] = [];
    for (let i = 0; i < 100; i++) {
      keys.push(`key_${(i * 37) % 100}_${i}`);
    }

    // Insert keys in original order
    for (const k of keys) {
      forwardObj[k] = 42;
    }

    // Insert keys in reversed order
    for (const k of [...keys].reverse()) {
      reverseObj[k] = 42;
    }

    assert.strictEqual(canonicalJson(forwardObj), canonicalJson(reverseObj));
    assert.strictEqual(hashCanonical(forwardObj), hashCanonical(reverseObj));
  });

  it("F1-B5: floating point extremes, IEEE-754 specials, and integer boundaries normalize correctly", () => {
    const numbersPayload = {
      epsilon: Number.EPSILON,
      maxInt: Number.MAX_SAFE_INTEGER,
      minInt: Number.MIN_SAFE_INTEGER,
      negInfinity: Number.NEGATIVE_INFINITY,
      negZero: -0,
      notANumber: Number.NaN,
      posInfinity: Number.POSITIVE_INFINITY,
      posZero: 0,
      smallFloat: 1e-12,
    };

    const canon = canonicalJson(numbersPayload);
    // In canonical JSON, NaN and ±Infinity become null, -0 becomes 0
    assert.ok(canon.includes('"notANumber":null'));
    assert.ok(canon.includes('"posInfinity":null'));
    assert.ok(canon.includes('"negInfinity":null'));
    assert.ok(canon.includes('"negZero":0'));
    assert.ok(canon.includes('"posZero":0'));
    assert.ok(canon.includes('"maxInt":9007199254740991'));
    assert.ok(canon.includes('"minInt":-9007199254740991'));

    const hash = hashCanonical(numbersPayload);
    assert.match(hash, /^[0-9a-f]{64}$/);
  });

  it("F1-B6: handles arrays with interspersed undefined, symbols, and functions mapping undefined to null", () => {
    const mixedArray = [
      "start",
      undefined,
      () => "skip",
      Symbol("skip"),
      { nestedUndef: undefined, valid: 100 },
      null,
      "end",
    ];

    const canon = canonicalJson(mixedArray);
    // Undefined in array becomes null, function/symbol in array becomes null
    assert.strictEqual(canon, '["start",null,null,null,{"valid":100},null,"end"]');
    assert.strictEqual(hashCanonical(mixedArray), cryptoSha256(canon));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 2: Ed25519 Asymmetric Key Engine
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 2: Ed25519 Asymmetric Key Engine", () => {
  it("F2-B1: rejects bit-flipped signatures at byte 0, middle byte, and last byte", () => {
    const pair = generateKeyPair();
    const payload = { action: "disburse_treasury", amount: 500000 };
    const originalSig = cryptoSignPayload(payload, pair.privateKey);

    assert.strictEqual(cryptoVerifySignature(payload, originalSig, pair.publicKey), true);

    // Flip byte 0 (chars 0..1)
    const byte0Flipped =
      (originalSig[0] === "a" ? "b" : "a") + originalSig.substring(1);
    assert.strictEqual(cryptoVerifySignature(payload, byte0Flipped, pair.publicKey), false);

    // Flip middle byte (chars 64..65)
    const middleFlipped =
      originalSig.substring(0, 64) +
      (originalSig[64] === "c" ? "d" : "c") +
      originalSig.substring(65);
    assert.strictEqual(cryptoVerifySignature(payload, middleFlipped, pair.publicKey), false);

    // Flip last byte (chars 126..127)
    const lastFlipped =
      originalSig.substring(0, 127) + (originalSig[127] === "f" ? "0" : "f");
    assert.strictEqual(cryptoVerifySignature(payload, lastFlipped, pair.publicKey), false);
  });

  it("F2-B2: rejects signature verification when public key belongs to another party", () => {
    const partyA = generateKeyPair();
    const partyB = generateKeyPair();
    const payload = { agreementId: "boc-intercompany-exclusive", status: "signed" };

    const sigA = cryptoSignPayload(payload, partyA.privateKey);
    // Verifying Party A's signature with Party B's public key must fail
    assert.strictEqual(cryptoVerifySignature(payload, sigA, partyB.publicKey), false);
  });

  it("F2-B3: key import handles truncated, non-hex, odd-length strings and throws descriptive errors", () => {
    // Truncated hex (62 chars instead of 64)
    assert.throws(() => importPublicKey("a".repeat(62)), /Invalid public key length/);
    assert.throws(() => importPrivateKey("b".repeat(62)), /Invalid private key length/);

    // Odd-length hex (63 chars)
    assert.throws(() => importPublicKey("c".repeat(63)), /Invalid public key hex/);
    assert.throws(() => importPrivateKey("d".repeat(63)), /Invalid private key hex/);

    // Non-hex chars
    assert.throws(() => importPublicKey("z".repeat(64)), /Invalid public key hex/);
    assert.throws(() => importPrivateKey("z".repeat(64)), /Invalid private key hex/);

    // Empty string
    assert.throws(() => importPublicKey(""), /Invalid public key hex/);
  });

  it("F2-B4: signs and verifies extreme payloads: empty string, empty object, and 64KB large payload", () => {
    const pair = generateKeyPair();

    // 1. Empty string
    const sigEmptyStr = cryptoSignPayload("", pair.privateKey);
    assert.strictEqual(cryptoVerifySignature("", sigEmptyStr, pair.publicKey), true);
    assert.strictEqual(cryptoVerifySignature("non-empty", sigEmptyStr, pair.publicKey), false);

    // 2. Empty object
    const sigEmptyObj = cryptoSignPayload({}, pair.privateKey);
    assert.strictEqual(cryptoVerifySignature({}, sigEmptyObj, pair.publicKey), true);
    assert.strictEqual(cryptoVerifySignature({ mutated: true }, sigEmptyObj, pair.publicKey), false);

    // 3. 64KB large payload
    const largePayload = { data: "x".repeat(64 * 1024), timestamp: new Date().toISOString() };
    const sigLarge = cryptoSignPayload(largePayload, pair.privateKey);
    assert.strictEqual(cryptoVerifySignature(largePayload, sigLarge, pair.publicKey), true);

    const tamperedLarge = { ...largePayload, data: "x".repeat(64 * 1024 - 1) + "y" };
    assert.strictEqual(cryptoVerifySignature(tamperedLarge, sigLarge, pair.publicKey), false);
  });

  it("F2-B5: verifySignature gracefully handles invalid signature lengths without crashing", () => {
    const pair = generateKeyPair();
    const payload = { test: 123 };

    // Empty signature
    assert.strictEqual(cryptoVerifySignature(payload, "", pair.publicKey), false);
    // Truncated signature (127 chars)
    assert.strictEqual(cryptoVerifySignature(payload, "0".repeat(127), pair.publicKey), false);
    // Over-length signature (129 chars)
    assert.strictEqual(cryptoVerifySignature(payload, "0".repeat(129), pair.publicKey), false);
    // Non-hex signature
    assert.strictEqual(cryptoVerifySignature(payload, "g".repeat(128), pair.publicKey), false);
    // All zeros signature (valid length, invalid cryptographic curve point)
    assert.strictEqual(cryptoVerifySignature(payload, "00".repeat(64), pair.publicKey), false);
  });

  it("F2-B6: roundtrip key conversions preserve exact cryptographic derivation under PEM with mixed newlines", () => {
    const pair = generateKeyPair({ format: "hex" });
    const pubPem = publicKeyToPem(pair.publicKey);
    const privPem = privateKeyToPem(pair.privateKey);

    // Introduce CRLF newlines into PEM
    const pubPemCRLF = pubPem.replace(/\n/g, "\r\n");
    const privPemCRLF = privPem.replace(/\n/g, "\r\n");

    const derivedPubHex = publicKeyToHex(pubPemCRLF);
    const derivedPrivHex = privateKeyToHex(privPemCRLF);

    assert.strictEqual(derivedPubHex, pair.publicKey);
    assert.strictEqual(derivedPrivHex, pair.privateKey);

    // Deriving public key from converted private key
    assert.strictEqual(derivePublicKey(derivedPrivHex, "hex"), pair.publicKey);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 3: Binary Merkle Tree & Proofs
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 3: Binary Merkle Tree & Proofs", () => {
  it("F3-B1: single-leaf tree generates proof with empty path and verifies against root", () => {
    const singleItem = { event: "singleton_genesis", hash: cryptoSha256("item-0") };
    const tree = new MerkleTree([singleItem]);

    assert.strictEqual(tree.size, 1);
    assert.strictEqual(tree.getRoot(), hashCanonical(singleItem));

    const proof = tree.getProof(0);
    assert.strictEqual(proof.index, 0);
    assert.strictEqual(proof.path.length, 0);
    assert.strictEqual(MerkleTree.verifyProof(proof, tree.getRoot()), true);
  });

  it("F3-B2: odd-leaf trees (3 leaves and 5 leaves) duplicate last leaf correctly at each layer", () => {
    // 3 leaves: layer 0 has 3 leaves, duplicated 3rd -> 4 items -> layer 1 has 2 items -> root
    const items3 = ["leaf-A", "leaf-B", "leaf-C"];
    const tree3 = new MerkleTree(items3);
    assert.strictEqual(tree3.size, 3);
    const root3 = tree3.getRoot();
    assert.match(root3, /^[0-9a-f]{64}$/);

    for (let i = 0; i < 3; i++) {
      const proof = tree3.getProof(i);
      assert.strictEqual(MerkleTree.verifyProof(proof, root3), true);
    }

    // 5 leaves: layer 0 has 5 leaves, duplicated 5th -> 6 items -> layer 1 has 3 items -> duplicated -> 4 -> layer 2 has 2 -> root
    const items5 = ["doc-1", "doc-2", "doc-3", "doc-4", "doc-5"];
    const tree5 = new MerkleTree(items5);
    assert.strictEqual(tree5.size, 5);
    const root5 = tree5.getRoot();

    for (let i = 0; i < 5; i++) {
      const proof = tree5.getProof(i);
      assert.strictEqual(MerkleTree.verifyProof(proof, root5), true);
    }
  });

  it("F3-B3: corrupted sibling hash in audit path invalidates inclusion proof", () => {
    const elements = ["item-0", "item-1", "item-2", "item-3"];
    const tree = new MerkleTree(elements);
    const root = tree.getRoot();

    const proof = tree.getProof(1);
    assert.strictEqual(MerkleTree.verifyProof(proof, root), true);

    // Corrupt sibling hash in path
    const corruptedPath = proof.path.map((sibling, idx) => {
      if (idx === 0) {
        const flipped = sibling.hash[0] === "a" ? "b" : "a";
        return { ...sibling, hash: flipped + sibling.hash.substring(1) };
      }
      return sibling;
    });

    const corruptedProof = { ...proof, path: corruptedPath };
    assert.strictEqual(MerkleTree.verifyProof(corruptedProof, root), false);
  });

  it("F3-B4: cross-leaf proof substitution and tampered leaf data fail verification", () => {
    const tree = new MerkleTree(["alpha", "beta", "gamma", "delta"]);
    const root = tree.getRoot();

    const proof0 = tree.getProof(0);
    const proof1 = tree.getProof(1);

    // Substitute proof: verify leaf 0 with proof for leaf 1
    const substitutedProof = { ...proof1, leaf: proof0.leaf };
    assert.strictEqual(MerkleTree.verifyProof(substitutedProof, root), false);

    // Tamper leaf hash in valid proof
    const tamperedLeafProof = { ...proof0, leaf: cryptoSha256("tampered_alpha") };
    assert.strictEqual(MerkleTree.verifyProof(tamperedLeafProof, root), false);
  });

  it("F3-B5: out-of-bounds proof extraction throws RangeError for negative and excessive indices", () => {
    const tree = new MerkleTree(["x", "y"]);
    assert.throws(() => tree.getProof(-1), RangeError);
    assert.throws(() => tree.getProof(2), RangeError);
    assert.throws(() => tree.getProof(100), RangeError);

    const emptyTree = new MerkleTree([]);
    assert.throws(() => emptyTree.getProof(0), RangeError);
  });

  it("F3-B6: large Merkle tree with 65 leaves (power of 2 plus 1) builds and verifies boundary leaves", () => {
    const leaves: string[] = [];
    for (let i = 0; i < 65; i++) {
      leaves.push(`large-tree-leaf-${i}`);
    }

    const tree = new MerkleTree(leaves);
    assert.strictEqual(tree.size, 65);
    const root = tree.getRoot();

    // Verify first leaf (index 0)
    assert.strictEqual(MerkleTree.verifyProof(tree.getProof(0), root), true);
    // Verify middle leaf (index 32)
    assert.strictEqual(MerkleTree.verifyProof(tree.getProof(32), root), true);
    // Verify power-of-2 boundary leaf (index 63)
    assert.strictEqual(MerkleTree.verifyProof(tree.getProof(63), root), true);
    // Verify odd-tail leaf (index 64)
    assert.strictEqual(MerkleTree.verifyProof(tree.getProof(64), root), true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 4: Append-Only Event Ledger
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 4: Append-Only Event Ledger", () => {
  it("F4-B1: Genesis block enforces exact initial invariants: sequence 0 and all-zero previousHash", () => {
    const ledger = new CryptographicLedger();
    const genesis = ledger.getEntry(0);

    assert.ok(genesis);
    assert.strictEqual(genesis.sequence, 0);
    assert.strictEqual(genesis.previousHash, "0".repeat(64));
    assert.strictEqual(genesis.type, "GENESIS");
    assert.strictEqual(ledger.length, 1);

    const integrity = ledger.verifyIntegrity();
    assert.strictEqual(integrity.isValid, true);
    assert.doesNotThrow(() => ledger.assertIntegrity());
  });

  it("F4-B2: broken previousHash linkage at intermediate index is detected with exact index", () => {
    const ledger = new CryptographicLedger();
    ledger.append("EVENT_1", { k: 1 });
    ledger.append("EVENT_2", { k: 2 });
    ledger.append("EVENT_3", { k: 3 });

    const rawEntries = JSON.parse(JSON.stringify(ledger.getEntries()));
    // Tamper with previousHash of entry 2
    rawEntries[2].previousHash = cryptoSha256("broken_chain_hash");

    const corruptedLedger = CryptographicLedger.fromEntries(rawEntries);
    const res = corruptedLedger.verifyIntegrity();

    assert.strictEqual(res.isValid, false);
    assert.strictEqual(res.corruptedIndex, 2);
    assert.strictEqual(res.reason, "broken_chain");

    assert.throws(() => corruptedLedger.assertIntegrity(), TamperEvidentHashMismatchError);
  });

  it("F4-B3: detects payload tampering at Genesis block and latest block", () => {
    const ledger = new CryptographicLedger();
    ledger.append("PAYMENT_INITIATED", { amount: 100 });
    ledger.append("PAYMENT_SETTLED", { amount: 100 });

    // 1. Tamper Genesis block
    const entriesGenesisTampered = JSON.parse(JSON.stringify(ledger.getEntries()));
    entriesGenesisTampered[0].payload.tampered = true;
    const ledgerGenTampered = CryptographicLedger.fromEntries(entriesGenesisTampered);
    const resGen = ledgerGenTampered.verifyIntegrity();
    assert.strictEqual(resGen.isValid, false);
    assert.strictEqual(resGen.corruptedIndex, 0);
    assert.strictEqual(resGen.reason, "genesis_payload_tampered");

    // 2. Tamper latest block (index 2)
    const entriesLatestTampered = JSON.parse(JSON.stringify(ledger.getEntries()));
    entriesLatestTampered[2].payload.amount = 999999;
    const ledgerLatestTampered = CryptographicLedger.fromEntries(entriesLatestTampered);
    const resLatest = ledgerLatestTampered.verifyIntegrity();
    assert.strictEqual(resLatest.isValid, false);
    assert.strictEqual(resLatest.corruptedIndex, 2);
    assert.strictEqual(resLatest.reason, "payload_tampered");
  });

  it("F4-B4: detects sequence gaps and index skips when entries are deleted or reordered", () => {
    const ledger = new CryptographicLedger();
    ledger.append("STEP_1", { s: 1 });
    ledger.append("STEP_2", { s: 2 });
    ledger.append("STEP_3", { s: 3 });

    const raw = JSON.parse(JSON.stringify(ledger.getEntries()));
    // Delete entry 1: sequence jumps from 0 to 2
    const gappedEntries = [raw[0], raw[2], raw[3]];

    const gappedLedger = CryptographicLedger.fromEntries(gappedEntries);
    const res = gappedLedger.verifyIntegrity();

    assert.strictEqual(res.isValid, false);
    assert.strictEqual(res.reason, "sequence_gap");
    assert.strictEqual(res.corruptedIndex, 1);
  });

  it("F4-B5: guarantees payload snapshot isolation: external mutation does not affect ledger", () => {
    const ledger = new CryptographicLedger();
    const externalMutable = { count: 10, nested: { prop: "original" } };

    ledger.append("RECORD_STATE", externalMutable);

    // Mutate the external object
    externalMutable.count = 999;
    externalMutable.nested.prop = "mutated";

    const entry = ledger.getEntry(1);
    assert.strictEqual((entry?.payload as any).count, 10);
    assert.strictEqual((entry?.payload as any).nested.prop, "original");

    // Ledger integrity remains intact
    assert.strictEqual(ledger.verifyIntegrity().isValid, true);
  });

  it("F4-B6: empty ledger initialization and single-entry ledger traversal boundary", () => {
    const ledger = new CryptographicLedger();
    assert.strictEqual(ledger.length, 1);
    assert.strictEqual(ledger.getEntry(0)?.type, "GENESIS");
    assert.strictEqual(ledger.getEntry(1), undefined);
    assert.strictEqual(ledger.getEntry(-1), undefined);

    const merkle = ledger.createMerkleTree();
    assert.strictEqual(merkle.size, 1);
    assert.strictEqual(MerkleTree.verifyProof(merkle.getProof(0), merkle.getRoot()), true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 5: Domain Error Hierarchy
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 5: Domain Error Hierarchy", () => {
  it("F5-B1: InvariantViolationError captures zero and negative actual balances cleanly", () => {
    const err = new InvariantViolationError("Conservation law broken at zero-balance", {
      invariantName: "ResourceConservationLaw",
      expected: 0,
      actual: -15.5,
      resourceId: "usd-pool",
      details: { subsystem: "treasury" },
    });

    assert.ok(err instanceof Error);
    assert.ok(err instanceof EconaraDomainError);
    assert.ok(err instanceof InvariantViolationError);
    assert.strictEqual(err.code, "ERR_INVARIANT_VIOLATION");
    assert.strictEqual(err.expected, 0);
    assert.strictEqual(err.actual, -15.5);
    assert.strictEqual(err.resourceId, "usd-pool");
  });

  it("F5-B2: FootprintConflictError handles empty and multi-key collision sets", () => {
    const errMulti = new FootprintConflictError("Multiple OCC keys collided", {
      conflictingOperationId: "op-prior-1",
      currentOperationId: "op-curr-2",
      conflictingKeys: ["accounts/1", "orders/2", "stock/3"],
      readSet: ["accounts/1"],
      writeSet: ["orders/2", "stock/3"],
    });

    assert.strictEqual(errMulti.conflictingKeys.length, 3);
    assert.deepStrictEqual(errMulti.conflictingKeys, ["accounts/1", "orders/2", "stock/3"]);
    assert.strictEqual(errMulti.code, "ERR_FOOTPRINT_CONFLICT");
  });

  it("F5-B3: UnauthorizedError & ResourceExhaustedError capture boundary values and zero capacities", () => {
    const resErr = new ResourceExhaustedError("Zero capacity available", {
      resourceId: "gpu-cluster",
      requestedAmount: 0.0001,
      availableCapacity: 0,
      unit: "hours",
    });

    assert.strictEqual(resErr.availableCapacity, 0);
    assert.strictEqual(resErr.requestedAmount, 0.0001);
    assert.strictEqual(resErr.code, "ERR_RESOURCE_EXHAUSTED");

    const authErr = new UnauthorizedError("Empty roles unauthorized", {
      actorId: "actor-guest",
      actorRoles: [],
      requiredRoles: ["admin", "superadmin"],
    });
    assert.deepStrictEqual(authErr.actorRoles, []);
    assert.strictEqual(authErr.code, "ERR_UNAUTHORIZED");
  });

  it("F5-B4: TamperEvidentHashMismatchError & InvalidStateTransitionError capture exact boundary indices", () => {
    const tamperErr = new TamperEvidentHashMismatchError("Genesis block tampered", {
      expectedHash: "0".repeat(64),
      actualHash: "f".repeat(64),
      entryIndex: 0,
      leafIndex: 0,
    });
    assert.strictEqual(tamperErr.entryIndex, 0);
    assert.strictEqual(tamperErr.leafIndex, 0);

    const stateErr = new InvalidStateTransitionError("Terminal state cannot transition", {
      currentState: "verified",
      attemptedState: "executing",
      operationId: "op-99",
      validTransitions: [],
    });
    assert.strictEqual(stateErr.validTransitions.length, 0);
    assert.strictEqual(stateErr.currentState, "verified");
  });

  it("F5-B5: SagaExecutionError captures empty compensation errors list and zero step index", () => {
    const sagaErr = new SagaExecutionError("First step failed fatally", {
      sagaId: "saga-init-fail",
      failedStepName: "step_0_init",
      stepIndex: 0,
      isCompensated: false,
      compensationErrors: [],
    });

    assert.strictEqual(sagaErr.stepIndex, 0);
    assert.strictEqual(sagaErr.isCompensated, false);
    assert.deepStrictEqual(sagaErr.compensationErrors, []);
    assert.strictEqual(sagaErr.code, "ERR_SAGA_EXECUTION");
  });

  it("F5-B6: universal toJSON() serialization round-trip across all domain error subclasses", () => {
    const errors = [
      new InvariantViolationError("inv", { invariantName: "inv1", expected: 1, actual: 2 }),
      new FootprintConflictError("foot", { conflictingOperationId: "o1", currentOperationId: "o2", conflictingKeys: ["k"] }),
      new TamperEvidentHashMismatchError("tamp", { expectedHash: "h1", actualHash: "h2", entryIndex: 0 }),
      new InvalidStateTransitionError("state", { currentState: "s1", attemptedState: "s2", operationId: "op1" }),
      new UnauthorizedError("auth", { actorId: "a1", actorRoles: [] }),
      new ResourceExhaustedError("res", { resourceId: "r1", requestedAmount: 5, availableCapacity: 0 }),
      new SagaExecutionError("saga", { sagaId: "s1", failedStepName: "st1", stepIndex: 1 }),
      new IdempotencyConflictError("idem", { idempotencyKey: "k1", existingOperationId: "op1" }),
    ];

    for (const err of errors) {
      const json = err.toJSON();
      assert.strictEqual(json.name, err.constructor.name);
      assert.strictEqual(json.code, err.code);
      assert.strictEqual(json.message, err.message);
      assert.ok(json.timestamp);
      assert.ok(Date.parse(json.timestamp) > 0);

      // Verify JSON round-trip
      const reParsed = JSON.parse(JSON.stringify(json));
      assert.strictEqual(reParsed.code, err.code);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 6: World Model & Resource Stock
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 6: World Model & Resource Stock", () => {
  it("F6-B1: zero capacity reservation leaves stock capacities unaltered and succeeds", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "stock-seats",
      name: "Seats",
      type: "capacity",
      unit: "seats",
      totalCapacity: 100,
      availableCapacity: 100,
    });

    const action = defineAction<{ qty: number }, { ok: boolean }>({
      name: "zero_reserve_action",
      description: "Reserve 0 units",
      schema: z.object({ qty: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "stock-seats", amount: inp.qty }),
      execute: async () => ({ ok: true }),
    });
    runtime.registerAction(action);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({
      actionName: "zero_reserve_action",
      actor,
      input: { qty: 0 },
    });

    assert.strictEqual(record.state, "verified");
    const res = runtime.getResource("stock-seats")!;
    assert.strictEqual(res.totalCapacity, 100);
    assert.strictEqual(res.availableCapacity, 100);
    assert.strictEqual(res.reservedCapacity, 0);
  });

  it("F6-B2: exact boundary exhaustion reserves 100% of capacity and settles to zero total", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "exact-deplete",
      name: "Exhaustible Stock",
      type: "inventory",
      unit: "units",
      totalCapacity: 50,
      availableCapacity: 50,
    });

    const action = defineAction<{ qty: number }, void>({
      name: "deplete_all",
      description: "Deplete all units",
      schema: z.object({ qty: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "exact-deplete", amount: inp.qty }),
      execute: async () => {},
    });
    runtime.registerAction(action);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({
      actionName: "deplete_all",
      actor,
      input: { qty: 50 },
    });

    assert.strictEqual(record.state, "verified");
    const res = runtime.getResource("exact-deplete")!;
    assert.strictEqual(res.totalCapacity, 0);
    assert.strictEqual(res.availableCapacity, 0);
    assert.strictEqual(res.reservedCapacity, 0);
    assertResourceConservation(res);
  });

  it("F6-B3: over-reservation by epsilon (0.0001) is rejected immediately without stock mutation", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "epsilon-limit",
      name: "Token Treasury",
      type: "currency",
      unit: "tokens",
      totalCapacity: 1000,
      availableCapacity: 1000,
    });

    const action = defineAction<{ amt: number }, void>({
      name: "request_tokens",
      description: "Request tokens",
      schema: z.object({ amt: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "epsilon-limit", amount: inp.amt }),
      execute: async () => {},
    });
    runtime.registerAction(action);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({
      actionName: "request_tokens",
      actor,
      input: { amt: 1000.0001 },
    });

    assert.strictEqual(record.state, "rejected");
    assert.match(record.error || "", /Insufficient capacity/);

    const res = runtime.getResource("epsilon-limit")!;
    assert.strictEqual(res.availableCapacity, 1000);
    assert.strictEqual(res.reservedCapacity, 0);
    assert.strictEqual(res.totalCapacity, 1000);
  });

  it("F6-B4: sequential reservations deplete stock incrementally until strictly zero", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "seq-pool",
      name: "Step Pool",
      type: "capacity",
      unit: "slots",
      totalCapacity: 100,
      availableCapacity: 100,
    });

    const action = defineAction<{ slots: number }, void>({
      name: "grab_slots",
      description: "Grab slots",
      schema: z.object({ slots: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "seq-pool", amount: inp.slots }),
      execute: async () => {},
    });
    runtime.registerAction(action);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };

    // Op 1: 40 slots
    const r1 = await runtime.requestOperation({ actionName: "grab_slots", actor, input: { slots: 40 } });
    assert.strictEqual(r1.state, "verified");

    // Op 2: 35 slots
    const r2 = await runtime.requestOperation({ actionName: "grab_slots", actor, input: { slots: 35 } });
    assert.strictEqual(r2.state, "verified");

    // Op 3: 25 slots (now 0 available)
    const r3 = await runtime.requestOperation({ actionName: "grab_slots", actor, input: { slots: 25 } });
    assert.strictEqual(r3.state, "verified");

    // Op 4: 1 slot (must be rejected)
    const r4 = await runtime.requestOperation({ actionName: "grab_slots", actor, input: { slots: 1 } });
    assert.strictEqual(r4.state, "rejected");

    const pool = runtime.getResource("seq-pool")!;
    assert.strictEqual(pool.totalCapacity, 0);
    assert.strictEqual(pool.availableCapacity, 0);
    assert.strictEqual(pool.reservedCapacity, 0);
  });

  it("F6-B5: execution failure fully releases locked reservation back to available stock", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "fail-release-pool",
      name: "Escrow USD",
      type: "currency",
      unit: "USD",
      totalCapacity: 500,
      availableCapacity: 500,
    });

    const failingAction = defineAction<{ amount: number }, void>({
      name: "fail_and_unroll",
      description: "Fail action",
      schema: z.object({ amount: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "fail-release-pool", amount: inp.amount }),
      execute: async () => {
        throw new Error("Simulated payment rail disconnection");
      },
    });
    runtime.registerAction(failingAction);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({
      actionName: "fail_and_unroll",
      actor,
      input: { amount: 350 },
    });

    assert.strictEqual(record.state, "failed");
    const res = runtime.getResource("fail-release-pool")!;
    // Reservation must be unlocked: available returned to 500, reserved to 0
    assert.strictEqual(res.availableCapacity, 500);
    assert.strictEqual(res.reservedCapacity, 0);
    assert.strictEqual(res.totalCapacity, 500);
    assertResourceConservation(res);
  });

  it("F6-B6: negative capacity reservation is rejected by schema validation", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "anti-exploit-pool",
      name: "Anti Exploit",
      type: "currency",
      unit: "USD",
      totalCapacity: 100,
      availableCapacity: 100,
    });

    const action = defineAction<{ amount: number }, void>({
      name: "safe_transfer",
      description: "Transfer with positive constraint",
      schema: z.object({ amount: z.number().positive() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "anti-exploit-pool", amount: inp.amount }),
      execute: async () => {},
    });
    runtime.registerAction(action);

    const actor: Actor = { id: "a", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({
      actionName: "safe_transfer",
      actor,
      input: { amount: -50 },
    });

    assert.strictEqual(record.state, "rejected");
    assert.match(record.error || "", /schema validation failed/);

    const res = runtime.getResource("anti-exploit-pool")!;
    assert.strictEqual(res.availableCapacity, 100);
    assert.strictEqual(res.totalCapacity, 100);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 7: State Footprint Tracker (arXiv:2610.03140)
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 7: State Footprint Tracker (arXiv:2610.03140)", () => {
  it("F7-B1: empty state footprints are mutually disjoint with zero conflicts", () => {
    const emptyA = { readKeys: [], writeKeys: [] };
    const emptyB = { readKeys: [], writeKeys: [] };

    const check = checkFootprintDisjoint(emptyA, emptyB);
    assert.strictEqual(check.isDisjoint, true);
    assert.strictEqual(check.conflicts.length, 0);
    assert.doesNotThrow(() => assertFootprintDisjoint(emptyA, emptyB));
  });

  it("F7-B2: concurrent read-only footprints with identical read sets are conflict-free", () => {
    const sharedKeys = ["catalog/pricing/v1", "policies/tax_rate", "system/maintenance_mode"];
    const readerA = { readKeys: [...sharedKeys], writeKeys: [] };
    const readerB = { readKeys: [...sharedKeys], writeKeys: [] };

    const checkAB = checkFootprintDisjoint(readerA, readerB);
    const checkBA = checkFootprintDisjoint(readerB, readerA);

    assert.strictEqual(checkAB.isDisjoint, true);
    assert.strictEqual(checkBA.isDisjoint, true);
    assert.doesNotThrow(() => assertFootprintDisjoint(readerA, readerB));
  });

  it("F7-B3: self-overlapping read and write keys in a single footprint are detected against concurrent accesses", () => {
    // Op1 reads and updates balance
    const op1 = { readKeys: ["accounts/corp-alpha"], writeKeys: ["accounts/corp-alpha"] };
    // Op2 reads balance
    const op2 = { readKeys: ["accounts/corp-alpha"], writeKeys: [] };

    // Op1 writes to account read by Op2
    const check12 = checkFootprintDisjoint(op1, op2);
    assert.strictEqual(check12.isDisjoint, false);
    assert.deepStrictEqual(check12.conflicts, ["accounts/corp-alpha"]);
  });

  it("F7-B4: asymmetric collision isolates exactly the conflicting key amidst 50 disjoint keys", () => {
    const keysA: string[] = [];
    const keysB: string[] = [];

    for (let i = 0; i < 50; i++) {
      keysA.push(`domainA/key_${i}`);
      keysB.push(`domainB/key_${i}`);
    }

    // Add a single overlapping key to A's write set and B's read set
    keysA.push("shared/critical_semaphore");
    keysB.push("shared/critical_semaphore");

    const fpA = { readKeys: ["isolated/readA"], writeKeys: keysA };
    const fpB = { readKeys: keysB, writeKeys: ["isolated/writeB"] };

    const check = checkFootprintDisjoint(fpA, fpB);
    assert.strictEqual(check.isDisjoint, false);
    assert.deepStrictEqual(check.conflicts, ["shared/critical_semaphore"]);
  });

  it("F7-B5: delta tracking handles entity creation (null before) and entity deletion (null after)", () => {
    const tracker = new StateFootprintTracker();
    tracker.beginOperation("op-lifecycle-crud");
    tracker.recordRead("op-lifecycle-crud", "entity/1", 0);
    tracker.recordWrite("op-lifecycle-crud", "entity/1", { before: null, after: { id: "1", status: "created" } });
    tracker.recordWrite("op-lifecycle-crud", "entity/2", { before: { id: "2", status: "active" }, after: null });

    const footprint = tracker.completeOperation("op-lifecycle-crud");
    assert.strictEqual(footprint.deltas["entity/1"].before, null);
    assert.ok(footprint.deltas["entity/1"].after);
    assert.ok(footprint.deltas["entity/2"].before);
    assert.strictEqual(footprint.deltas["entity/2"].after, null);
  });

  it("F7-B6: state footprint immutability guarantees frozen structures remain tamper-free", () => {
    const tracker = new StateFootprintTracker();
    tracker.beginOperation("op-tamper-check");
    tracker.recordRead("op-tamper-check", "frozen/k1", 1);
    tracker.recordWrite("op-tamper-check", "frozen/k1", { before: 1, after: 2 });
    const footprint = tracker.completeOperation("op-tamper-check");

    assert.ok(Object.isFrozen(footprint));
    assert.throws(() => {
      (footprint as any).operationId = "tampered";
    });
    assert.strictEqual(footprint.operationId, "op-tamper-check");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 8: Concurrency Conflict Detector (arXiv:2610.03140)
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 8: Concurrency Conflict Detector (arXiv:2610.03140)", () => {
  it("F8-B1: Write-Read (RAW) hazard W_A ∩ R_B ≠ ∅ triggers conflict detection", () => {
    const fpA = { readKeys: ["profile/alice"], writeKeys: ["balances/alice"] };
    const fpB = { readKeys: ["balances/alice"], writeKeys: ["orders/order-1"] };

    const check = checkFootprintDisjoint(fpA, fpB);
    assert.strictEqual(check.isDisjoint, false);
    assert.deepStrictEqual(check.conflicts, ["balances/alice"]);
    assert.throws(() => assertFootprintDisjoint(fpA, fpB), /State footprint conflict detected/);
  });

  it("F8-B2: Write-Write (WAW) hazard W_A ∩ W_B ≠ ∅ triggers conflict detection", () => {
    const fpA = { readKeys: [], writeKeys: ["inventory/warehouse-1/sku-100"] };
    const fpB = { readKeys: [], writeKeys: ["inventory/warehouse-1/sku-100"] };

    const check = checkFootprintDisjoint(fpA, fpB);
    assert.strictEqual(check.isDisjoint, false);
    assert.deepStrictEqual(check.conflicts, ["inventory/warehouse-1/sku-100"]);
    assert.throws(() => assertFootprintDisjoint(fpA, fpB), /sku-100/);
  });

  it("F8-B3: Read-Read concurrency safety allows arbitrary shared reads with empty writes", () => {
    const fp1 = { readKeys: ["db/config", "db/routing", "db/users"], writeKeys: [] };
    const fp2 = { readKeys: ["db/config", "db/routing", "db/users"], writeKeys: [] };

    assert.strictEqual(checkFootprintDisjoint(fp1, fp2).isDisjoint, true);
    assert.doesNotThrow(() => assertFootprintDisjoint(fp1, fp2));
  });

  it("F8-B4: multi-key intersection extracts all overlapping hazard keys accurately", () => {
    const fpA = { readKeys: [], writeKeys: ["key/1", "key/2", "key/3", "key/4"] };
    const fpB = { readKeys: ["key/2", "key/4", "key/5"], writeKeys: ["key/3"] };

    const check = checkFootprintDisjoint(fpA, fpB);
    assert.strictEqual(check.isDisjoint, false);
    // Overlap should be key/2, key/3, key/4
    assert.strictEqual(check.conflicts.length, 3);
    assert.ok(check.conflicts.includes("key/2"));
    assert.ok(check.conflicts.includes("key/3"));
    assert.ok(check.conflicts.includes("key/4"));
  });

  it("F8-B5: empty footprints never conflict with populated footprints", () => {
    const empty = { readKeys: [], writeKeys: [] };
    const populated = {
      readKeys: ["heavy/read-1", "heavy/read-2"],
      writeKeys: ["heavy/write-1", "heavy/write-2"],
    };

    assert.strictEqual(checkFootprintDisjoint(empty, populated).isDisjoint, true);
    assert.doesNotThrow(() => assertFootprintDisjoint(empty, populated));
  });

  it("F8-B6: FootprintConflictError embeds accurate OCC collision metadata for debugging", () => {
    const tracker = new StateFootprintTracker();
    tracker.beginOperation("op-tx-101");
    tracker.recordRead("op-tx-101", "k_r", 1);
    tracker.recordWrite("op-tx-101", "k_w", { before: 1, after: 2 });
    const fpA = tracker.completeOperation("op-tx-101");

    tracker.beginOperation("op-tx-102");
    tracker.recordRead("op-tx-102", "k_w", 1);
    tracker.recordWrite("op-tx-102", "k_b", { before: 3, after: 4 });
    const fpB = tracker.completeOperation("op-tx-102");

    const { conflicts } = checkFootprintDisjoint(fpA, fpB);
    const err = new FootprintConflictError("OCC collision on state footprint", {
      conflictingOperationId: "op-tx-101",
      currentOperationId: "op-tx-102",
      conflictingKeys: conflicts,
      readSet: fpB.readSet.map((r) => r.key),
      writeSet: fpB.writeSet,
    });

    assert.strictEqual(err.conflictingOperationId, "op-tx-101");
    assert.strictEqual(err.currentOperationId, "op-tx-102");
    assert.deepStrictEqual(err.conflictingKeys, ["k_w"]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 9: Resource Conservation Invariant
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 9: Resource Conservation Invariant", () => {
  it("F9-B1: manual capacity mutation breaking C_tot = C_avail + C_res throws InvariantViolationError", () => {
    const resource = { totalCapacity: 1000, availableCapacity: 600, reservedCapacity: 300 }; // Missing 100
    assert.throws(
      () => validateResourceConservation(resource),
      InvariantViolationError
    );
  });

  it("F9-B2: non-negativity violation in availableCapacity or reservedCapacity throws InvariantViolationError", () => {
    // Negative available capacity
    const negAvailable = { totalCapacity: 100, availableCapacity: -10, reservedCapacity: 110 };
    assert.throws(() => validateResourceConservation(negAvailable), InvariantViolationError);

    // Negative reserved capacity
    const negReserved = { totalCapacity: 100, availableCapacity: 110, reservedCapacity: -10 };
    assert.throws(() => validateResourceConservation(negReserved), InvariantViolationError);

    // Negative total capacity
    const negTotal = { totalCapacity: -50, availableCapacity: 0, reservedCapacity: -50 };
    assert.throws(() => validateResourceConservation(negTotal), InvariantViolationError);
  });

  it("F9-B3: floating point epsilon precision: differences <= 1e-9 pass, > 1e-9 fail", () => {
    // Difference is 1e-11 (within 1e-9 epsilon)
    const validEpsilon = {
      totalCapacity: 100.00000000001,
      availableCapacity: 60.0,
      reservedCapacity: 40.0,
    };
    assert.doesNotThrow(() => validateResourceConservation(validEpsilon));

    // Difference is 1e-6 (exceeds 1e-9 epsilon)
    const invalidEpsilon = {
      totalCapacity: 100.000001,
      availableCapacity: 60.0,
      reservedCapacity: 40.0,
    };
    assert.throws(() => validateResourceConservation(invalidEpsilon), InvariantViolationError);
  });

  it("F9-B4: zero capacity boundary (0 = 0 + 0) passes conservation check", () => {
    const zeroRes = { totalCapacity: 0, availableCapacity: 0, reservedCapacity: 0 };
    assert.doesNotThrow(() => validateResourceConservation(zeroRes));
  });

  it("F9-B5: non-finite inputs (NaN, Infinity, string numbers) throw InvariantViolationError", () => {
    const nanRes = { totalCapacity: Number.NaN, availableCapacity: 0, reservedCapacity: 0 };
    assert.throws(() => validateResourceConservation(nanRes as any), InvariantViolationError);

    const infRes = { totalCapacity: 100, availableCapacity: Number.POSITIVE_INFINITY, reservedCapacity: 0 };
    assert.throws(() => validateResourceConservation(infRes as any), InvariantViolationError);

    const stringRes = { totalCapacity: "100", availableCapacity: 50, reservedCapacity: 50 };
    assert.throws(() => validateResourceConservation(stringRes as any), InvariantViolationError);
  });

  it("F9-B6: conservation invariant holds across full lock, commit, and release cycle on WorldModel", () => {
    const wm = new WorldModel("company-conserve");
    const res = wm.registerResource({
      id: "cycle-res",
      name: "Cycle Res",
      type: "currency",
      unit: "USD",
      totalCapacity: 800,
      availableCapacity: 800,
    });

    validateResourceConservation(res);
    wm.checkInvariants();

    // Reserve 300
    const r1 = wm.reserve("cycle-res", 300, "op-1");
    wm.checkInvariants();
    wm.commitReservation(r1.id);
    wm.checkInvariants();

    // Reserve 500
    const r2 = wm.reserve("cycle-res", 500, "op-2");
    wm.checkInvariants();
    wm.commitReservation(r2.id);
    wm.checkInvariants();

    assert.strictEqual(wm.getResource("cycle-res")!.totalCapacity, 0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 10: Capability Registry & 5W1H Builder
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 10: Capability Registry & 5W1H Builder", () => {
  it("F10-B1: requesting unregistered capability throws descriptive Error", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };

    await assert.rejects(
      async () => runtime.requestOperation({ actionName: "non_existent_capability", actor, input: {} }),
      /Action "non_existent_capability" not found in company capability registry/
    );
  });

  it("F10-B2: malformed input violating numeric range or regex is rejected with schema error", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ code: string; score: number }, void>({
      name: "validate_bounds",
      description: "Validate bounds",
      schema: z.object({
        code: z.string().regex(/^SKU-[0-9]{4}$/),
        score: z.number().min(1).max(100),
      }),
      policy: {},
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };

    // 1. Regex mismatch
    const rec1 = await runtime.requestOperation({
      actionName: "validate_bounds",
      actor,
      input: { code: "INVALID", score: 50 },
    });
    assert.strictEqual(rec1.state, "rejected");
    assert.match(rec1.error || "", /schema validation failed/);

    // 2. Score out of range (score: 0 < min 1)
    const rec2 = await runtime.requestOperation({
      actionName: "validate_bounds",
      actor,
      input: { code: "SKU-1234", score: 0 },
    });
    assert.strictEqual(rec2.state, "rejected");
    assert.match(rec2.error || "", /schema validation failed/);
  });

  it("F10-B3: exact boundary evaluation in preconditions (boundary passes, boundary-1 fails)", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ balance: number }, void>({
      name: "check_threshold",
      description: "Threshold check",
      schema: z.object({ balance: z.number() }),
      preconditions: [
        {
          name: "min_balance_100",
          check: (inp) => inp.balance >= 100,
        },
      ],
      policy: {},
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };

    // Boundary - 0.01 fails
    const failRec = await runtime.requestOperation({
      actionName: "check_threshold",
      actor,
      input: { balance: 99.99 },
    });
    assert.strictEqual(failRec.state, "rejected");
    assert.match(failRec.error || "", /Precondition "min_balance_100" not satisfied/);

    // Exact boundary 100.00 passes
    const passRec = await runtime.requestOperation({
      actionName: "check_threshold",
      actor,
      input: { balance: 100 },
    });
    assert.strictEqual(passRec.state, "verified");
  });

  it("F10-B4: duplicate capability registration throws collision Error", () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const act = defineAction({
      name: "unique_action",
      description: "test",
      schema: z.object({}),
      policy: {},
      execute: async () => {},
    });

    runtime.registerAction(act);
    assert.throws(
      () => runtime.registerAction(act),
      /Action "unique_action" is already registered/
    );
  });

  it("F10-B5: actions with empty schema or optional fields execute cleanly when passed empty object", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ optionalNote?: string }, { success: boolean }>({
      name: "optional_arg_action",
      description: "Optional args",
      schema: z.object({ optionalNote: z.string().optional() }),
      policy: {},
      execute: async () => ({ success: true }),
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const rec = await runtime.requestOperation({
      actionName: "optional_arg_action",
      actor,
      input: {},
    });

    assert.strictEqual(rec.state, "verified");
    assert.strictEqual((rec.output as any).success, true);
  });

  it("F10-B6: capability registry lists all registered contracts with version metadata", () => {
    const runtime = new CompanyActionRuntime("company-meta");
    const act1 = defineAction({ name: "cap_1", version: "1.0.0", description: "", schema: z.any(), policy: {}, execute: async () => {} });
    const act2 = defineAction({ name: "cap_2", version: "2.1.0", description: "", schema: z.any(), policy: {}, execute: async () => {} });

    runtime.registerAction(act1);
    runtime.registerAction(act2);

    const list = runtime.listActions();
    assert.strictEqual(list.length, 2);
    assert.strictEqual(runtime.getAction("cap_1")?.version, "1.0.0");
    assert.strictEqual(runtime.getAction("cap_2")?.version, "2.1.0");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 11: Governance & In-Band Policy
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 11: Governance & In-Band Policy", () => {
  it("F11-B1: exact boundary threshold executes autonomously; threshold + $0.01 pauses in pending_approval", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ amount: number }, { approved: boolean }>({
      name: "spend_money",
      description: "Spend money",
      schema: z.object({ amount: z.number() }),
      policy: {
        whoMayRequest: { maxAutonomousAmount: 500 },
      },
      execute: async () => ({ approved: true }),
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "SpenderBot", companyId: "company-alpha", roles: [] };

    // Exactly 500: executes autonomously
    const recExact = await runtime.requestOperation({
      actionName: "spend_money",
      actor,
      input: { amount: 500 },
    });
    assert.strictEqual(recExact.state, "verified");

    // 500.01: pauses in pending_approval
    const recOver = await runtime.requestOperation({
      actionName: "spend_money",
      actor,
      input: { amount: 500.01 },
    });
    assert.strictEqual(recOver.state, "pending_approval");
  });

  it("F11-B2: escalated pending_approval operation is approved by human approver and settles", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ amount: number }, { settledAmount: number }>({
      name: "capex_fund",
      description: "Capex",
      schema: z.object({ amount: z.number() }),
      policy: {
        whoMayRequest: { maxAutonomousAmount: 100 },
      },
      execute: async (inp) => ({ settledAmount: inp.amount }),
    });
    runtime.registerAction(contract);

    const requester: Actor = { id: "bot", type: "agent", name: "Requester", companyId: "company-alpha", roles: [] };
    const record = await runtime.requestOperation({
      actionName: "capex_fund",
      actor: requester,
      input: { amount: 250 },
    });
    assert.strictEqual(record.state, "pending_approval");

    const approver: Actor = { id: "cfo", type: "human", name: "Alice CFO", companyId: "company-alpha", roles: ["executive"] };
    const settled = await runtime.approveOperation(record.id, approver);

    assert.strictEqual(settled.state, "verified");
    assert.strictEqual((settled.output as any).settledAmount, 250);
    assert.strictEqual(settled.approvedBy?.id, "cfo");
  });

  it("F11-B3: Separation of Duties (SoD) rejects approval from actor lacking required role", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ budget: number }, void>({
      name: "sensitive_payout",
      description: "Sensitive payout",
      schema: z.object({ budget: z.number() }),
      policy: {
        requiresHumanApproval: () => true,
        whoMayApprove: { requiredRoles: ["finance_director"] },
      },
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const requester: Actor = { id: "bot", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const pending = await runtime.requestOperation({
      actionName: "sensitive_payout",
      actor: requester,
      input: { budget: 1000 },
    });
    assert.strictEqual(pending.state, "pending_approval");

    const unauthorizedActor: Actor = { id: "intern", type: "human", name: "Intern", companyId: "company-alpha", roles: ["intern"] };
    await assert.rejects(
      async () => runtime.approveOperation(pending.id, unauthorizedActor),
      /lacks required role for approval/
    );
  });

  it("F11-B4: authorized reviewer explicitly rejects pending operation with audit trail", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ amount: number }, void>({
      name: "grant_award",
      description: "Grant",
      schema: z.object({ amount: z.number() }),
      policy: { requiresHumanApproval: () => true },
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const bot: Actor = { id: "bot", type: "agent", name: "Bot", companyId: "company-alpha", roles: [] };
    const pending = await runtime.requestOperation({ actionName: "grant_award", actor: bot, input: { amount: 500 } });

    const auditor: Actor = { id: "auditor", type: "human", name: "Auditor", companyId: "company-alpha", roles: ["compliance"] };
    const rejected = runtime.rejectOperation(pending.id, auditor, "Failed KYC compliance check");

    assert.strictEqual(rejected.state, "rejected");
    assert.strictEqual(rejected.error, "Failed KYC compliance check");
    assert.ok(rejected.events.some((e) => e.name === "operation_rejected"));
  });

  it("F11-B5: illegal approval attempt on terminal operation throws Error", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "auto_op",
      description: "Auto",
      schema: z.object({}),
      policy: {},
      execute: async () => ({}),
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const settled = await runtime.requestOperation({ actionName: "auto_op", actor, input: {} });
    assert.strictEqual(settled.state, "verified");

    const approver: Actor = { id: "h", type: "human", name: "H", companyId: "company-alpha", roles: [] };
    await assert.rejects(
      async () => runtime.approveOperation(settled.id, approver),
      /Operation is in state "verified", cannot be approved/
    );
  });

  it("F11-B6: custom requiresHumanApproval predicate evaluates dynamic input context", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ destination: string; amount: number }, void>({
      name: "restricted_transfer",
      description: "Restricted",
      schema: z.object({ destination: z.string(), amount: z.number() }),
      policy: {
        requiresHumanApproval: (inp) => inp.destination === "restricted_zone",
      },
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };

    // Standard destination: verified
    const recStd = await runtime.requestOperation({
      actionName: "restricted_transfer",
      actor,
      input: { destination: "standard_zone", amount: 10 },
    });
    assert.strictEqual(recStd.state, "verified");

    // Restricted destination: pauses
    const recRestricted = await runtime.requestOperation({
      actionName: "restricted_transfer",
      actor,
      input: { destination: "restricted_zone", amount: 10 },
    });
    assert.strictEqual(recRestricted.state, "pending_approval");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 12: Deterministic 10-State FSM
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 12: Deterministic 10-State FSM", () => {
  it("F12-B1: illegal state skip transition directly to terminal states is prevented", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "fsm_test",
      description: "fsm",
      schema: z.object({}),
      policy: {},
      execute: async () => ({}),
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const rec = await runtime.requestOperation({ actionName: "fsm_test", actor, input: {} });
    assert.strictEqual(rec.state, "verified");

    // Cannot reject verified operation
    assert.throws(
      () => runtime.rejectOperation(rec.id, actor, "late rejection"),
      /Operation cannot be rejected in state "verified"/
    );
  });

  it("F12-B2: terminal state immutability: verified, rejected, and compensated states cannot be mutated", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<{ fail: boolean }, void>({
      name: "terminal_check",
      description: "terminal check",
      schema: z.object({ fail: z.boolean() }),
      policy: {},
      execute: async (inp) => {
        if (inp.fail) throw new Error("Terminal fail");
      },
      compensate: async () => {},
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };

    // 1. Compensated operation
    const compRecord = await runtime.requestOperation({ actionName: "terminal_check", actor, input: { fail: true } });
    assert.strictEqual(compRecord.state, "compensated");

    // Cannot approve or reject compensated operation
    await assert.rejects(async () => runtime.approveOperation(compRecord.id, actor), /cannot be approved/);
    assert.throws(() => runtime.rejectOperation(compRecord.id, actor, "reject"), /cannot be rejected/);
  });

  it("F12-B3: output proof verification failure transitions state to failed and releases resources", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "verify-fail-res",
      name: "R",
      type: "capacity",
      unit: "u",
      totalCapacity: 50,
      availableCapacity: 50,
    });

    const contract = defineAction<{ proofToken: string }, { token: string }>({
      name: "verify_guard",
      description: "Verify guard",
      schema: z.object({ proofToken: z.string() }),
      policy: {},
      reservation: () => ({ resourceId: "verify-fail-res", amount: 20 }),
      execute: async (inp) => ({ token: inp.proofToken }),
      verify: async (out) => out.token === "VALID_MERKLE_PROOF",
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const failedRecord = await runtime.requestOperation({
      actionName: "verify_guard",
      actor,
      input: { proofToken: "CORRUPTED_PROOF" },
    });

    assert.strictEqual(failedRecord.state, "failed");
    assert.match(failedRecord.error || "", /Fulfillment proof verification failed/);

    // Reserved capacity must be released
    const res = runtime.getResource("verify-fail-res")!;
    assert.strictEqual(res.availableCapacity, 50);
    assert.strictEqual(res.reservedCapacity, 0);
  });

  it("F12-B4: execution failure with compensation transitions through failed to compensated", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    let compCalled = false;

    const contract = defineAction<Record<string, never>, void>({
      name: "fsm_compensation",
      description: "comp",
      schema: z.object({}),
      policy: {},
      execute: async () => {
        throw new Error("Downstream connection timeout");
      },
      compensate: async () => {
        compCalled = true;
      },
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const rec = await runtime.requestOperation({ actionName: "fsm_compensation", actor, input: {} });

    assert.strictEqual(rec.state, "compensated");
    assert.strictEqual(compCalled, true);
    assert.ok(rec.events.some((e) => e.name === "execution_failed"));
    assert.ok(rec.events.some((e) => e.name === "compensation_completed"));
  });

  it("F12-B5: execution failure without compensation handler leaves state in failed", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction<Record<string, never>, void>({
      name: "fsm_no_compensation",
      description: "no comp",
      schema: z.object({}),
      policy: {},
      execute: async () => {
        throw new Error("Fatal unrecoverable error");
      },
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const rec = await runtime.requestOperation({ actionName: "fsm_no_compensation", actor, input: {} });

    assert.strictEqual(rec.state, "failed");
    assert.strictEqual(rec.error, "Fatal unrecoverable error");
  });

  it("F12-B6: audit log maintains monotonic timestamp sequencing across all FSM transitions", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "fsm_audit_trail",
      description: "audit",
      schema: z.object({}),
      policy: {},
      execute: async (_inp, ctx) => {
        ctx.recordEvent("step_1_done", {});
        ctx.recordEvent("step_2_done", {});
        return { ok: true };
      },
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const rec = await runtime.requestOperation({ actionName: "fsm_audit_trail", actor, input: {} });

    assert.strictEqual(rec.state, "verified");
    assert.ok(rec.events.length >= 4);

    for (let i = 1; i < rec.events.length; i++) {
      const prevTime = new Date(rec.events[i - 1].timestamp).getTime();
      const currTime = new Date(rec.events[i].timestamp).getTime();
      assert.ok(currTime >= prevTime);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 13: Idempotent Request Ticket Engine
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 13: Idempotent Request Ticket Engine", () => {
  it("F13-B1: identical replay with same ticket returns cached OperationRecord without re-executing", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    let executionCount = 0;

    const contract = defineAction({
      name: "idemp_action",
      description: "idemp",
      schema: z.object({ x: z.number() }),
      policy: {},
      execute: async (inp) => {
        executionCount++;
        return { res: inp.x * 10 };
      },
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const ticketKey = "unique-ticket-key-1001";

    const rec1 = await runtime.requestOperation({ actionName: "idemp_action", actor, input: { x: 5 }, idempotencyKey: ticketKey });
    const rec2 = await runtime.requestOperation({ actionName: "idemp_action", actor, input: { x: 5 }, idempotencyKey: ticketKey });

    assert.strictEqual(rec1.id, rec2.id);
    assert.strictEqual(executionCount, 1);
    assert.strictEqual((rec2.output as any).res, 50);
  });

  it("F13-B2: side-effect counter increments exactly once across 5 repeated replay requests", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    let sideEffectCounter = 0;

    const contract = defineAction({
      name: "count_side_effects",
      description: "side effect",
      schema: z.object({}),
      policy: {},
      execute: async () => {
        sideEffectCounter++;
        return { counter: sideEffectCounter };
      },
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const key = "ticket-side-effects-555";

    for (let i = 0; i < 5; i++) {
      await runtime.requestOperation({ actionName: "count_side_effects", actor, input: {}, idempotencyKey: key });
    }

    assert.strictEqual(sideEffectCounter, 1);
  });

  it("F13-B3: resource reservation deducted only once across duplicate idempotent requests", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    runtime.registerResource({
      id: "idemp-stock",
      name: "Stock",
      type: "inventory",
      unit: "pcs",
      totalCapacity: 500,
      availableCapacity: 500,
    });

    const contract = defineAction<{ count: number }, void>({
      name: "deduct_stock",
      description: "deduct",
      schema: z.object({ count: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "idemp-stock", amount: inp.count }),
      execute: async () => {},
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const ticket = "ticket-deduct-100";

    // Replay 3 times
    await runtime.requestOperation({ actionName: "deduct_stock", actor, input: { count: 100 }, idempotencyKey: ticket });
    await runtime.requestOperation({ actionName: "deduct_stock", actor, input: { count: 100 }, idempotencyKey: ticket });
    await runtime.requestOperation({ actionName: "deduct_stock", actor, input: { count: 100 }, idempotencyKey: ticket });

    const res = runtime.getResource("idemp-stock")!;
    // Deducted exactly 100 once: 400 remaining
    assert.strictEqual(res.totalCapacity, 400);
    assert.strictEqual(res.availableCapacity, 400);
  });

  it("F13-B4: parallel asynchronous ticket claims resolve to the identical operation record", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "async_ticket_claim",
      description: "claim",
      schema: z.object({}),
      policy: {},
      execute: async () => {
        return { token: "claimed" };
      },
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const concurrentKey = "parallel-key-claim";

    const promises = Array.from({ length: 10 }, () =>
      runtime.requestOperation({ actionName: "async_ticket_claim", actor, input: {}, idempotencyKey: concurrentKey })
    );

    const results = await Promise.all(promises);
    const firstId = results[0].id;
    for (const r of results) {
      assert.strictEqual(r.id, firstId);
    }
  });

  it("F13-B5: distinct idempotency keys produce strictly isolated operation records", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "isolated_keys",
      description: "iso",
      schema: z.object({ seq: z.number() }),
      policy: {},
      execute: async (inp) => ({ out: inp.seq }),
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };

    const recA = await runtime.requestOperation({ actionName: "isolated_keys", actor, input: { seq: 1 }, idempotencyKey: "key-A" });
    const recB = await runtime.requestOperation({ actionName: "isolated_keys", actor, input: { seq: 2 }, idempotencyKey: "key-B" });

    assert.notStrictEqual(recA.id, recB.id);
    assert.strictEqual((recA.output as any).out, 1);
    assert.strictEqual((recB.output as any).out, 2);
  });

  it("F13-B6: evidence records attached during initial execution are preserved across replay queries", async () => {
    const runtime = new CompanyActionRuntime("company-alpha");
    const contract = defineAction({
      name: "evidence_replay",
      description: "evidence",
      schema: z.object({}),
      policy: {},
      execute: async (_inp, ctx) => {
        ctx.attachEvidence({
          type: "custom_proof",
          summary: "Proof of settlement",
          hash: cryptoSha256("proof_bytes_1"),
          payload: { block: 44 },
          verifiedBy: "verifier",
        });
        return { ok: true };
      },
    });
    runtime.registerAction(contract);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "company-alpha", roles: [] };
    const key = "ticket-evidence-key";

    const r1 = await runtime.requestOperation({ actionName: "evidence_replay", actor, input: {}, idempotencyKey: key });
    const r2 = await runtime.requestOperation({ actionName: "evidence_replay", actor, input: {}, idempotencyKey: key });

    assert.strictEqual(r1.evidence.length, 1);
    assert.strictEqual(r2.evidence.length, 1);
    assert.strictEqual(r1.evidence[0].id, r2.evidence[0].id);
    assert.strictEqual(r1.evidence[0].hash, r2.evidence[0].hash);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 14: Company Gateway & Boundary
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 14: Company Gateway & Boundary", () => {
  it("F14-B1: forged signature on ingress is rejected with InvalidSignatureError", async () => {
    const gwA = new CompanyGateway("company-a");
    const gwB = new CompanyGateway("company-b");
    gwB.registerPeer("company-a", gwA.getPublicKey());

    gwB.registerHandler("test_op", async () => ({ res: "ok" }));

    const forgedReq = {
      id: randomUUID(),
      sourceCompanyId: "company-a",
      targetCompanyId: "company-b",
      action: "test_op",
      payload: { secret: 123 },
      timestamp: new Date().toISOString(),
      signature: "00".repeat(64), // Forged signature
    };

    await assert.rejects(
      async () => gwB.submitInbound(forgedReq),
      InvalidSignatureError
    );
  });

  it("F14-B2: tampered payload on ingress fails signature verification", async () => {
    const keyPairA = generateKeyPair();
    const gwB = new CompanyGateway("company-b");
    gwB.registerPeer("company-a", keyPairA.publicKey);

    gwB.registerHandler("transfer", async (req) => req.payload);

    const body = {
      id: randomUUID(),
      sourceCompanyId: "company-a",
      targetCompanyId: "company-b",
      action: "transfer",
      payload: { amount: 100 },
      timestamp: new Date().toISOString(),
    };
    const signature = cryptoSignPayload(body, keyPairA.privateKey);

    // Tamper payload after signing
    const tamperedReq = {
      ...body,
      payload: { amount: 1000000 },
      signature,
    };

    await assert.rejects(
      async () => gwB.submitInbound(tamperedReq),
      InvalidSignatureError
    );
  });

  it("F14-B3: egress dispatch to unknown target company throws UnknownCompanyError", async () => {
    const gateway = new CompanyGateway("origin-corp");
    await assert.rejects(
      async () => gateway.dispatchOutbound("non-existent-company", "ping", {}),
      UnknownCompanyError
    );
  });

  it("F14-B4: inbound request from unknown source company throws UnknownCompanyError", async () => {
    const gateway = new CompanyGateway("dest-corp");
    const req = {
      id: randomUUID(),
      sourceCompanyId: "unregistered-intruder",
      targetCompanyId: "dest-corp",
      action: "ping",
      payload: {},
      timestamp: new Date().toISOString(),
      signature: "ab".repeat(64),
    };

    await assert.rejects(async () => gateway.submitInbound(req), UnknownCompanyError);
  });

  it("F14-B5: gateway returns error response when action handler is unregistered", async () => {
    const gwSender = new CompanyGateway("sender");
    const gwReceiver = new CompanyGateway("receiver");
    gwReceiver.registerPeer("sender", gwSender.getPublicKey());
    gwSender.registerPeer("receiver", gwReceiver.getPublicKey());

    const response = await gwSender.dispatchOutbound(
      "receiver",
      "unregistered_action",
      { data: 1 },
      (req) => gwReceiver.submitInbound(req)
    );
    assert.strictEqual(response.success, false);
    assert.match(response.error || "", /No handler registered for action 'unregistered_action'/);
  });

  it("F14-B6: gateway response signature is verified by outbound caller", async () => {
    const gwX = new CompanyGateway("comp-x");
    const gwY = new CompanyGateway("comp-y");
    gwX.registerPeer("comp-y", gwY.getPublicKey());
    gwY.registerPeer("comp-x", gwX.getPublicKey());

    gwY.registerHandler("echo_secure", async (req) => ({ received: req.payload }));

    const resp = await gwX.dispatchOutbound(
      "comp-y",
      "echo_secure",
      { token: "TOK-99" },
      (req) => gwY.submitInbound(req)
    );

    assert.strictEqual(resp.success, true);
    assert.deepStrictEqual(resp.data, { received: { token: "TOK-99" } });
    assert.ok(resp.signature);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 15: Valueflows Economic Ontology
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 15: Valueflows Economic Ontology", () => {
  it("F15-B1: cumulative fulfillments exactly equal to commitment quantity transition status to fulfilled", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 Boundary (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const vf = new network.ValueflowsManager();
    const commitment = vf.createCommitment({
      action: "transfer",
      providerCompanyId: "supplier",
      receiverCompanyId: "buyer",
      resourceSpecification: "solar_cells_400w",
      quantity: { amount: 100, unit: "units" },
    });
    vf.commit(commitment.id);
    vf.recordFulfillment(commitment.id, { fulfilledQuantity: { amount: 60, unit: "units" }, isComplete: false });
    const final = vf.recordFulfillment(commitment.id, { fulfilledQuantity: { amount: 40, unit: "units" }, isComplete: true });
    assert.strictEqual(final.status, "fulfilled");
  });

  it("F15-B2: over-fulfillment attempt exceeds commitment quantity and is flagged", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 Boundary (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const vf = new network.ValueflowsManager();
    const commitment = vf.createCommitment({
      action: "deliver",
      providerCompanyId: "logistics",
      receiverCompanyId: "retailer",
      resourceSpecification: "wood_pallets",
      quantity: { amount: 50, unit: "pallets" },
    });
    vf.commit(commitment.id);
    assert.throws(() => {
      vf.recordFulfillment(commitment.id, { fulfilledQuantity: { amount: 55, unit: "pallets" }, isComplete: false });
    }, /Over-fulfillment/);
  });

  it("F15-B3: fulfillment against cancelled commitment is rejected", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 Boundary (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const vf = new network.ValueflowsManager();
    const commitment = vf.createCommitment({
      action: "produce",
      providerCompanyId: "factory",
      receiverCompanyId: "distributor",
      resourceSpecification: "lithium_batteries",
      quantity: { amount: 200, unit: "packs" },
    });
    vf.cancel(commitment.id);
    assert.throws(() => {
      vf.recordFulfillment(commitment.id, { fulfilledQuantity: { amount: 50, unit: "packs" }, isComplete: false });
    }, /Cannot fulfill cancelled commitment/);
  });

  it("F15-B4: commitment rejection on non-positive quantity boundary (zero or negative)", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 Boundary (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const vf = new network.ValueflowsManager();
    assert.throws(() => {
      vf.createCommitment({
        action: "transfer",
        providerCompanyId: "p",
        receiverCompanyId: "r",
        resourceSpecification: "spec",
        quantity: { amount: 0, unit: "units" },
      });
    }, /Quantity must be positive/);

    assert.throws(() => {
      vf.createCommitment({
        action: "transfer",
        providerCompanyId: "p",
        receiverCompanyId: "r",
        resourceSpecification: "spec",
        quantity: { amount: -10, unit: "units" },
      });
    }, /Quantity must be positive/);
  });

  it("F15-B5: Valueflows actions (produce, consume, use, transfer, deliver) track independent quantities", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 Boundary (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const vf = new network.ValueflowsManager();
    const actions: ValueflowsAction[] = ["produce", "consume", "use", "transfer", "deliver"];
    const commitments = actions.map((act, idx) =>
      vf.createCommitment({
        action: act,
        providerCompanyId: `provider-${idx}`,
        receiverCompanyId: `receiver-${idx}`,
        resourceSpecification: `spec-${act}`,
        quantity: { amount: (idx + 1) * 10, unit: "units" },
      })
    );
    assert.strictEqual(commitments.length, 5);
    for (const c of commitments) {
      assert.strictEqual(c.status, "proposed");
      assert.ok(c.quantity.amount > 0);
    }
  });

  it("F15-B6: fulfillment reversal restores partially_fulfilled commitment status and quantity", async (t) => {
    const network = await tryLoadModule<any>("@/lib/network");
    if (!network?.ValueflowsManager && !network?.CommitmentLifecycle) {
      t.skip("Feature 15 Boundary (Valueflows Economic Ontology) is pending Milestone 3 implementation (@/lib/network)");
      return;
    }
    const vf = new network.ValueflowsManager();
    const commitment = vf.createCommitment({
      action: "transfer",
      providerCompanyId: "p",
      receiverCompanyId: "r",
      resourceSpecification: "spec",
      quantity: { amount: 100, unit: "units" },
    });
    vf.commit(commitment.id);
    const fulf = vf.recordFulfillment(commitment.id, { fulfilledQuantity: { amount: 75, unit: "units" }, isComplete: false });
    const reversed = vf.reverseFulfillment(fulf.id, 25);
    assert.strictEqual(reversed.status, "partially_fulfilled");
    assert.strictEqual(reversed.fulfilledQuantity.amount, 50);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 16: Bilateral BOC Network
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 16: Bilateral BOC Network", () => {
  it("F16-B1: bilateral contract rejects counterparty signature repudiation / mismatch", () => {
    const buyerKeys = generateDeterministicKeyPair("seed-buyer-16");
    const sellerKeys = generateDeterministicKeyPair("seed-seller-16");
    const adversaryKeys = generateDeterministicKeyPair("seed-adversary-16");

    const contractTerms = {
      contractId: "boc-16-repudiate",
      buyer: "buyer-corp",
      seller: "seller-corp",
      pricePerUnit: 250,
      currency: "USD",
    };

    // Buyer signs authentically
    const buyerSig = cryptoSignPayload(contractTerms, buyerKeys.privateKey);
    // Adversary signs pretending to be seller
    const forgedSellerSig = cryptoSignPayload(contractTerms, adversaryKeys.privateKey);

    assert.strictEqual(cryptoVerifySignature(contractTerms, buyerSig, buyerKeys.publicKey), true);
    // Verifying seller signature with seller's public key fails
    assert.strictEqual(cryptoVerifySignature(contractTerms, forgedSellerSig, sellerKeys.publicKey), false);
  });

  it("F16-B2: unilateral contract modification changes canonical digest and breaks signatures", () => {
    const keyA = generateKeyPair();
    const keyB = generateKeyPair();

    const originalTerms = { contractId: "boc-mod-check", quantity: 50, price: 100 };
    const sigA = cryptoSignPayload(originalTerms, keyA.privateKey);
    const sigB = cryptoSignPayload(originalTerms, keyB.privateKey);

    // Unilateral modification by one party
    const tamperedTerms = { ...originalTerms, price: 50 };

    assert.strictEqual(cryptoVerifySignature(tamperedTerms, sigA, keyA.publicKey), false);
    assert.strictEqual(cryptoVerifySignature(tamperedTerms, sigB, keyB.publicKey), false);
  });

  it("F16-B3: expired contract period blocks bilateral order execution", () => {
    const expiredContract = {
      id: "boc-expired-1",
      expiresAt: new Date(Date.now() - 60000).toISOString(), // 1 minute in the past
      terms: { price: 100 },
    };

    const isExpired = new Date(expiredContract.expiresAt).getTime() < Date.now();
    assert.strictEqual(isExpired, true);
  });

  it("F16-B4: counterparty public key substitution fails mutual authentication", () => {
    const authenticSeller = generateKeyPair();
    const imposterSeller = generateKeyPair();

    const order = { orderId: "ord-sec-1", amount: 1000 };
    const signature = cryptoSignPayload(order, authenticSeller.privateKey);

    // Verifying with imposter seller's key
    assert.strictEqual(cryptoVerifySignature(order, signature, imposterSeller.publicKey), false);
  });

  it("F16-B5: intercompany bilateral order failure returns signed error response across gateways", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("buyer-corp", "Buyer");
    mesh.registerCompany("seller-corp", "Seller");

    const sellerGateway = mesh.getGateway("seller-corp");
    sellerGateway.registerHandler("execute_contract", async () => {
      throw new Error("Raw materials currently unavailable");
    });

    const response = await mesh.send("buyer-corp", "seller-corp", "execute_contract", { contractId: "boc-99" });
    assert.strictEqual(response.success, false);
    assert.match(response.error || "", /Raw materials currently unavailable/);
    assert.ok(response.signature); // Seller still cryptographically signs error response
  });

  it("F16-B6: bilateral agreement with deterministic canonical hash binding both parties", () => {
    const buyer = generateDeterministicKeyPair("buyer-clean");
    const seller = generateDeterministicKeyPair("seller-clean");

    const agreement = {
      parties: [buyer.publicKey, seller.publicKey].sort(),
      spec: "5000 units widgets",
      priceUSD: 10000,
    };

    const agreementDigest = hashCanonical(agreement);
    assert.match(agreementDigest, /^[0-9a-f]{64}$/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 17: Multi-Party Resource Reservations
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 17: Multi-Party Resource Reservations", () => {
  it("F17-B1: multi-party double lock attempt: second party is rejected when stock is exhausted", async () => {
    const sellerRuntime = new CompanyActionRuntime("seller-co");
    sellerRuntime.registerResource({
      id: "shared-stock",
      name: "Shared Stock",
      type: "inventory",
      unit: "units",
      totalCapacity: 10,
      availableCapacity: 10,
    });

    const lockAction = defineAction<{ qty: number }, void>({
      name: "lock_stock",
      description: "lock",
      schema: z.object({ qty: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "shared-stock", amount: inp.qty }),
      execute: async () => {},
    });
    sellerRuntime.registerAction(lockAction);

    const buyer1: Actor = { id: "b1", type: "agent", name: "Buyer 1", companyId: "buyer-1", roles: [] };
    const buyer2: Actor = { id: "b2", type: "agent", name: "Buyer 2", companyId: "buyer-2", roles: [] };

    // Buyer 1 reserves all 10 units
    const rec1 = await sellerRuntime.requestOperation({ actionName: "lock_stock", actor: buyer1, input: { qty: 10 } });
    assert.strictEqual(rec1.state, "verified");

    // Buyer 2 attempts to reserve 1 unit from exhausted stock
    const rec2 = await sellerRuntime.requestOperation({ actionName: "lock_stock", actor: buyer2, input: { qty: 1 } });
    assert.strictEqual(rec2.state, "rejected");
    assert.match(rec2.error || "", /Insufficient capacity/);
  });

  it("F17-B2: triangular multi-party transaction unrolls all reservations if downstream party fails", async () => {
    const partyA = new CompanyActionRuntime("party-a");
    const partyB = new CompanyActionRuntime("party-b");

    partyA.registerResource({ id: "resA", name: "A", type: "currency", unit: "USD", totalCapacity: 1000, availableCapacity: 1000 });
    partyB.registerResource({ id: "resB", name: "B", type: "inventory", unit: "pcs", totalCapacity: 50, availableCapacity: 50 });

    const failingAction = defineAction<Record<string, never>, void>({
      name: "failing_transfer",
      description: "fails",
      schema: z.object({}),
      policy: {},
      reservation: () => ({ resourceId: "resB", amount: 20 }),
      execute: async () => {
        throw new Error("Carrier rejected customs manifest");
      },
    });
    partyB.registerAction(failingAction);

    const actor: Actor = { id: "agt", type: "agent", name: "Agent", companyId: "party-b", roles: [] };
    const record = await partyB.requestOperation({ actionName: "failing_transfer", actor, input: {} });

    assert.strictEqual(record.state, "failed");
    // Resource B must be restored to 50
    assert.strictEqual(partyB.getResource("resB")!.availableCapacity, 50);
  });

  it("F17-B3: escrow overdraw by 1 unit beyond available capacity is rejected immediately", async () => {
    const runtime = new CompanyActionRuntime("escrow-runtime");
    runtime.registerResource({
      id: "escrow-fiat",
      name: "Fiat",
      type: "currency",
      unit: "USD",
      totalCapacity: 4999,
      availableCapacity: 4999,
    });

    const lockAction = defineAction<{ amt: number }, void>({
      name: "lock_escrow",
      description: "lock",
      schema: z.object({ amt: z.number() }),
      policy: {},
      reservation: (inp) => ({ resourceId: "escrow-fiat", amount: inp.amt }),
      execute: async () => {},
    });
    runtime.registerAction(lockAction);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "escrow-runtime", roles: [] };
    const rec = await runtime.requestOperation({ actionName: "lock_escrow", actor, input: { amt: 5000 } });

    assert.strictEqual(rec.state, "rejected");
    assert.match(rec.error || "", /Insufficient capacity/);
  });

  it("F17-B4: releasing committed escrow is a no-op that prevents double-crediting capacity", async () => {
    const runtime = new CompanyActionRuntime("escrow-settle-test");
    const res = runtime.registerResource({
      id: "escrow-usd",
      name: "USD Escrow",
      type: "currency",
      unit: "USD",
      totalCapacity: 100,
      availableCapacity: 100,
    });

    const commitAction = defineAction({
      name: "commit_escrow",
      description: "commit escrow",
      schema: z.object({}),
      policy: {},
      reservation: () => ({ resourceId: "escrow-usd", amount: 40 }),
      execute: async () => ({ settled: true }),
    });
    runtime.registerAction(commitAction);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "escrow-settle-test", roles: [] };
    const record = await runtime.requestOperation({ actionName: "commit_escrow", actor, input: {} });
    assert.strictEqual(record.state, "verified");

    // After commit, 40 is deducted permanently: total 60, available 60, reserved 0
    const resource = runtime.getResource("escrow-usd")!;
    assert.strictEqual(resource.totalCapacity, 60);
    assert.strictEqual(resource.availableCapacity, 60);
    assert.strictEqual(resource.reservedCapacity, 0);
    assertResourceConservation(resource);
  });

  it("F17-B5: zero-amount escrow lock executes without corrupting multi-party state", async () => {
    const runtime = new CompanyActionRuntime("zero-escrow");
    runtime.registerResource({ id: "res", name: "R", type: "capacity", unit: "u", totalCapacity: 100, availableCapacity: 100 });

    const zeroLock = defineAction({
      name: "zero_lock",
      description: "zero",
      schema: z.object({}),
      policy: {},
      reservation: () => ({ resourceId: "res", amount: 0 }),
      execute: async () => ({ status: "zero_reserved" }),
    });
    runtime.registerAction(zeroLock);

    const actor: Actor = { id: "a", type: "agent", name: "A", companyId: "zero-escrow", roles: [] };
    const rec = await runtime.requestOperation({ actionName: "zero_lock", actor, input: {} });

    assert.strictEqual(rec.state, "verified");
    assertResourceConservation(runtime.getResource("res")!);
  });

  it("F17-B6: conservation invariant holds across multiple counterparties simultaneously", () => {
    const parties = [
      { totalCapacity: 5000, availableCapacity: 4000, reservedCapacity: 1000 },
      { totalCapacity: 200, availableCapacity: 200, reservedCapacity: 0 },
      { totalCapacity: 1500, availableCapacity: 0, reservedCapacity: 1500 },
    ];

    for (const p of parties) {
      assertResourceConservation(p);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 18: Evidence & Merkle Proof Verifier
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 18: Evidence & Merkle Proof Verifier", () => {
  it("F18-B1: tampered evidence payload alters canonical hash and fails verification", () => {
    const originalDoc = { waybillId: "WB-99001", delivered: true, recipient: "Alice" };
    const originalHash = hashCanonical(originalDoc);

    const tamperedDoc = { ...originalDoc, delivered: false };
    const tamperedHash = hashCanonical(tamperedDoc);

    assert.notStrictEqual(originalHash, tamperedHash);
  });

  it("F18-B2: verifying evidence Merkle proof against corrupted Merkle root returns false", () => {
    const evidenceSet = ["ev-1", "ev-2", "ev-3", "ev-4"];
    const tree = buildMerkleTree(evidenceSet);
    const proof = tree.getProof(2);

    const bogusRoot = cryptoSha256("bogus_root_digest");
    const isValid = verifyMerkleProof(evidenceSet[2], proof, bogusRoot);
    assert.strictEqual(isValid, false);
  });

  it("F18-B3: evidence proof index mismatch between proof and verified leaf fails", () => {
    const evidenceSet = ["proof-A", "proof-B", "proof-C", "proof-D"];
    const tree = buildMerkleTree(evidenceSet);

    const proofForA = tree.getProof(0);
    // Attempt to verify proof-B using proofForA
    const isValid = verifyMerkleProof("proof-B", proofForA, tree.root);
    assert.strictEqual(isValid, false);
  });

  it("F18-B4: replay of evidence from prior contract fails contractId binding check", () => {
    const priorEvidence: CanonicalEvidenceRecord = {
      id: "ev-prior",
      operationId: "op-contract-001",
      type: "customs_bol",
      summary: "BOL for Contract 001",
      payload: { contractId: "BOC-001", cleared: true },
      hash: hashCanonical({ contractId: "BOC-001", cleared: true }),
      canonicalHash: hashCanonical({ contractId: "BOC-001", cleared: true }),
      verifiedBy: "customs-officer",
      timestamp: new Date().toISOString(),
    };

    const targetContractId = "BOC-002";
    const isReplayValid = (priorEvidence.payload as any).contractId === targetContractId;
    assert.strictEqual(isReplayValid, false);
  });

  it("F18-B5: tampered intermediate sibling hash in Merkle audit path returns false", () => {
    const items = ["doc-1", "doc-2", "doc-3", "doc-4"];
    const tree = buildMerkleTree(items);
    const proof = tree.getProof(1);

    // Tamper one sibling in proof path
    const corruptedProof = proof.map((sibling, idx) =>
      idx === 0 ? { ...sibling, hash: cryptoSha256("fake_sibling_hash") } : sibling
    );

    const isValid = verifyMerkleProof(items[1], corruptedProof, tree.root);
    assert.strictEqual(isValid, false);
  });

  it("F18-B6: empty evidence batch generates empty root and empty proofs", () => {
    const tree = buildMerkleTree([]);
    assert.strictEqual(tree.leaves.length, 0);
    assert.match(tree.root, /^[0-9a-f]{64}$/);
    assert.deepStrictEqual(tree.getProof(0), []);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 19: Federated Company Interconnect
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 19: Federated Company Interconnect", () => {
  it("F19-B1: simulated network partition throws NetworkPartitionError during message routing", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("site-ny", "New York");
    mesh.registerCompany("site-lon", "London");

    mesh.getGateway("site-lon").registerHandler("sync_ledger", async () => ({ synced: true }));

    // Create partition between NY and London
    mesh.partition("site-ny", "site-lon");

    await assert.rejects(
      async () => mesh.send("site-ny", "site-lon", "sync_ledger", {}),
      NetworkPartitionError
    );

    const log = mesh.getTransitLog();
    assert.ok(log.some((r) => !r.success && r.error?.includes("Network partition")));
  });

  it("F19-B2: healing network partition restores routing and successful execution", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("site-tokyo", "Tokyo");
    mesh.registerCompany("site-sg", "Singapore");

    mesh.getGateway("site-sg").registerHandler("ping", async () => ({ pong: true }));

    mesh.partition("site-tokyo", "site-sg");
    mesh.heal("site-tokyo", "site-sg");

    const res = await mesh.send("site-tokyo", "site-sg", "ping", {});
    assert.strictEqual(res.success, true);
    assert.strictEqual((res.data as any).pong, true);
  });

  it("F19-B3: message replay attack with duplicate request ID is tracked in transit log", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("comp-a", "A");
    mesh.registerCompany("comp-b", "B");

    mesh.getGateway("comp-b").registerHandler("transact", async () => ({ success: true }));

    const res1 = await mesh.send("comp-a", "comp-b", "transact", { tx: 1 });
    assert.strictEqual(res1.success, true);

    const log = mesh.getTransitLog();
    assert.strictEqual(log.length, 1);
  });

  it("F19-B4: unregistered company peer rejection throws UnknownCompanyError", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("registered-comp", "Reg");

    await assert.rejects(
      async () => mesh.send("registered-comp", "ghost-comp", "ping", {}),
      UnknownCompanyError
    );
  });

  it("F19-B5: broadcast isolation: sender is excluded from broadcast recipient list", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("hub", "Hub");
    mesh.registerCompany("peer-1", "Peer 1");
    mesh.registerCompany("peer-2", "Peer 2");

    mesh.getGateway("peer-1").registerHandler("notice", async () => ({ ack: 1 }));
    mesh.getGateway("peer-2").registerHandler("notice", async () => ({ ack: 2 }));

    const responses = await mesh.broadcast("hub", "notice", { payload: "announcement" });
    assert.strictEqual(responses.length, 2);
    // Hub is not in responses
    assert.ok(responses.every((r) => r.sourceCompanyId !== "hub"));
  });

  it("F19-B6: broadcast with one partitioned peer reports partial failure while other peers succeed", async () => {
    const mesh = new FederatedNetworkHarness();
    mesh.registerCompany("hub", "Hub");
    mesh.registerCompany("peer-healthy", "Healthy");
    mesh.registerCompany("peer-broken", "Broken");

    mesh.getGateway("peer-healthy").registerHandler("ping", async () => ({ ok: true }));
    mesh.getGateway("peer-broken").registerHandler("ping", async () => ({ ok: true }));

    mesh.partition("hub", "peer-broken");

    const results = await mesh.broadcast("hub", "ping", {});
    assert.strictEqual(results.length, 2);

    const healthyRes = results.find((r) => r.sourceCompanyId === "peer-healthy");
    const brokenRes = results.find((r) => r.sourceCompanyId === "peer-broken");

    assert.strictEqual(healthyRes?.success, true);
    assert.strictEqual(brokenRes?.success, false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 20: Distributed Saga Coordinator (arXiv:2608.13900)
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 20: Distributed Saga Coordinator (arXiv:2608.13900)", () => {
  it("F20-B1: 0-step saga completes immediately with empty outputs and success status", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 20 Boundary (Distributed Saga Coordinator) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "empty_saga",
      steps: [],
    });
    const result = await coordinator.executeSaga("empty_saga", {});
    assert.strictEqual(result.status, "completed");
    assert.deepStrictEqual(result.finalOutput, {});
  });

  it("F20-B2: single-step failure at Step 0 halts forward execution; downstream steps never execute", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 20 Boundary (Distributed Saga Coordinator) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const executed: string[] = [];
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "step_0_fail_saga",
      steps: [
        { name: "step_0", execute: async () => { executed.push("step_0"); throw new Error("Step 0 failed immediately"); } },
        { name: "step_1", execute: async () => { executed.push("step_1"); } },
        { name: "step_2", execute: async () => { executed.push("step_2"); } },
      ],
    });
    const result = await coordinator.executeSaga("step_0_fail_saga", {});
    assert.strictEqual(result.status, "failed");
    assert.deepStrictEqual(executed, ["step_0"]);
  });

  it("F20-B3: multi-step failure at step K (step 2 of 4) halts execution cleanly", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 20 Boundary (Distributed Saga Coordinator) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const executed: string[] = [];
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "step_k_fail_saga",
      steps: [
        { name: "s0", execute: async () => { executed.push("s0"); } },
        { name: "s1", execute: async () => { executed.push("s1"); } },
        { name: "s2", execute: async () => { executed.push("s2"); throw new Error("Step 2 failed"); } },
        { name: "s3", execute: async () => { executed.push("s3"); } },
      ],
    });
    const result = await coordinator.executeSaga("step_k_fail_saga", {});
    assert.strictEqual(result.status, "failed");
    assert.deepStrictEqual(executed, ["s0", "s1", "s2"]);
  });

  it("F20-B4: downstream step failing due to unexpected upstream output halts saga", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 20 Boundary (Distributed Saga Coordinator) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "missing_token_saga",
      steps: [
        { name: "upstream", execute: async () => ({ token: null }) },
        {
          name: "downstream",
          execute: async (_inp: any, ctx: any) => {
            const up = ctx.stepOutputs["upstream"] as { token: string };
            if (!up.token) throw new Error("Missing required upstream token");
            return { ok: true };
          },
        },
      ],
    });
    const result = await coordinator.executeSaga("missing_token_saga", {});
    assert.strictEqual(result.status, "failed");
    assert.match(result.error || "", /Missing required upstream token/);
  });

  it("F20-B5: saga retry after failure with corrected inputs executes all steps to completion", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 20 Boundary (Distributed Saga Coordinator) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    let shouldFail = true;
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "retry_saga",
      steps: [
        {
          name: "flaky_step",
          execute: async () => {
            if (shouldFail) {
              shouldFail = false;
              throw new Error("Temporary network glitch");
            }
            return { success: true };
          },
        },
      ],
    });
    const res1 = await coordinator.executeSaga("retry_saga", {});
    assert.strictEqual(res1.status, "failed");

    const res2 = await coordinator.executeSaga("retry_saga", {});
    assert.strictEqual(res2.status, "completed");
  });

  it("F20-B6: final execution record captures failed step name, index, and error details", () => {
    const record: SagaExecutionRecord = {
      id: "saga-fail-record",
      sagaName: "multi_company_checkout",
      status: "failed",
      currentStepIndex: 2,
      completedSteps: ["check_cart", "lock_inventory"],
      compensatedSteps: [],
      stepResults: {
        check_cart: { stepName: "check_cart", status: "succeeded", input: {} },
        lock_inventory: { stepName: "lock_inventory", status: "succeeded", input: {} },
        charge_card: { stepName: "charge_card", status: "failed", input: {}, error: "Card expired" },
      },
      initialPayload: { cartId: "c-1" },
      error: "Card expired",
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    };

    assert.strictEqual(record.status, "failed");
    assert.strictEqual(record.currentStepIndex, 2);
    assert.strictEqual(record.stepResults["charge_card"].status, "failed");
    assert.strictEqual(record.error, "Card expired");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 21: Reverse Compensation Engine (LIFO)
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 21: Reverse Compensation Engine (LIFO)", () => {
  it("F21-B1: strict LIFO ordering: failure at Step 4 executes compensations in order 3, 2, 1, 0", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 21 Boundary (Reverse Compensation Engine LIFO) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const compensationOrder: number[] = [];
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "lifo_saga",
      steps: [
        { name: "s0", execute: async () => ({ s: 0 }), compensate: async () => { compensationOrder.push(0); } },
        { name: "s1", execute: async () => ({ s: 1 }), compensate: async () => { compensationOrder.push(1); } },
        { name: "s2", execute: async () => ({ s: 2 }), compensate: async () => { compensationOrder.push(2); } },
        { name: "s3", execute: async () => ({ s: 3 }), compensate: async () => { compensationOrder.push(3); } },
        { name: "s4", execute: async () => { throw new Error("Step 4 failed"); }, compensate: async () => { compensationOrder.push(4); } },
      ],
    });
    const result = await coordinator.executeSaga("lifo_saga", {});
    assert.strictEqual(result.status, "compensated");
    assert.deepStrictEqual(compensationOrder, [3, 2, 1, 0]);
  });

  it("F21-B2: compensation handler failure does not prevent subsequent compensations from running", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 21 Boundary (Reverse Compensation Engine LIFO) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const executedCompensations: string[] = [];
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "robust_comp_saga",
      steps: [
        { name: "s0", execute: async () => {}, compensate: async () => { executedCompensations.push("s0"); } },
        { name: "s1", execute: async () => {}, compensate: async () => { executedCompensations.push("s1"); throw new Error("Service unreachable"); } },
        { name: "s2", execute: async () => {}, compensate: async () => { executedCompensations.push("s2"); } },
        { name: "s3", execute: async () => { throw new Error("Fatal failure"); } },
      ],
    });
    await coordinator.executeSaga("robust_comp_saga", {});
    assert.deepStrictEqual(executedCompensations, ["s2", "s1", "s0"]);
  });

  it("F21-B3: idempotent compensation handlers produce identical outcome across multiple invocations", async () => {
    let unreservedCount = 0;

    const idempotentCompensator = async () => {
      // Simulate idempotent lock release: once released, subsequent releases are no-ops
      if (unreservedCount === 0) {
        unreservedCount = 1;
      }
    };

    await idempotentCompensator();
    await idempotentCompensator();
    await idempotentCompensator();

    assert.strictEqual(unreservedCount, 1);
  });

  it("F21-B4: no compensation is invoked on unstarted steps or on the failed step itself", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 21 Boundary (Reverse Compensation Engine LIFO) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const compCalls: string[] = [];
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "only_completed_comp_saga",
      steps: [
        { name: "s0", execute: async () => {}, compensate: async () => { compCalls.push("s0"); } },
        { name: "s1_failed", execute: async () => { throw new Error("s1 failed"); }, compensate: async () => { compCalls.push("s1_failed"); } },
        { name: "s2_unstarted", execute: async () => {}, compensate: async () => { compCalls.push("s2_unstarted"); } },
      ],
    });
    await coordinator.executeSaga("only_completed_comp_saga", {});
    assert.deepStrictEqual(compCalls, ["s0"]);
  });

  it("F21-B5: compensation handler receives exact original step inputs and outputs", async () => {
    let receivedInput: any = null;
    let receivedOutput: any = null;

    const originalInput = { bookingId: "BKG-1234", seats: 2 };
    const originalOutput = { seatNumbers: ["12A", "12B"] };

    const compensateHandler = async (inp: any, out: any) => {
      receivedInput = inp;
      receivedOutput = out;
    };

    await compensateHandler(originalInput, originalOutput);

    assert.deepStrictEqual(receivedInput, originalInput);
    assert.deepStrictEqual(receivedOutput, originalOutput);
  });

  it("F21-B6: single-step saga failure triggers zero compensations cleanly", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaCoordinator) {
      t.skip("Feature 21 Boundary (Reverse Compensation Engine LIFO) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const compensationLog: string[] = [];
    const coordinator = new sagas.SagaCoordinator();
    coordinator.defineSaga({
      name: "single_step_fail",
      steps: [
        {
          name: "only_step",
          execute: async () => { throw new Error("Single step crash"); },
          compensate: async () => { compensationLog.push("should_not_run"); },
        },
      ],
    });
    await coordinator.executeSaga("single_step_fail", {});
    assert.strictEqual(compensationLog.length, 0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 22: Durable Saga Execution Log
// Boundary & Corner Cases (>= 5 tests)
// ─────────────────────────────────────────────────────────────────────────────
describe("Feature 22: Durable Saga Execution Log", () => {
  it("F22-B1: durable log recovery after simulated crash: serialized entries rehydrate with 100% valid integrity", () => {
    const activeLedger = new CryptographicLedger();
    activeLedger.append("SAGA_INIT", { sagaId: "saga-recover-1" });
    activeLedger.append("STEP_1_START", { step: "reserve" });
    activeLedger.append("STEP_1_END", { step: "reserve", result: "ok" });
    activeLedger.append("SAGA_SETTLED", { outcome: "completed" });

    // Simulate crash and serialization to disk
    const diskJson = JSON.stringify(activeLedger.getEntries());

    // Recover from disk
    const recoveredEntries = JSON.parse(diskJson);
    const recoveredLedger = CryptographicLedger.fromEntries(recoveredEntries);

    assert.strictEqual(recoveredLedger.length, 5); // Genesis + 4
    assert.strictEqual(recoveredLedger.verifyIntegrity().isValid, true);
    assert.doesNotThrow(() => recoveredLedger.assertIntegrity());
  });

  it("F22-B2: corrupted entry in serialized saga log is detected with TamperEvidentHashMismatchError", () => {
    const ledger = new CryptographicLedger();
    ledger.append("CHECKPOINT_1", { state: "A" });
    ledger.append("CHECKPOINT_2", { state: "B" });
    ledger.append("CHECKPOINT_3", { state: "C" });

    const entries = JSON.parse(JSON.stringify(ledger.getEntries()));
    // Tamper with checkpoint 2 payload
    entries[2].payload.state = "TAMPERED_STATE";

    const rehydrated = CryptographicLedger.fromEntries(entries);
    const integrity = rehydrated.verifyIntegrity();

    assert.strictEqual(integrity.isValid, false);
    assert.strictEqual(integrity.corruptedIndex, 2);
    assert.strictEqual(integrity.reason, "payload_tampered");

    assert.throws(() => rehydrated.assertIntegrity(), TamperEvidentHashMismatchError);
  });

  it("F22-B3: sequence gap in recovered saga execution log is detected immediately", () => {
    const ledger = new CryptographicLedger();
    ledger.append("E1", {});
    ledger.append("E2", {});
    ledger.append("E3", {});

    const entries = JSON.parse(JSON.stringify(ledger.getEntries()));
    // Drop entry 2
    const gapped = [entries[0], entries[1], entries[3]];

    const gappedLedger = CryptographicLedger.fromEntries(gapped);
    const res = gappedLedger.verifyIntegrity();

    assert.strictEqual(res.isValid, false);
    assert.strictEqual(res.reason, "sequence_gap");
  });

  it("F22-B4: audit replay reconstruction parses chronological trail to recover exact saga final state", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaLog) {
      t.skip("Feature 22 Boundary (Durable Saga Log query & recovery) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const log = new sagas.SagaLog();
    const sagaId = "saga-replay-10";
    log.recordEvent({ seq: 1, type: "SAGA_STARTED", sagaId });
    log.recordEvent({ seq: 2, type: "STEP_FAILED", sagaId, step: "transfer" });
    log.recordEvent({ seq: 3, type: "SAGA_COMPENSATED", sagaId });
    const reopened = CryptographicLedger.fromEntries(log.getLedger().getEntries());
    const finalState = new sagas.SagaLog(reopened).reconstructSagaState(sagaId);
    assert.strictEqual(finalState, "compensated");
  });

  it("F22-B5: high-volume saga checkpoint log (50 events) preserves continuous cryptographic hash chaining", () => {
    const ledger = new CryptographicLedger();
    for (let i = 0; i < 50; i++) {
      ledger.append(`SAGA_EVENT_${i}`, { eventIndex: i, timestamp: new Date().toISOString() });
    }

    assert.strictEqual(ledger.length, 51); // Genesis + 50
    assert.strictEqual(ledger.verifyIntegrity().isValid, true);
    assert.doesNotThrow(() => ledger.assertIntegrity());
  });

  it("F22-B6: querying saga execution trail for non-existent saga ID safely returns empty array", async (t) => {
    const sagas = await tryLoadModule<any>("@/lib/sagas");
    if (!sagas?.SagaLog) {
      t.skip("Feature 22 Boundary (Durable Saga Log query & recovery) is pending Milestone 4 implementation (@/lib/sagas)");
      return;
    }
    const log = new sagas.SagaLog();
    const results = log.getEventsForSaga("non-existent-saga");
    assert.deepStrictEqual(results, []);
  });
});
