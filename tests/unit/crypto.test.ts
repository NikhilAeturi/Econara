import { describe, it } from "node:test";
import * as assert from "node:assert";
import {
  canonicalJson,
  hashCanonical,
  sha256,
  generateKeyPair,
  signPayload,
  verifySignature,
  derivePublicKey,
  publicKeyToPem,
  privateKeyToPem,
  publicKeyToHex,
  privateKeyToHex,
  MerkleTree,
  CryptographicLedger,
  GENESIS_PREVIOUS_HASH,
} from "../../src/lib/crypto";
import { TamperEvidentHashMismatchError } from "../../src/lib/kernel/errors";

describe("Hasher & Canonical JSON", () => {
  it("deterministic key sorting: objects with different key insertion orders produce identical hash", () => {
    const objA = { z: 100, b: "hello", a: 42, m: { y: 2, x: 1 } };
    const objB = { m: { x: 1, y: 2 }, a: 42, b: "hello", z: 100 };
    assert.strictEqual(canonicalJson(objA), canonicalJson(objB));
    assert.strictEqual(hashCanonical(objA), hashCanonical(objB));
  });

  it("preserves array ordering", () => {
    const arrA = [1, 2, 3];
    const arrB = [3, 2, 1];
    assert.notStrictEqual(canonicalJson(arrA), canonicalJson(arrB));
    assert.notStrictEqual(hashCanonical(arrA), hashCanonical(arrB));
  });

  it("omits undefined, functions, and symbols from objects", () => {
    const obj = { a: 1, b: undefined, c: () => 42, d: Symbol("test") };
    assert.strictEqual(canonicalJson(obj), '{"a":1}');
  });

  it("converts undefined in arrays to null", () => {
    const arr = [1, undefined, 3];
    assert.strictEqual(canonicalJson(arr), "[1,null,3]");
  });

  it("serializes sparse arrays with holes into valid JSON matching JSON.stringify", () => {
    const sparse = new Array(3);
    sparse[1] = "present";
    const canonical = canonicalJson(sparse);
    assert.strictEqual(canonical, JSON.stringify(sparse));
    assert.strictEqual(canonical, '[null,"present",null]');
    assert.deepStrictEqual(JSON.parse(canonical), [null, "present", null]);
  });

  it("serializes dates deterministically via toJSON", () => {
    const d = new Date("2026-11-21T00:00:00.000Z");
    assert.strictEqual(canonicalJson({ timestamp: d }), '{"timestamp":"2026-11-21T00:00:00.000Z"}');
  });

  it("detects circular structures and throws TypeError", () => {
    const circ: Record<string, unknown> = { a: 1 };
    circ.self = circ;
    assert.throws(() => canonicalJson(circ), TypeError);
  });

  it("handles shared references in a DAG without throwing", () => {
    const shared = { id: "res_001" };
    const dag = { first: shared, second: shared };
    assert.strictEqual(canonicalJson(dag), '{"first":{"id":"res_001"},"second":{"id":"res_001"}}');
  });

  it("known SHA-256 test vectors", () => {
    assert.strictEqual(sha256(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    assert.strictEqual(sha256("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    assert.strictEqual(hashCanonical({}), "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a");
  });
});

describe("Ed25519 Keys & Signatures", () => {
  it("generates distinct 64-character raw hex key pairs", () => {
    const pair1 = generateKeyPair();
    const pair2 = generateKeyPair();
    assert.strictEqual(pair1.publicKey.length, 64);
    assert.strictEqual(pair1.privateKey.length, 64);
    assert.notStrictEqual(pair1.publicKey, pair2.publicKey);
  });

  it("generates valid PEM format key pairs when requested", () => {
    const pemPair = generateKeyPair({ format: "pem" });
    assert.match(pemPair.publicKey, /-----BEGIN PUBLIC KEY-----/);
    assert.match(pemPair.privateKey, /-----BEGIN PRIVATE KEY-----/);
  });

  it("conforms to RFC 8032 Test Vector 1", () => {
    const seed = "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60";
    const expectedPub = "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a";
    const expectedSig = "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b";

    const derivedPub = derivePublicKey(seed);
    assert.strictEqual(derivedPub, expectedPub);

    const sig = signPayload("", seed);
    assert.strictEqual(sig, expectedSig);
    assert.strictEqual(verifySignature("", sig, expectedPub), true);
  });

  it("conforms to RFC 8032 Test Vector 2", () => {
    const seed = "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb";
    const expectedPub = "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c";
    const expectedSig = "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00";

    const msg = Buffer.from("72", "hex").toString("latin1");
    const sig = signPayload(msg, seed);
    assert.strictEqual(sig, expectedSig);
    assert.strictEqual(verifySignature(msg, sig, expectedPub), true);
  });

  it("signs and verifies payload across key reordering", () => {
    const { publicKey, privateKey } = generateKeyPair();
    const payloadA = { amount: 500, recipient: "Acme Log", action: "dispatch" };
    const payloadB = { action: "dispatch", recipient: "Acme Log", amount: 500 };

    const sigA = signPayload(payloadA, privateKey);
    assert.strictEqual(verifySignature(payloadB, sigA, publicKey), true);
  });

  it("rejects tampered payloads and tampered signatures", () => {
    const { publicKey, privateKey } = generateKeyPair();
    const payload = { amount: 500 };
    const sig = signPayload(payload, privateKey);

    assert.strictEqual(verifySignature({ amount: 501 }, sig, publicKey), false);

    // Tampered signature
    const badSig = "00" + sig.slice(2);
    assert.strictEqual(verifySignature(payload, badSig, publicKey), false);

    // Malformed signatures and keys return false safely
    assert.strictEqual(verifySignature(payload, "invalid_sig", publicKey), false);
    assert.strictEqual(verifySignature(payload, sig, "invalid_key"), false);
  });

  it("strictly validates signature and public key formats (rejects odd lengths and trailing non-hex)", () => {
    const { publicKey, privateKey } = generateKeyPair();
    const payload = { test: "adversarial-signature-validation" };
    const sig = signPayload(payload, privateKey);

    // 129-character odd-length signature returns false
    const sig129 = sig + "0";
    assert.strictEqual(verifySignature(payload, sig129, publicKey), false);

    // 130-character signature with trailing non-hex "gg" returns false
    const sigNonHex = sig + "gg";
    assert.strictEqual(verifySignature(payload, sigNonHex, publicKey), false);

    // 127-character truncated signature returns false
    assert.strictEqual(verifySignature(payload, sig.slice(0, 127), publicKey), false);

    // Non-string signature returns false
    assert.strictEqual(verifySignature(payload, 12345 as any, publicKey), false);

    // 65-character odd-length public key causes verifySignature to return false gracefully
    const pubKey65 = publicKey + "0";
    assert.strictEqual(verifySignature(payload, sig, pubKey65), false);

    // 66-character public key with trailing non-hex "gg" returns false gracefully
    const pubKeyNonHex = publicKey + "gg";
    assert.strictEqual(verifySignature(payload, sig, pubKeyNonHex), false);

    // Non-string public key returns false gracefully
    assert.strictEqual(verifySignature(payload, sig, null as any), false);
  });

  it("roundtrips key conversions between hex and PEM", () => {
    const pair = generateKeyPair();
    const pubPem = publicKeyToPem(pair.publicKey);
    const privPem = privateKeyToPem(pair.privateKey);

    assert.strictEqual(publicKeyToHex(pubPem), pair.publicKey);
    assert.strictEqual(privateKeyToHex(privPem), pair.privateKey);
  });
});

describe("Binary Merkle Tree Unit Suite", () => {
  it("handles empty tree gracefully", () => {
    const tree = new MerkleTree([]);
    assert.strictEqual(tree.getRoot(), "");
    assert.strictEqual(tree.size, 0);
    assert.strictEqual(tree.isEmpty, true);
    assert.throws(() => tree.getProof(0), RangeError);
    assert.strictEqual(
      MerkleTree.verifyProof({ leaf: "abc", root: "", index: 0, path: [] }, ""),
      false
    );
  });

  it("handles single leaf tree", () => {
    const leafData = { action: "marketing.create_campaign", id: "cmp_1" };
    const tree = new MerkleTree([leafData]);
    const root = tree.getRoot();

    assert.strictEqual(tree.size, 1);
    assert.strictEqual(root, hashCanonical(leafData));

    const proof = tree.getProof(0);
    assert.strictEqual(proof.leaf, root);
    assert.strictEqual(proof.path.length, 0);
    assert.strictEqual(MerkleTree.verifyProof(proof, root), true);
  });

  it("builds and verifies even leaf trees (2, 4, 8 leaves)", () => {
    for (const count of [2, 4, 8]) {
      const items = Array.from({ length: count }, (_, i) => ({ opId: `op_${i}`, amount: i * 100 }));
      const tree = new MerkleTree(items);
      const root = tree.getRoot();
      assert.strictEqual(tree.size, count);
      assert.strictEqual(root.length, 64);

      for (let i = 0; i < count; i++) {
        const proof = tree.getProof(i);
        assert.strictEqual(proof.index, i);
        assert.strictEqual(MerkleTree.verifyProof(proof, root), true);
      }
    }
  });

  it("builds and verifies odd leaf trees with duplication (3, 5, 7 leaves)", () => {
    for (const count of [3, 5, 7]) {
      const items = Array.from({ length: count }, (_, i) => `evidence_item_${i}`);
      const tree = new MerkleTree(items);
      const root = tree.getRoot();
      assert.strictEqual(tree.size, count);

      for (let i = 0; i < count; i++) {
        const proof = tree.getProof(i);
        assert.strictEqual(MerkleTree.verifyProof(proof, root), true);
      }
    }
  });

  it("detects tamper in leaf, sibling, position, and root", () => {
    const tree = new MerkleTree(["leaf_0", "leaf_1", "leaf_2", "leaf_3", "leaf_4"]);
    const root = tree.getRoot();
    const proof = tree.getProof(2);

    // Baseline passes
    assert.strictEqual(MerkleTree.verifyProof(proof, root), true);

    // 1. Tampered leaf
    assert.strictEqual(
      MerkleTree.verifyProof({ ...proof, leaf: hashCanonical("tampered_leaf") }, root),
      false
    );

    // 2. Tampered root
    assert.strictEqual(
      MerkleTree.verifyProof(proof, hashCanonical("wrong_root")),
      false
    );

    // 3. Tampered sibling hash
    const badSiblingProof = JSON.parse(JSON.stringify(proof));
    badSiblingProof.path[0].hash = hashCanonical("fake_sibling");
    assert.strictEqual(MerkleTree.verifyProof(badSiblingProof, root), false);

    // 4. Tampered position
    const badPositionProof = JSON.parse(JSON.stringify(proof));
    badPositionProof.path[0].position = badPositionProof.path[0].position === "left" ? "right" : "left";
    assert.strictEqual(MerkleTree.verifyProof(badPositionProof, root), false);
  });

  it("accepts pre-hashed 64-char hex leaves without re-hashing", () => {
    const rawA = { id: "a" };
    const rawB = { id: "b" };
    const hashA = hashCanonical(rawA);
    const hashB = hashCanonical(rawB);

    const treeRaw = new MerkleTree([rawA, rawB]);
    const treeHashed = new MerkleTree([hashA, hashB]);

    assert.strictEqual(treeRaw.getRoot(), treeHashed.getRoot());
  });
});

describe("Cryptographic Ledger Unit Suite", () => {
  it("initializes Genesis block with sequence 0 and 64 zeros previousHash", () => {
    const ledger = new CryptographicLedger();
    assert.strictEqual(ledger.length, 1);

    const genesis = ledger.getLatestEntry();
    assert.strictEqual(genesis.sequence, 0);
    assert.strictEqual(genesis.type, "GENESIS");
    assert.strictEqual(genesis.previousHash, GENESIS_PREVIOUS_HASH);
    assert.strictEqual(genesis.payloadHash, hashCanonical(genesis.payload));
    assert.strictEqual(ledger.verifyIntegrity().isValid, true);
  });

  it("appends sequential entries and maintains hash chain", () => {
    const ledger = new CryptographicLedger();
    const e1 = ledger.append("order.created", { orderId: "ord_101", amount: 500 });
    const e2 = ledger.append("order.reserved", { orderId: "ord_101", reserved: true });
    const e3 = ledger.append("order.settled", { orderId: "ord_101", txId: "tx_999" });

    assert.strictEqual(ledger.length, 4);
    assert.strictEqual(e1.sequence, 1);
    assert.strictEqual(e2.sequence, 2);
    assert.strictEqual(e3.sequence, 3);

    assert.strictEqual(e1.previousHash, ledger.getEntry(0)!.hash);
    assert.strictEqual(e2.previousHash, e1.hash);
    assert.strictEqual(e3.previousHash, e2.hash);

    const integrity = ledger.verifyIntegrity();
    assert.strictEqual(integrity.isValid, true);
  });

  it("protects against external payload mutation", () => {
    const ledger = new CryptographicLedger();
    const payload = { amount: 100, recipient: "Acme" };
    ledger.append("payment.initiated", payload);

    // Mutate outside object
    payload.amount = 999999;

    const integrity = ledger.verifyIntegrity();
    assert.strictEqual(integrity.isValid, true);
    assert.strictEqual(ledger.getEntry(1)!.payload.amount, 100);
  });

  it("detects payload tampering with exact corruptedIndex", () => {
    const ledger = new CryptographicLedger();
    ledger.append("tx.1", { id: 1 });
    ledger.append("tx.2", { id: 2 });
    ledger.append("tx.3", { id: 3 });

    const rawEntries = JSON.parse(JSON.stringify(ledger.getEntries()));
    rawEntries[2].payload.id = 9999; // Tamper entry 2

    const tamperedLedger = CryptographicLedger.fromEntries(rawEntries);
    const result = tamperedLedger.verifyIntegrity();

    assert.strictEqual(result.isValid, false);
    assert.strictEqual(result.corruptedIndex, 2);
    assert.strictEqual(result.reason, "payload_tampered");
    assert.throws(() => tamperedLedger.assertIntegrity(), TamperEvidentHashMismatchError);
  });

  it("detects broken hash chain linkage with exact corruptedIndex", () => {
    const ledger = new CryptographicLedger();
    ledger.append("tx.1", { id: 1 });
    ledger.append("tx.2", { id: 2 });
    ledger.append("tx.3", { id: 3 });

    const rawEntries = JSON.parse(JSON.stringify(ledger.getEntries()));
    rawEntries[3].previousHash = hashCanonical("broken_link");

    const tamperedLedger = CryptographicLedger.fromEntries(rawEntries);
    const result = tamperedLedger.verifyIntegrity();

    assert.strictEqual(result.isValid, false);
    assert.strictEqual(result.corruptedIndex, 3);
    assert.strictEqual(result.reason, "broken_chain");
  });

  it("detects sequence gap from deleted block", () => {
    const ledger = new CryptographicLedger();
    ledger.append("tx.1", { id: 1 });
    ledger.append("tx.2", { id: 2 });
    ledger.append("tx.3", { id: 3 });

    const rawEntries = JSON.parse(JSON.stringify(ledger.getEntries()));
    rawEntries.splice(2, 1); // Delete entry 2, leaves [0, 1, 3]

    const tamperedLedger = CryptographicLedger.fromEntries(rawEntries);
    const result = tamperedLedger.verifyIntegrity();

    assert.strictEqual(result.isValid, false);
    assert.strictEqual(result.corruptedIndex, 2); // Now entry 3 is at index 2
    assert.strictEqual(result.reason, "sequence_gap");
  });

  it("detects genesis block tampering", () => {
    const ledger = new CryptographicLedger();
    ledger.append("tx.1", { id: 1 });

    const rawEntries = JSON.parse(JSON.stringify(ledger.getEntries()));
    rawEntries[0].previousHash = hashCanonical("fake_genesis_prev");

    const tamperedLedger = CryptographicLedger.fromEntries(rawEntries);
    const result = tamperedLedger.verifyIntegrity();

    assert.strictEqual(result.isValid, false);
    assert.strictEqual(result.corruptedIndex, 0);
  });

  it("creates Merkle tree from ledger entries and verifies inclusion proofs", () => {
    const ledger = new CryptographicLedger();
    ledger.append("order.created", { id: "ord_1" });
    ledger.append("order.shipped", { id: "ord_1" });

    const tree = ledger.createMerkleTree();
    assert.strictEqual(tree.size, 3); // genesis + 2 entries
    const root = tree.getRoot();
    assert.strictEqual(root.length, 64);

    for (let i = 0; i < tree.size; i++) {
      const proof = tree.getProof(i);
      assert.strictEqual(MerkleTree.verifyProof(proof, root), true);
    }
  });
});
