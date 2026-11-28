/**
 * Self-Verifying Test Suite for Zero-Mock Test Helpers
 * 
 * Verifies all helper subsystems using Node.js built-in test runner:
 * - Pure node:crypto Ed25519 signing, verifying, and determinism
 * - Canonical JSON formatting and SHA-256 hashing
 * - Binary Merkle tree generation, inclusion proofs, and tamper detection
 * - Resource conservation invariants (C_tot = C_avail + C_res)
 * - Bernstein state footprint disjointness ((W_A ∩ (R_B ∪ W_B)) = ∅)
 * - Ledger hash-chain continuity and tampering detection
 * - In-memory federated network gateway interconnect with mutual Ed25519 validation
 * - Dynamic subsystem module loader
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateDeterministicKeyPair,
  canonicalize,
  sha256,
  signPayload,
  verifySignature,
  buildMerkleTree,
  verifyMerkleProof,
  parsePrivateKey,
  parsePublicKey,
  assertResourceConservation,
  assertFootprintDisjoint,
  checkFootprintDisjoint,
  assertLedgerIntegrity,
  verifyLedgerIntegrity,
  FederatedNetworkHarness,
  InvalidSignatureError,
  UnknownCompanyError,
  NetworkPartitionError,
  loadKernel,
  tryLoadModule,
  isModuleAvailable,
  loadModule,
  ModuleNotImplementedError,
} from './index';

// ── 1. Cryptographic Helpers Test Suite ──
describe('Zero-Mock Crypto Helpers', () => {
  describe('generateDeterministicKeyPair', () => {
    it('produces identical keypairs given identical seeds', () => {
      const kp1 = generateDeterministicKeyPair('econara-company-alpha-seed');
      const kp2 = generateDeterministicKeyPair('econara-company-alpha-seed');

      assert.strictEqual(kp1.publicKey, kp2.publicKey);
      assert.strictEqual(kp1.privateKey, kp2.privateKey);
    });

    it('produces distinct keypairs given different seeds', () => {
      const kpAlpha = generateDeterministicKeyPair('seed-alpha');
      const kpBeta = generateDeterministicKeyPair('seed-beta');

      assert.notStrictEqual(kpAlpha.publicKey, kpBeta.publicKey);
      assert.notStrictEqual(kpAlpha.privateKey, kpBeta.privateKey);
    });

    it('generates a fresh unique keypair when no seed is provided', () => {
      const kp1 = generateDeterministicKeyPair();
      const kp2 = generateDeterministicKeyPair();

      assert.notStrictEqual(kp1.publicKey, kp2.publicKey);
      assert.notStrictEqual(kp1.privateKey, kp2.privateKey);
      assert.ok(kp1.publicKey.includes('BEGIN PUBLIC KEY'));
      assert.ok(kp1.privateKey.includes('BEGIN PRIVATE KEY'));
    });

    it('parses PEM and hex keys correctly', () => {
      const kp = generateDeterministicKeyPair('parse-test');
      const privObj = parsePrivateKey(kp.privateKey);
      const pubObj = parsePublicKey(kp.publicKey);

      assert.ok(privObj);
      assert.ok(pubObj);
    });
  });

  describe('canonicalize', () => {
    it('sorts keys alphabetically regardless of original insertion order', () => {
      const obj1 = { z: 1, a: 2, m: 3 };
      const obj2 = { a: 2, m: 3, z: 1 };
      const obj3 = { m: 3, z: 1, a: 2 };

      const canon1 = canonicalize(obj1);
      const canon2 = canonicalize(obj2);
      const canon3 = canonicalize(obj3);

      assert.strictEqual(canon1, '{"a":2,"m":3,"z":1}');
      assert.strictEqual(canon1, canon2);
      assert.strictEqual(canon2, canon3);
    });

    it('recursively sorts keys in nested objects and arrays of objects', () => {
      const nested = {
        meta: { version: '1.0', author: 'agent-1' },
        actions: [{ z: 9, a: 1 }, { y: 8, b: 2 }],
      };

      const result = canonicalize(nested);
      assert.strictEqual(
        result,
        '{"actions":[{"a":1,"z":9},{"b":2,"y":8}],"meta":{"author":"agent-1","version":"1.0"}}'
      );
    });

    it('omits undefined values and functions matching standard JSON specification', () => {
      const input = {
        valid: 'yes',
        ignoredUndefined: undefined,
        ignoredFunc: () => {},
      };

      const result = canonicalize(input);
      assert.strictEqual(result, '{"valid":"yes"}');
    });

    it('handles primitives, null, and empty inputs gracefully', () => {
      assert.strictEqual(canonicalize(null), 'null');
      assert.strictEqual(canonicalize(42), '42');
      assert.strictEqual(canonicalize('hello'), '"hello"');
      assert.strictEqual(canonicalize(true), 'true');
      assert.strictEqual(canonicalize(undefined), '');
    });
  });

  describe('sha256', () => {
    it('computes identical SHA-256 digests for equivalent objects in different key orders', () => {
      const payloadA = { amount: 500, currency: 'USD', sender: 'comp-1' };
      const payloadB = { currency: 'USD', sender: 'comp-1', amount: 500 };

      assert.strictEqual(sha256(payloadA), sha256(payloadB));
    });

    it('computes genuine SHA-256 digest of plain text', () => {
      // Known SHA-256 of empty string
      assert.strictEqual(
        sha256(''),
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      );
    });

    it('demonstrates avalanche effect on single character mutation', () => {
      const hash1 = sha256({ val: 'commitment-1001' });
      const hash2 = sha256({ val: 'commitment-1002' });

      assert.notStrictEqual(hash1, hash2);
      assert.strictEqual(hash1.length, 64);
      assert.strictEqual(hash2.length, 64);
    });
  });

  describe('signPayload and verifySignature', () => {
    it('generates authentic Ed25519 signature and successfully verifies it', () => {
      const keyPair = generateDeterministicKeyPair('signer-company');
      const payload = {
        operationId: 'op-4501',
        amount: 25000,
        currency: 'EUR',
        memo: 'Raw materials settlement',
      };

      const signature = signPayload(payload, keyPair.privateKey);
      assert.strictEqual(typeof signature, 'string');
      assert.strictEqual(signature.length, 128); // 64 bytes in hex

      const isValid = verifySignature(payload, signature, keyPair.publicKey);
      assert.strictEqual(isValid, true);
    });

    it('verifies signature across reordered object keys due to canonical serialization', () => {
      const keyPair = generateDeterministicKeyPair('key-order-test');
      const payloadOriginal = { zIndex: 100, alpha: 'A', beta: 'B' };
      const payloadReordered = { beta: 'B', alpha: 'A', zIndex: 100 };

      const signature = signPayload(payloadOriginal, keyPair.privateKey);
      const isValid = verifySignature(payloadReordered, signature, keyPair.publicKey);
      assert.strictEqual(isValid, true);
    });

    it('rejects tampered payload content', () => {
      const keyPair = generateDeterministicKeyPair('tamper-payload-test');
      const payload = { amount: 1000, recipient: 'vendor-a' };
      const signature = signPayload(payload, keyPair.privateKey);

      const tamperedPayload = { amount: 1001, recipient: 'vendor-a' };
      const isValid = verifySignature(tamperedPayload, signature, keyPair.publicKey);
      assert.strictEqual(isValid, false);
    });

    it('rejects tampered signature bytes', () => {
      const keyPair = generateDeterministicKeyPair('tamper-sig-test');
      const payload = { id: 'ticket-999' };
      const signature = signPayload(payload, keyPair.privateKey);

      // Flip first hex character of signature
      const tamperedChar = signature[0] === 'a' ? 'b' : 'a';
      const tamperedSig = tamperedChar + signature.slice(1);

      const isValid = verifySignature(payload, tamperedSig, keyPair.publicKey);
      assert.strictEqual(isValid, false);
    });

    it('rejects signature verified with the wrong company public key', () => {
      const aliceKeys = generateDeterministicKeyPair('alice-company');
      const bobKeys = generateDeterministicKeyPair('bob-company');

      const payload = { agreement: 'mutual-nda' };
      const aliceSignature = signPayload(payload, aliceKeys.privateKey);

      const isValid = verifySignature(payload, aliceSignature, bobKeys.publicKey);
      assert.strictEqual(isValid, false);
    });

    it('safely returns false for malformed signatures without throwing', () => {
      const keyPair = generateDeterministicKeyPair('malformed-test');
      assert.strictEqual(verifySignature('data', 'not-a-valid-hex-sig', keyPair.publicKey), false);
      assert.strictEqual(verifySignature('data', '', keyPair.publicKey), false);
    });
  });

  describe('buildMerkleTree and verifyMerkleProof', () => {
    it('handles empty items array', () => {
      const tree = buildMerkleTree([]);
      assert.strictEqual(tree.root, sha256(''));
      assert.deepStrictEqual(tree.getProof(0), []);
    });

    it('handles single item tree', () => {
      const item = { eventId: 'ev-001', action: 'CREATE' };
      const tree = buildMerkleTree([item]);

      assert.strictEqual(tree.root, sha256(canonicalize(item)));
      assert.strictEqual(tree.leaves.length, 1);
      assert.strictEqual(tree.getProof(0).length, 0);

      const verified = verifyMerkleProof(item, tree.getProof(0), tree.root);
      assert.strictEqual(verified, true);
    });

    it('constructs tree with even number of items and validates all proofs', () => {
      const items = [
        { id: 1, desc: 'Batch 1' },
        { id: 2, desc: 'Batch 2' },
        { id: 3, desc: 'Batch 3' },
        { id: 4, desc: 'Batch 4' },
      ];

      const tree = buildMerkleTree(items);
      assert.strictEqual(tree.leaves.length, 4);
      assert.strictEqual(tree.root.length, 64);

      for (let i = 0; i < items.length; i++) {
        const proof = tree.getProof(i);
        assert.strictEqual(proof.length, 2); // log2(4) = 2

        const verifiedItem = verifyMerkleProof(items[i], proof, tree.root);
        assert.strictEqual(verifiedItem, true, `Item ${i} proof must be valid`);

        const verifiedLeafHash = verifyMerkleProof(tree.leaves[i], proof, tree.root);
        assert.strictEqual(verifiedLeafHash, true, `Leaf hash ${i} proof must be valid`);
      }
    });

    it('constructs tree with odd number of items correctly duplicating odd nodes', () => {
      const items = ['invoice-101', 'invoice-102', 'invoice-103'];
      const tree = buildMerkleTree(items);

      assert.strictEqual(tree.leaves.length, 3);
      for (let i = 0; i < items.length; i++) {
        const proof = tree.getProof(i);
        const verified = verifyMerkleProof(items[i], proof, tree.root);
        assert.strictEqual(verified, true, `Odd-tree item ${i} must verify`);
      }
    });

    it('rejects inclusion proofs with altered leaf content', () => {
      const items = ['doc-A', 'doc-B', 'doc-C', 'doc-D'];
      const tree = buildMerkleTree(items);
      const proof0 = tree.getProof(0);

      const isValid = verifyMerkleProof('tampered-doc-A', proof0, tree.root);
      assert.strictEqual(isValid, false);
    });

    it('rejects inclusion proofs with corrupted sibling hashes', () => {
      const items = ['a', 'b', 'c', 'd'];
      const tree = buildMerkleTree(items);
      const proof = tree.getProof(1);

      // Corrupt sibling hash
      proof[0].hash = sha256('tampered-sibling');
      const isValid = verifyMerkleProof(items[1], proof, tree.root);
      assert.strictEqual(isValid, false);
    });

    it('throws RangeError when requesting proof for out-of-bounds index', () => {
      const tree = buildMerkleTree(['item-1', 'item-2']);
      assert.throws(() => tree.getProof(-1), RangeError);
      assert.throws(() => tree.getProof(2), RangeError);
    });
  });
});

// ── 2. State and Invariant Helpers Test Suite ──
describe('Zero-Mock State Helpers', () => {
  describe('assertResourceConservation', () => {
    it('passes when totalCapacity equals availableCapacity plus reservedCapacity', () => {
      assert.doesNotThrow(() => {
        assertResourceConservation({
          totalCapacity: 1000,
          availableCapacity: 750,
          reservedCapacity: 250,
        });
      });
    });

    it('passes for zero-capacity resources', () => {
      assert.doesNotThrow(() => {
        assertResourceConservation({
          totalCapacity: 0,
          availableCapacity: 0,
          reservedCapacity: 0,
        });
      });
    });

    it('throws AssertionError when sum of available and reserved does not equal total', () => {
      assert.throws(() => {
        assertResourceConservation({
          totalCapacity: 1000,
          availableCapacity: 700,
          reservedCapacity: 200, // 700 + 200 = 900 != 1000
        });
      }, /Resource conservation invariant violated/);
    });

    it('throws AssertionError when any capacity is negative', () => {
      assert.throws(() => {
        assertResourceConservation({
          totalCapacity: 100,
          availableCapacity: 150,
          reservedCapacity: -50, // negative capacity
        });
      }, /capacities must be non-negative/);
    });

    it('throws AssertionError when capacities are not finite numbers', () => {
      assert.throws(() => {
        assertResourceConservation({
          totalCapacity: NaN,
          availableCapacity: 10,
          reservedCapacity: 10,
        });
      }, /must be a finite number/);
    });
  });

  describe('assertFootprintDisjoint', () => {
    it('passes when write set of A has no overlap with read or write set of B', () => {
      const fpA = { readKeys: ['res:fuel', 'res:seats'], writeKeys: ['order:001'] };
      const fpB = { readKeys: ['order:002', 'res:fuel'], writeKeys: ['invoice:002'] };

      assert.doesNotThrow(() => {
        assertFootprintDisjoint(fpA, fpB);
      });
    });

    it('allows read-read overlaps between operations', () => {
      const fpA = { readKeys: ['shared:config', 'account:10'], writeKeys: ['metric:a'] };
      const fpB = { readKeys: ['shared:config', 'account:20'], writeKeys: ['metric:b'] };

      const check = checkFootprintDisjoint(fpA, fpB);
      assert.strictEqual(check.isDisjoint, true);
      assert.doesNotThrow(() => assertFootprintDisjoint(fpA, fpB));
    });

    it('detects and throws on write-read conflict (W_A ∩ R_B ≠ ∅)', () => {
      const fpA = { readKeys: [], writeKeys: ['stock:warehouse-1'] };
      const fpB = { readKeys: ['stock:warehouse-1'], writeKeys: ['order:99'] };

      assert.throws(() => {
        assertFootprintDisjoint(fpA, fpB);
      }, /State footprint conflict detected: W_A overlaps with \(R_B U W_B\) on keys: \[stock:warehouse-1\]/);
    });

    it('detects and throws on write-write conflict (W_A ∩ W_B ≠ ∅)', () => {
      const fpA = { readKeys: [], writeKeys: ['balance:company-1'] };
      const fpB = { readKeys: [], writeKeys: ['balance:company-1'] };

      assert.throws(() => {
        assertFootprintDisjoint(fpA, fpB);
      }, /State footprint conflict detected: W_A overlaps with \(R_B U W_B\) on keys: \[balance:company-1\]/);
    });
  });

  describe('assertLedgerIntegrity', () => {
    function createTestLedger(count: number) {
      const entries: Array<{ index: number; prevHash: string; hash: string; data: unknown }> = [];
      for (let i = 0; i < count; i++) {
        const prevHash = i === 0 ? '0'.repeat(64) : entries[i - 1].hash;
        const data = { action: `event-${i}`, value: 100 * (i + 1) };
        const hash = sha256({ index: i, prevHash, data });
        entries.push({ index: i, prevHash, hash, data });
      }
      return entries;
    }

    it('validates authentic append-only hash-chained ledger', () => {
      const ledger = createTestLedger(5);
      const result = verifyLedgerIntegrity(ledger);
      assert.strictEqual(result.isValid, true);
      assert.doesNotThrow(() => assertLedgerIntegrity(ledger));
    });

    it('handles empty ledger without error', () => {
      const result = verifyLedgerIntegrity([]);
      assert.strictEqual(result.isValid, true);
      assert.doesNotThrow(() => assertLedgerIntegrity([]));
    });

    it('detects broken prevHash linkage', () => {
      const ledger = createTestLedger(4);
      // Corrupt link at index 2
      ledger[2].prevHash = 'bad-link'.padEnd(64, '0');

      const result = verifyLedgerIntegrity(ledger);
      assert.strictEqual(result.isValid, false);
      assert.strictEqual(result.corruptedIndex, 2);
      assert.throws(() => assertLedgerIntegrity(ledger), /Broken hash chain at index 2/);
    });

    it('detects tampered payload data', () => {
      const ledger = createTestLedger(4);
      // Tamper with payload at index 1 without updating hash
      (ledger[1].data as any).value = 999999;

      const result = verifyLedgerIntegrity(ledger);
      assert.strictEqual(result.isValid, false);
      assert.strictEqual(result.corruptedIndex, 1);
      assert.throws(() => assertLedgerIntegrity(ledger), /Tampered hash detected at index 1/);
    });

    it('detects index jumps', () => {
      const ledger = createTestLedger(3);
      ledger[2].index = 5; // skipped index

      const result = verifyLedgerIntegrity(ledger);
      assert.strictEqual(result.isValid, false);
      assert.strictEqual(result.corruptedIndex, 2);
      assert.throws(() => assertLedgerIntegrity(ledger), /Index mismatch at position 2/);
    });
  });
});

// ── 3. Federated Network Harness Test Suite ──
describe('Zero-Mock Federated Network Harness', () => {
  it('registers multiple companies with authentic Ed25519 keypairs', () => {
    const network = new FederatedNetworkHarness();
    const alice = network.registerCompany('alice-corp', 'Alice Corporation', 'seed-alice');
    const bob = network.registerCompany('bob-inc', 'Bob Incorporated', 'seed-bob');

    assert.strictEqual(alice.companyId, 'alice-corp');
    assert.strictEqual(bob.companyId, 'bob-inc');
    assert.notStrictEqual(alice.keyPair.publicKey, bob.keyPair.publicKey);
    assert.ok(network.hasCompany('alice-corp'));
    assert.ok(network.hasCompany('bob-inc'));
    assert.strictEqual(network.getCompanies().length, 2);
  });

  it('performs mutual signature verification and routed request/response roundtrip', async () => {
    const network = new FederatedNetworkHarness();
    network.registerCompany('airline-co', 'Airline Logistics');
    network.registerCompany('hotel-co', 'Hotel Chain');

    const hotelGateway = network.getGateway('hotel-co');
    hotelGateway.registerHandler('book_room', async (req) => {
      const { nights, roomType } = req.payload as { nights: number; roomType: string };
      return {
        confirmationNumber: 'HTL-8832',
        totalCost: nights * 150,
        status: 'confirmed',
      };
    });

    const airlineGateway = network.getGateway('airline-co');
    interface HotelBookingResponse {
      confirmationNumber: string;
      totalCost: number;
      status: string;
    }
    const response = await airlineGateway.dispatchOutbound<
      { nights: number; roomType: string },
      HotelBookingResponse
    >('hotel-co', 'book_room', {
      nights: 3,
      roomType: 'deluxe',
    });

    assert.strictEqual(response.success, true);
    assert.strictEqual(response.data?.confirmationNumber, 'HTL-8832');
    assert.strictEqual(response.data?.totalCost, 450);
    assert.strictEqual(response.sourceCompanyId, 'hotel-co');
    assert.strictEqual(response.targetCompanyId, 'airline-co');
    assert.ok(response.signature.length === 128);

    // Verify transit log record
    const logs = network.getTransitLog();
    assert.strictEqual(logs.length, 1);
    assert.strictEqual(logs[0].sourceCompanyId, 'airline-co');
    assert.strictEqual(logs[0].targetCompanyId, 'hotel-co');
    assert.strictEqual(logs[0].action, 'book_room');
    assert.strictEqual(logs[0].success, true);
  });

  it('rejects inbound requests with forged/tampered signatures', async () => {
    const network = new FederatedNetworkHarness();
    const mallory = network.registerCompany('mallory-corp', 'Mallory Bad Actor');
    network.registerCompany('bank-co', 'Secure Bank');

    const bankGateway = network.getGateway('bank-co');
    bankGateway.registerHandler('transfer', async (req) => ({ status: 'transferred' }));

    // Prepare a forged request
    const forgedRequest = {
      id: 'forged-001',
      sourceCompanyId: 'mallory-corp',
      targetCompanyId: 'bank-co',
      action: 'transfer',
      payload: { amount: 1_000_000 },
      timestamp: new Date().toISOString(),
      signature: '00'.repeat(64), // Invalid signature
    };

    await assert.rejects(
      async () => {
        await bankGateway.submitInbound(forgedRequest);
      },
      (err: any) => err instanceof InvalidSignatureError
    );
  });

  it('rejects dispatch to unknown company', async () => {
    const network = new FederatedNetworkHarness();
    network.registerCompany('origin-co');

    const gateway = network.getGateway('origin-co');
    await assert.rejects(
      async () => {
        await gateway.dispatchOutbound('ghost-company', 'test', {});
      },
      (err: any) => err instanceof UnknownCompanyError
    );
  });

  it('handles unregistered action gracefully with error response', async () => {
    const network = new FederatedNetworkHarness();
    network.registerCompany('comp-a');
    network.registerCompany('comp-b');

    const gatewayA = network.getGateway('comp-a');
    const res = await gatewayA.dispatchOutbound('comp-b', 'unsupported_action', {});

    assert.strictEqual(res.success, false);
    assert.ok(res.error?.includes('No handler registered'));
  });

  it('simulates network partition and recovery', async () => {
    const network = new FederatedNetworkHarness();
    network.registerCompany('node-1');
    network.registerCompany('node-2');

    const gateway2 = network.getGateway('node-2');
    gateway2.registerHandler('ping', () => ({ pong: true }));

    // Simulate network partition
    network.partition('node-1', 'node-2');

    const gateway1 = network.getGateway('node-1');
    await assert.rejects(
      async () => {
        await gateway1.dispatchOutbound('node-2', 'ping', {});
      },
      (err: any) => err instanceof NetworkPartitionError
    );

    // Heal partition
    network.heal('node-1', 'node-2');
    const recovered = await gateway1.dispatchOutbound('node-2', 'ping', {});
    assert.strictEqual(recovered.success, true);
    assert.deepStrictEqual(recovered.data, { pong: true });
  });

  it('supports broadcasting to all registered peers', async () => {
    const network = new FederatedNetworkHarness();
    network.registerCompany('hub');
    network.registerCompany('spoke-1');
    network.registerCompany('spoke-2');

    network.getGateway('spoke-1').registerHandler('announcement', (req) => ({ receivedBy: 'spoke-1' }));
    network.getGateway('spoke-2').registerHandler('announcement', (req) => ({ receivedBy: 'spoke-2' }));

    const responses = await network.broadcast('hub', 'announcement', { alert: 'update' });
    assert.strictEqual(responses.length, 2);
    assert.ok(responses.every((r) => r.success === true));
  });
});

// ── 4. Module Loader Test Suite ──
describe('Zero-Mock Module Loader', () => {
  it('successfully loads existing `@/lib/kernel` module', async () => {
    const isAvailable = await isModuleAvailable('@/lib/kernel');
    assert.strictEqual(isAvailable, true);

    const kernel = await loadKernel();
    assert.ok(kernel, 'Kernel module must be loaded');
    assert.ok(
      kernel.defineAction !== undefined ||
      kernel.CompanyActionRuntime !== undefined ||
      kernel.EconaraDomainError !== undefined,
      'Kernel module must export core runtime and builder functions'
    );
  });

  it('safely handles non-existent or pending modules via tryLoadModule', async () => {
    const nonExistent = await tryLoadModule('@/lib/non_existent_subsystem_xyz');
    assert.strictEqual(nonExistent, null);
  });

  it('throws ModuleNotImplementedError when explicitly loading unavailable module', async () => {
    await assert.rejects(
      async () => {
        await loadModule('@/lib/non_existent_subsystem_xyz');
      },
      (err: any) => err instanceof ModuleNotImplementedError && err.moduleSpecifier === '@/lib/non_existent_subsystem_xyz'
    );
  });
});
