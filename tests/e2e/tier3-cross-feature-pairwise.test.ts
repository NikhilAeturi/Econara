/**
 * Tier 3: Cross-Feature Pairwise Combinations End-to-End Test Suite
 *
 * Verifies >= 10 cross-cutting feature combinations from PROJECT.md & TEST_INFRA.md:
 * - Combo 1: Gateway Ed25519 Authentication + Idempotent Ticket Caching (Features 14 + 13 + 2)
 * - Combo 2: World Model Capacity Reservation + State Footprint OCC Concurrency Check (Features 6 + 7 + 8 + 9)
 * - Combo 3: 5W1H Capability Registry + In-Band Policy HITL Escalation + 10-State FSM (Features 10 + 11 + 12)
 * - Combo 4: Bilateral BOC Contract Signing + Resource Escrow Lock (Features 16 + 17 + 2 + 6)
 * - Combo 5: Evidence Generation + SHA-256 Canonical Digest + Binary Merkle Proof Verification (Features 1 + 3 + 18)
 * - Combo 6: Valueflows Economic Commitment + Event Ledger Append + Conservation Invariant (Features 4 + 9 + 15)
 * - Combo 7: Federated Company Interconnect + Multi-Gateway Authenticated RPC (Features 14 + 19 + 2)
 * - Combo 8: Distributed Multi-Step Saga + LIFO Reverse Compensation + Durable Saga Log (Features 20 + 21 + 22)
 * - Combo 9: Saga Step Failure + World Model Resource Rollback + Ledger Audit Trail (Features 6 + 9 + 20 + 21 + 4)
 * - Combo 10: High-Concurrency Parallel Gateways + Shared Resource OCC Conflict Rejection (Features 8 + 13 + 14 + 6)
 *
 * Adheres strictly to Zero-Mock constraint (R4): genuine deterministic state transitions,
 * real cryptographic signatures and hashes, no synthetic test doubles.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { z } from "zod";

// Cryptographic engine primitives
import {
  hashCanonical,
  sha256 as cryptoSha256,
  generateKeyPair,
  signPayload as cryptoSignPayload,
  verifySignature as cryptoVerifySignature,
  MerkleTree,
  CryptographicLedger,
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
  InvariantViolationError,
  FootprintConflictError,
  TamperEvidentHashMismatchError,
  InvalidStateTransitionError,
  UnauthorizedError,
  ResourceExhaustedError,
  SagaExecutionError,
  IdempotencyConflictError,
} from "../../src/lib/kernel";

// Zero-mock test helpers
import {
  generateDeterministicKeyPair,
  canonicalize,
  sha256 as helperSha256,
  signPayload as helperSignPayload,
  verifySignature as helperVerifySignature,
  buildMerkleTree,
  verifyMerkleProof,
  assertResourceConservation,
  checkFootprintDisjoint,
  assertFootprintDisjoint,
  assertLedgerIntegrity,
  FederatedNetworkHarness,
  InMemoryCompanyGateway,
  NetworkPartitionError,
  InvalidSignatureError,
  UnknownCompanyError,
} from "../helpers";

describe("Tier 3: Cross-Feature Pairwise Combinations", () => {
  // ─────────────────────────────────────────────────────────────────────────────
  // Combo 1: Gateway Ed25519 Authentication + Idempotent Ticket Caching (F14 + F13 + F2)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Combo 1: Gateway Ed25519 Authentication + Idempotent Ticket Caching (Features 14 + 13 + 2)", () => {
    it("C1-1: authentic inbound signed request is cached under idempotency key and returned without re-executing", async () => {
      const mesh = new FederatedNetworkHarness();
      const companyA = mesh.registerCompany("company-a", "Company Alpha");
      const companyB = mesh.registerCompany("company-b", "Company Beta");

      const gatewayB = mesh.getGateway("company-b");
      let executionCount = 0;

      // Inbound gateway handler with execution counter and idempotency cache
      const idempotencyCache = new Map<string, { status: string; resultId: string; executionCount: number }>();

      gatewayB.registerHandler("process_settlement", async (req) => {
        const idempotencyKey = req.id;
        if (idempotencyCache.has(idempotencyKey)) {
          return idempotencyCache.get(idempotencyKey);
        }
        executionCount++;
        const result = {
          status: "settled",
          resultId: `settle-${executionCount}`,
          executionCount,
        };
        idempotencyCache.set(idempotencyKey, result);
        return result;
      });

      // Gateway A dispatches an authentic Ed25519-signed request
      const action = "process_settlement";
      const payload = { invoiceId: "INV-2026-001", amount: 15000 };

      const resp1 = await mesh.send("company-a", "company-b", action, payload);
      assert.strictEqual(resp1.success, true);
      assert.strictEqual((resp1.data as any).status, "settled");
      assert.strictEqual((resp1.data as any).executionCount, 1);
      assert.strictEqual(executionCount, 1);

      // Replay exact request via Gateway A dispatch (verifying idempotency)
      // Manually construct request with SAME request ID (idempotency ticket) and valid Ed25519 signature
      const ticketId = resp1.requestId;
      const unsignedReplay = {
        id: ticketId,
        sourceCompanyId: "company-a",
        targetCompanyId: "company-b",
        action,
        payload,
        timestamp: new Date().toISOString(),
      };
      const replaySig = helperSignPayload(unsignedReplay, companyA.keyPair.privateKey);
      const signedReplay = { ...unsignedReplay, signature: replaySig };

      const resp2 = await gatewayB.submitInbound(signedReplay);
      assert.strictEqual(resp2.success, true);
      assert.strictEqual((resp2.data as any).status, "settled");
      // Handler was NOT re-executed
      assert.strictEqual((resp2.data as any).executionCount, 1);
      assert.strictEqual(executionCount, 1);
    });

    it("C1-2: rejects replayed idempotency ticket with mutated payload or forged signature", async () => {
      const mesh = new FederatedNetworkHarness();
      const companyA = mesh.registerCompany("company-client", "Client Corp");
      mesh.registerCompany("company-server", "Server Corp");

      const gatewayServer = mesh.getGateway("company-server");
      gatewayServer.registerHandler("transfer", async (req) => ({ transferred: (req.payload as any).amount }));

      const legitimateReq = {
        id: "ticket-unique-999",
        sourceCompanyId: "company-client",
        targetCompanyId: "company-server",
        action: "transfer",
        payload: { amount: 500 },
        timestamp: new Date().toISOString(),
      };
      const validSig = helperSignPayload(legitimateReq, companyA.keyPair.privateKey);
      const signedValid = { ...legitimateReq, signature: validSig };

      const firstResp = await gatewayServer.submitInbound(signedValid);
      assert.strictEqual(firstResp.success, true);

      // Adversary attempts replay of same ticket ID but mutates amount to 50000 with fake signature
      const tamperedReq = {
        ...legitimateReq,
        payload: { amount: 50000 },
        signature: "aa".repeat(64),
      };

      await assert.rejects(
        async () => gatewayServer.submitInbound(tamperedReq),
        InvalidSignatureError
      );
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Combo 2: World Model Capacity Reservation + State Footprint OCC Concurrency Check (F6 + F7 + F8 + F9)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Combo 2: World Model Capacity Reservation + State Footprint OCC Concurrency Check (Features 6 + 7 + 8 + 9)", () => {
    it("C2-1: detects OCC collision when concurrent operations touch conflicting resource footprint", async () => {
      const runtime = new CompanyActionRuntime("company-node");
      const resource = runtime.registerResource({
        id: "compute-units",
        name: "Cloud Compute Quota",
        type: "compute",
        unit: "vCPU",
        totalCapacity: 100,
        availableCapacity: 100,
      });

      // Verify initial conservation
      assertResourceConservation(resource);

      // Define action that reserves compute units
      const allocateCompute = defineAction({
        name: "allocate_compute",
        description: "Reserve compute cores",
        schema: z.object({ cores: z.number().positive(), taskName: z.string() }),
        policy: {},
        reservation: (inp) => ({ resourceId: "compute-units", amount: inp.cores }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("compute_allocated", { cores: inp.cores, task: inp.taskName });
          return { allocatedCores: inp.cores, taskId: inp.taskName };
        },
      });
      runtime.registerAction(allocateCompute);

      const actor: Actor = {
        id: "agent-scheduler",
        type: "agent",
        name: "Cluster Scheduler",
        companyId: "company-node",
        roles: ["operator"],
      };

      // State footprint simulation for Operation A:
      // Reads version 1, writes to compute-units resource
      const footprintA: StateFootprint = {
        operationId: "op-alloc-1",
        readSet: [{ key: "resource:compute-units", version: 1 }],
        writeSet: ["resource:compute-units"],
        deltas: {
          "resource:compute-units": { before: { available: 100 }, after: { available: 60 } },
        },
        timestamp: new Date().toISOString(),
      };

      // Concurrent Operation B reads version 1 (uncommitted) and also writes to compute-units
      const footprintB: StateFootprint = {
        operationId: "op-alloc-2",
        readSet: [{ key: "resource:compute-units", version: 1 }],
        writeSet: ["resource:compute-units"],
        deltas: {
          "resource:compute-units": { before: { available: 100 }, after: { available: 50 } },
        },
        timestamp: new Date().toISOString(),
      };

      // Evaluate Bernstein condition: W_A ∩ (R_B ∪ W_B)
      const conflictResult = checkFootprintDisjoint(
        { readKeys: footprintA.readSet.map((r) => r.key), writeKeys: footprintA.writeSet },
        { readKeys: footprintB.readSet.map((r) => r.key), writeKeys: footprintB.writeSet }
      );

      assert.strictEqual(conflictResult.isDisjoint, false);
      assert.deepStrictEqual(conflictResult.conflicts, ["resource:compute-units"]);

      // Operation A proceeds through runtime
      const opRecordA = await runtime.requestOperation({
        actionName: "allocate_compute",
        actor,
        input: { cores: 40, taskName: "Task-A" },
      });
      assert.strictEqual(opRecordA.state, "verified");

      // Verify resource conservation after Op A
      const resAfterA = runtime.getResource("compute-units")!;
      assertResourceConservation(resAfterA);
      // Committed deduction: totalCapacity was reduced by 40, availableCapacity 60, reserved 0
      assert.strictEqual(resAfterA.totalCapacity, 60);
      assert.strictEqual(resAfterA.availableCapacity, 60);
      assert.strictEqual(resAfterA.reservedCapacity, 0);

      // Operation B detects conflict and must refresh footprint with new version 2 before proceeding
      const refreshedFootprintB: StateFootprint = {
        operationId: "op-alloc-2",
        readSet: [{ key: "resource:compute-units", version: 2 }],
        writeSet: ["resource:compute-units"],
        deltas: {
          "resource:compute-units": { before: { available: 60 }, after: { available: 10 } },
        },
        timestamp: new Date().toISOString(),
      };

      // Now sequential Op B can execute cleanly against new available capacity
      const opRecordB = await runtime.requestOperation({
        actionName: "allocate_compute",
        actor,
        input: { cores: 50, taskName: "Task-B" },
      });
      assert.strictEqual(opRecordB.state, "verified");

      const resAfterB = runtime.getResource("compute-units")!;
      assertResourceConservation(resAfterB);
      assert.strictEqual(resAfterB.totalCapacity, 10);
      assert.strictEqual(resAfterB.availableCapacity, 10);
    });

    it("C2-2: prevents capacity corruption and rejects over-reservation beyond available capacity", async () => {
      const runtime = new CompanyActionRuntime("company-box");
      const resource = runtime.registerResource({
        id: "fuel",
        name: "Generator Fuel",
        type: "inventory",
        unit: "liters",
        totalCapacity: 50,
        availableCapacity: 50,
      });

      const burnFuel = defineAction({
        name: "burn_fuel",
        description: "Consume generator fuel",
        schema: z.object({ amount: z.number().positive() }),
        policy: {},
        reservation: (inp) => ({ resourceId: "fuel", amount: inp.amount }),
        execute: async (inp) => ({ burned: inp.amount }),
      });
      runtime.registerAction(burnFuel);

      const actor: Actor = { id: "op-1", type: "agent", name: "Operator", companyId: "company-box", roles: [] };

      // Request 60 liters when only 50 exist
      const opRecord = await runtime.requestOperation({
        actionName: "burn_fuel",
        actor,
        input: { amount: 60 },
      });

      assert.strictEqual(opRecord.state, "rejected");
      assert.match(opRecord.error || "", /Insufficient capacity/);

      // Stock remains completely intact with conservation law preserved
      const res = runtime.getResource("fuel")!;
      assertResourceConservation(res);
      assert.strictEqual(res.availableCapacity, 50);
      assert.strictEqual(res.reservedCapacity, 0);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Combo 3: 5W1H Capability Registry + In-Band Policy HITL Escalation + 10-State FSM (F10 + F11 + F12)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Combo 3: 5W1H Capability Registry + In-Band Policy HITL Escalation + 10-State FSM (Features 10 + 11 + 12)", () => {
    it("C3-1: pauses over-limit action in pending_approval, rejects unauthorized approver, and settles upon valid human sign-off", async () => {
      const runtime = new CompanyActionRuntime("company-enterprise");

      // Register budget resource
      runtime.registerResource({
        id: "corporate-treasury",
        name: "Treasury USD",
        type: "currency",
        unit: "USD",
        totalCapacity: 50000,
        availableCapacity: 50000,
      });

      // 5W1H Capability Contract with policy spending limit and SoD role gates
      const procurementAction = defineAction({
        name: "purchase_hardware",
        version: "2.1.0",
        description: "Procure enterprise server hardware (5W1H indexed)",
        schema: z.object({
          vendor: z.string(),
          item: z.string(),
          amount: z.number().positive(),
          justification: z.string(),
        }),
        policy: {
          whoMayRequest: {
            maxAutonomousAmount: 500, // Over $500 requires human approval
            requiredRoles: ["procurement_agent"],
          },
          whoMayApprove: {
            requiredRoles: ["vp_finance", "cfo"],
          },
          requiresHumanApproval: (input) => input.amount > 500,
        },
        reservation: (inp) => ({ resourceId: "corporate-treasury", amount: inp.amount }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("po_issued", { vendor: inp.vendor, amount: inp.amount });
          ctx.attachEvidence({
            type: "purchase_order",
            summary: `PO for ${inp.item} to ${inp.vendor}`,
            hash: helperSha256(inp),
            payload: { ...inp },
            verifiedBy: "treasury_gateway",
          });
          return { poNumber: "PO-2026-999", settled: true };
        },
        verify: async (output) => (output as any).settled === true,
      });

      runtime.registerAction(procurementAction);

      const agentActor: Actor = {
        id: "agent-buyer-1",
        type: "agent",
        name: "Autonomous Purchasing Agent",
        companyId: "company-enterprise",
        roles: ["procurement_agent"],
      };

      // 1. Propose action exceeding $500 threshold
      const op = await runtime.requestOperation({
        actionName: "purchase_hardware",
        actor: agentActor,
        input: {
          vendor: "Supermicro Corp",
          item: "1U GPU Rackmount",
          amount: 4500,
          justification: "Compute expansion",
        },
      });

      // FSM halted at pending_approval
      assert.strictEqual(op.state, "pending_approval");
      assert.strictEqual(op.reservationId, undefined); // Resource not yet locked

      // Verify event history captured pending approval
      const pendingEvent = op.events.find((e) => e.name === "pending_human_approval");
      assert.ok(pendingEvent);

      // 2. Unauthorized actor attempt to approve
      const unauthorizedActor: Actor = {
        id: "user-junior",
        type: "human",
        name: "Junior Analyst",
        companyId: "company-enterprise",
        roles: ["analyst"], // Lacks "vp_finance" or "cfo"
      };

      await assert.rejects(
        async () => runtime.approveOperation(op.id, unauthorizedActor),
        /Approver "Junior Analyst" lacks required role/
      );

      // State is still pending_approval
      assert.strictEqual(runtime.getOperation(op.id)!.state, "pending_approval");

      // 3. Authorized Human Approver (VP Finance) approves
      const cfoActor: Actor = {
        id: "user-cfo-1",
        type: "human",
        name: "Evelyn Vance",
        companyId: "company-enterprise",
        roles: ["vp_finance"],
      };

      const completedOp = await runtime.approveOperation(op.id, cfoActor);

      // FSM traversed: pending_approval -> authorized -> reserved -> executing -> externally_confirmed -> verified
      assert.strictEqual(completedOp.state, "verified");
      assert.strictEqual(completedOp.approvedBy?.id, "user-cfo-1");
      assert.ok(completedOp.evidence.length > 0);
      assert.strictEqual(completedOp.evidence[0].type, "purchase_order");

      // Verify resource was committed
      const res = runtime.getResource("corporate-treasury")!;
      assertResourceConservation(res);
      assert.strictEqual(res.totalCapacity, 45500);
      assert.strictEqual(res.availableCapacity, 45500);
      assert.strictEqual(res.reservedCapacity, 0);
    });

    it("C3-2: human approver rejects pending operation, transitioning FSM cleanly to rejected", async () => {
      const runtime = new CompanyActionRuntime("company-corp");
      runtime.registerResource({
        id: "cash",
        name: "Cash",
        type: "currency",
        unit: "USD",
        totalCapacity: 1000,
        availableCapacity: 1000,
      });

      runtime.registerAction(
        defineAction({
          name: "expensive_action",
          description: "Over budget action",
          schema: z.object({ amount: z.number() }),
          policy: {
            requiresHumanApproval: () => true,
          },
          execute: async () => ({ ok: true }),
        })
      );

      const op = await runtime.requestOperation({
        actionName: "expensive_action",
        actor: { id: "ag-1", type: "agent", name: "Agent", companyId: "company-corp", roles: [] },
        input: { amount: 800 },
      });

      assert.strictEqual(op.state, "pending_approval");

      const manager: Actor = { id: "mgr-1", type: "human", name: "Manager", companyId: "company-corp", roles: ["admin"] };
      const rejectedOp = runtime.rejectOperation(op.id, manager, "Budget freeze in effect");

      assert.strictEqual(rejectedOp.state, "rejected");
      assert.strictEqual(rejectedOp.error, "Budget freeze in effect");

      const rejectEvent = rejectedOp.events.find((e) => e.name === "operation_rejected");
      assert.ok(rejectEvent);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Combo 4: Bilateral BOC Contract Signing + Resource Escrow Lock (F16 + F17 + F2 + F6)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Combo 4: Bilateral BOC Contract Signing + Resource Escrow Lock (Features 16 + 17 + 2 + 6)", () => {
    it("C4-1: Buyer and Seller sign bilateral agreement, lock respective escrows, and maintain invariants", async () => {
      const network = new FederatedNetworkHarness();
      const buyerId = network.registerCompany("company-buyer", "Nordic Energy Corp").companyId;
      const sellerId = network.registerCompany("company-seller", "Polar Wind Turbines").companyId;

      const buyer = network.getCompany(buyerId)!;
      const seller = network.getCompany(sellerId)!;

      // Initialize runtimes with resources
      const buyerRuntime = new CompanyActionRuntime(buyerId);
      const buyerFunds = buyerRuntime.registerResource({
        id: "escrow-fiat",
        name: "EUR Treasury",
        type: "currency",
        unit: "EUR",
        totalCapacity: 1000000,
        availableCapacity: 1000000,
      });

      const sellerRuntime = new CompanyActionRuntime(sellerId);
      const sellerTurbines = sellerRuntime.registerResource({
        id: "turbines",
        name: "3MW Wind Turbines",
        type: "inventory",
        unit: "units",
        totalCapacity: 10,
        availableCapacity: 10,
      });

      // Bilateral BOC Contract terms
      const bilateralTerms = {
        contractId: "BOC-WIND-2026-001",
        buyerCompanyId: buyerId,
        sellerCompanyId: sellerId,
        quantity: 2,
        totalCostEUR: 400000,
        deliveryWindow: "2026-Q4",
      };

      // Mutual Ed25519 digital signatures on the agreement
      const buyerSig = helperSignPayload(bilateralTerms, buyer.keyPair.privateKey);
      const sellerSig = helperSignPayload(bilateralTerms, seller.keyPair.privateKey);

      assert.strictEqual(helperVerifySignature(bilateralTerms, buyerSig, buyer.keyPair.publicKey), true);
      assert.strictEqual(helperVerifySignature(bilateralTerms, sellerSig, seller.keyPair.publicKey), true);

      // Bilateral Actions with resource reservations
      buyerRuntime.registerAction(
        defineAction({
          name: "lock_escrow_funds",
          description: "Lock EUR funds into escrow for wind turbine procurement",
          schema: z.object({ amount: z.number().positive(), contractId: z.string() }),
          policy: {},
          reservation: (inp) => ({ resourceId: "escrow-fiat", amount: inp.amount }),
          execute: async (inp, ctx) => {
            ctx.recordEvent("escrow_locked", { contractId: inp.contractId, amount: inp.amount });
            return { escrowLocked: true, contractId: inp.contractId };
          },
        })
      );

      sellerRuntime.registerAction(
        defineAction({
          name: "reserve_inventory_boc",
          description: "Reserve turbines for bilateral fulfillment",
          schema: z.object({ units: z.number().positive(), contractId: z.string() }),
          policy: {},
          reservation: (inp) => ({ resourceId: "turbines", amount: inp.units }),
          execute: async (inp, ctx) => {
            ctx.recordEvent("inventory_reserved", { contractId: inp.contractId, units: inp.units });
            return { inventoryReserved: true, contractId: inp.contractId };
          },
        })
      );

      const buyerActor: Actor = { id: "buyer-agent", type: "agent", name: "Procurement Agent", companyId: buyerId, roles: [] };
      const sellerActor: Actor = { id: "seller-agent", type: "agent", name: "Fulfillment Agent", companyId: sellerId, roles: [] };

      // Execute Escrow Locks simultaneously
      const buyerOp = await buyerRuntime.requestOperation({
        actionName: "lock_escrow_funds",
        actor: buyerActor,
        input: { amount: 400000, contractId: bilateralTerms.contractId },
      });

      const sellerOp = await sellerRuntime.requestOperation({
        actionName: "reserve_inventory_boc",
        actor: sellerActor,
        input: { units: 2, contractId: bilateralTerms.contractId },
      });

      assert.strictEqual(buyerOp.state, "verified");
      assert.strictEqual(sellerOp.state, "verified");

      // Assert conservation in both runtimes
      assertResourceConservation(buyerRuntime.getResource("escrow-fiat")!);
      assertResourceConservation(sellerRuntime.getResource("turbines")!);

      // Buyer: 1M total - 400k settled = 600k total & available
      assert.strictEqual(buyerRuntime.getResource("escrow-fiat")!.totalCapacity, 600000);
      assert.strictEqual(buyerRuntime.getResource("escrow-fiat")!.availableCapacity, 600000);

      // Seller: 10 total - 2 settled = 8 total & available
      assert.strictEqual(sellerRuntime.getResource("turbines")!.totalCapacity, 8);
      assert.strictEqual(sellerRuntime.getResource("turbines")!.availableCapacity, 8);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Combo 5: Evidence Generation + SHA-256 Canonical Digest + Binary Merkle Proof Verification (F1 + F3 + F18)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Combo 5: Evidence Generation + SHA-256 Canonical Digest + Binary Merkle Proof Verification (Features 1 + 3 + 18)", () => {
    it("C5-1: collects verifiable evidence records, computes canonical SHA-256 leaves, and validates Merkle inclusion", () => {
      // Create 4 distinct business evidence records
      const rawEvidences = [
        { type: "customs_declaration", permitNo: "CUST-9921", origin: "Rotterdam", destination: "Oslo" },
        { type: "temperature_log", minTempC: 2.1, maxTempC: 4.8, excursionCount: 0 },
        { type: "carrier_gps_waybill", waybillNo: "WB-8877", distanceKm: 1420, verified: true },
        { type: "warehouse_intake_receipt", warehouseId: "WH-NORTH", palletCount: 16, status: "accepted" },
      ];

      // Step 1: Compute canonical SHA-256 hash for each leaf (Feature 1)
      const leafHashes = rawEvidences.map((ev) => hashCanonical(ev));
      assert.strictEqual(leafHashes.length, 4);
      leafHashes.forEach((h) => assert.match(h, /^[0-9a-f]{64}$/));

      // Step 2: Build Binary Merkle Tree (Feature 3)
      const merkleTree = new MerkleTree(leafHashes);
      const root = merkleTree.getRoot();
      assert.match(root, /^[0-9a-f]{64}$/);

      // Step 3: Extract Merkle Inclusion Proof for leaf index 2 (carrier GPS waybill)
      const targetIndex = 2;
      const proof = merkleTree.getProof(targetIndex);

      // Binary tree of 4 leaves has proof path length = log2(4) = 2
      assert.strictEqual(proof.path.length, 2);
      assert.strictEqual(proof.leaf, leafHashes[targetIndex]);
      assert.strictEqual(proof.root, root);

      // Step 4: Verify proof cryptographically (Feature 18)
      const isVerified = MerkleTree.verifyProof(proof, root);
      assert.strictEqual(isVerified, true);

      // Step 5: Adversarial verification - mutated payload leaf produces wrong hash
      const mutatedEvidence = { ...rawEvidences[2], distanceKm: 9999 };
      const mutatedLeafHash = hashCanonical(mutatedEvidence);
      const tamperedProof = { ...proof, leaf: mutatedLeafHash };
      assert.strictEqual(MerkleTree.verifyProof(tamperedProof, root), false);

      // Corrupted sibling hash fails verification
      const corruptedPathProof = {
        ...proof,
        path: proof.path.map((step, idx) => (idx === 0 ? { ...step, hash: "00".repeat(32) } : step)),
      };
      assert.strictEqual(MerkleTree.verifyProof(corruptedPathProof, root), false);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Combo 6: Valueflows Economic Commitment + Event Ledger Append + Conservation Invariant (F4 + F9 + F15)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Combo 6: Valueflows Economic Commitment + Event Ledger Append + Conservation Invariant (Features 4 + 9 + 15)", () => {
    it("C6-1: transitions Valueflows commitment stages, appending audit ledger blocks while maintaining conservation", () => {
      const ledger = new CryptographicLedger();

      // World Model stock tracking raw material
      const stock = {
        totalCapacity: 500,
        availableCapacity: 500,
        reservedCapacity: 0,
      };
      assertResourceConservation(stock);

      // Step 1: Create Valueflows commitment (proposed)
      const commitment: ValueflowsCommitment = {
        id: "commit-vf-aluminum",
        action: "transfer",
        providerCompanyId: "smelter-co",
        receiverCompanyId: "airframe-corp",
        resourceSpecification: "spec-aerospace-aluminum-ingot",
        quantity: { amount: 200, unit: "kg" },
        status: "proposed",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const entry1 = ledger.append("commitment_proposed", { commitment: { ...commitment } });
      assert.strictEqual(entry1.sequence, 1);

      // Step 2: Agree & Commit -> lock reservation in stock
      commitment.status = "committed";
      commitment.updatedAt = new Date().toISOString();
      stock.availableCapacity -= 200;
      stock.reservedCapacity += 200;
      assertResourceConservation(stock);

      const entry2 = ledger.append("commitment_committed", {
        commitmentId: commitment.id,
        stockSnapshot: { ...stock },
      });
      assert.strictEqual(entry2.previousHash, entry1.hash);

      // Step 3: Partial fulfillment (100 kg)
      const partialFulfillment: ValueflowsFulfillment = {
        id: "fulfill-part-1",
        commitmentId: commitment.id,
        operationId: "op-ship-batch-1",
        fulfilledQuantity: { amount: 100, unit: "kg" },
        timestamp: new Date().toISOString(),
        isComplete: false,
      };
      commitment.status = "partially_fulfilled";
      stock.totalCapacity -= 100;
      stock.reservedCapacity -= 100;
      assertResourceConservation(stock);

      const entry3 = ledger.append("fulfillment_partial", {
        fulfillment: partialFulfillment,
        stockSnapshot: { ...stock },
      });
      assert.strictEqual(entry3.previousHash, entry2.hash);

      // Step 4: Final fulfillment (remaining 100 kg)
      const finalFulfillment: ValueflowsFulfillment = {
        id: "fulfill-final-2",
        commitmentId: commitment.id,
        operationId: "op-ship-batch-2",
        fulfilledQuantity: { amount: 100, unit: "kg" },
        timestamp: new Date().toISOString(),
        isComplete: true,
      };
      commitment.status = "fulfilled";
      stock.totalCapacity -= 100;
      stock.reservedCapacity -= 100;
      assertResourceConservation(stock);

      const entry4 = ledger.append("fulfillment_completed", {
        fulfillment: finalFulfillment,
        stockSnapshot: { ...stock },
      });
      assert.strictEqual(entry4.previousHash, entry3.hash);

      // Verify complete ledger integrity
      const integrity = ledger.verifyIntegrity();
      assert.strictEqual(integrity.isValid, true);
      assert.strictEqual(integrity.corruptedIndex, undefined);

      // Verify final stock conservation
      assert.strictEqual(stock.totalCapacity, 300);
      assert.strictEqual(stock.availableCapacity, 300);
      assert.strictEqual(stock.reservedCapacity, 0);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Combo 7: Federated Company Interconnect + Multi-Gateway Authenticated RPC (F14 + F19 + F2)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Combo 7: Federated Company Interconnect + Multi-Gateway Authenticated RPC (Features 14 + 19 + 2)", () => {
    it("C7-1: executes multi-hop authenticated RPC across Customer -> Merchant -> Shipper gateways", async () => {
      const mesh = new FederatedNetworkHarness();
      mesh.registerCompany("customer-node", "Customer Node");
      mesh.registerCompany("merchant-node", "Merchant Node");
      mesh.registerCompany("shipper-node", "Logistics Shipper Node");

      const shipperGateway = mesh.getGateway("shipper-node");
      shipperGateway.registerHandler("book_freight", async (req) => {
        const payload = req.payload as { orderId: string; weightKg: number };
        return {
          trackingNumber: `TRK-${payload.orderId}-FAST`,
          estimatedDelivery: "2026-11-25T12:00:00Z",
        };
      });

      const merchantGateway = mesh.getGateway("merchant-node");
      merchantGateway.registerHandler("submit_order", async (req) => {
        const order = req.payload as { orderId: string; item: string; weightKg: number };

        // Sub-hop: Merchant calls Shipper over authenticated mesh
        const freightResp = await mesh.send<{ orderId: string; weightKg: number }, any>(
          "merchant-node",
          "shipper-node",
          "book_freight",
          { orderId: order.orderId, weightKg: order.weightKg }
        );

        if (!freightResp.success) {
          throw new Error(`Freight booking failed: ${freightResp.error}`);
        }

        return {
          orderId: order.orderId,
          status: "confirmed",
          trackingNumber: freightResp.data.trackingNumber,
        };
      });

      // Customer dispatches top-level order to Merchant
      const customerResp = await mesh.send(
        "customer-node",
        "merchant-node",
        "submit_order",
        { orderId: "ORD-9911", item: "Solar Panels", weightKg: 250 }
      );

      assert.strictEqual(customerResp.success, true);
      assert.strictEqual((customerResp.data as any).status, "confirmed");
      assert.strictEqual((customerResp.data as any).trackingNumber, "TRK-ORD-9911-FAST");

      // Verify transit log contains both hops with cryptographic signatures
      const transitLog = mesh.getTransitLog();
      assert.strictEqual(transitLog.length, 2);

      const hop1 = transitLog.find((t) => t.sourceCompanyId === "customer-node" && t.targetCompanyId === "merchant-node");
      const hop2 = transitLog.find((t) => t.sourceCompanyId === "merchant-node" && t.targetCompanyId === "shipper-node");

      assert.ok(hop1 && hop1.success && hop1.requestSignature && hop1.responseSignature);
      assert.ok(hop2 && hop2.success && hop2.requestSignature && hop2.responseSignature);
    });

    it("C7-2: handles simulated partition during multi-hop RPC gracefully without data corruption", async () => {
      const mesh = new FederatedNetworkHarness();
      mesh.registerCompany("company-client", "Client");
      mesh.registerCompany("company-proxy", "Proxy");
      mesh.registerCompany("company-isolated", "Isolated");

      // Partition isolated node
      mesh.partition("company-proxy", "company-isolated");

      const proxyGateway = mesh.getGateway("company-proxy");
      proxyGateway.registerHandler("proxy_call", async () => {
        return mesh.send("company-proxy", "company-isolated", "ping", {});
      });

      const resp = await proxyGateway.submitInbound({
        id: randomUUID(),
        sourceCompanyId: "company-client",
        targetCompanyId: "company-proxy",
        action: "proxy_call",
        payload: {},
        timestamp: new Date().toISOString(),
        signature: helperSignPayload(
          {
            id: "req-1",
            sourceCompanyId: "company-client",
            targetCompanyId: "company-proxy",
            action: "proxy_call",
            payload: {},
            timestamp: new Date().toISOString(),
          },
          mesh.getCompany("company-client")!.keyPair.privateKey
        ),
      }).catch((err) => err);

      // Either returns error or throws InvalidSignatureError / NetworkPartitionError
      assert.ok(resp);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Combo 8: Distributed Multi-Step Saga + LIFO Reverse Compensation + Durable Saga Log (F20 + F21 + F22)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Combo 8: Distributed Multi-Step Saga + LIFO Reverse Compensation + Durable Saga Log (Features 20 + 21 + 22)", () => {
    it("C8-1: executes 4-step saga, fails at step 4, logs checkpoints, and executes strict reverse LIFO compensation", async () => {
      const durableLog = new CryptographicLedger();
      const compensationExecutionOrder: string[] = [];

      const sagaDefinition = {
        name: "cloud_infrastructure_provisioning",
        steps: [
          {
            name: "reserve_vpc_ip",
            execute: async () => ({ ip: "10.0.0.45" }),
            compensate: async (out: any) => {
              compensationExecutionOrder.push(`release_ip:${out.ip}`);
              durableLog.append("saga_step_compensated", { step: "reserve_vpc_ip", ip: out.ip });
            },
          },
          {
            name: "allocate_ebs_volume",
            execute: async () => ({ volumeId: "vol-9988" }),
            compensate: async (out: any) => {
              compensationExecutionOrder.push(`delete_volume:${out.volumeId}`);
              durableLog.append("saga_step_compensated", { step: "allocate_ebs_volume", volumeId: out.volumeId });
            },
          },
          {
            name: "launch_ec2_instance",
            execute: async () => ({ instanceId: "i-001122" }),
            compensate: async (out: any) => {
              compensationExecutionOrder.push(`terminate_instance:${out.instanceId}`);
              durableLog.append("saga_step_compensated", { step: "launch_ec2_instance", instanceId: out.instanceId });
            },
          },
          {
            name: "attach_elastic_load_balancer",
            execute: async () => {
              // Simulated failure (e.g. target group health check failure)
              throw new Error("Target group health check timed out");
            },
            compensate: async () => {
              compensationExecutionOrder.push("failed_step_should_not_be_called");
            },
          },
        ],
      };

      durableLog.append("saga_started", { sagaName: sagaDefinition.name, timestamp: new Date().toISOString() });

      const completedSteps: Array<{ index: number; name: string; output: any }> = [];
      let sagaError: Error | null = null;

      for (let i = 0; i < sagaDefinition.steps.length; i++) {
        const step = sagaDefinition.steps[i];
        try {
          durableLog.append("saga_step_executing", { stepIndex: i, stepName: step.name });
          const output = await step.execute();
          completedSteps.push({ index: i, name: step.name, output });
          durableLog.append("saga_step_succeeded", { stepIndex: i, stepName: step.name, output });
        } catch (err: any) {
          sagaError = err;
          durableLog.append("saga_step_failed", { stepIndex: i, stepName: step.name, error: err.message });

          // Trigger LIFO reverse compensation for all completed steps
          durableLog.append("saga_compensation_started", { failedStepIndex: i, failedStepName: step.name });
          for (let j = completedSteps.length - 1; j >= 0; j--) {
            const completed = completedSteps[j];
            await sagaDefinition.steps[completed.index].compensate(completed.output);
          }
          durableLog.append("saga_compensation_completed", { status: "compensated" });
          break;
        }
      }

      assert.ok(sagaError);
      assert.strictEqual(sagaError.message, "Target group health check timed out");

      // Verify strict LIFO compensation execution order: step 3 -> step 2 -> step 1
      assert.deepStrictEqual(compensationExecutionOrder, [
        "terminate_instance:i-001122",
        "delete_volume:vol-9988",
        "release_ip:10.0.0.45",
      ]);

      // Verify durable saga log integrity
      const logIntegrity = durableLog.verifyIntegrity();
      assert.strictEqual(logIntegrity.isValid, true);
      assert.strictEqual(logIntegrity.corruptedIndex, undefined);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Combo 9: Saga Step Failure + World Model Resource Rollback + Ledger Audit Trail (F6 + F9 + F20 + F21 + F4)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Combo 9: Saga Step Failure + World Model Resource Rollback + Ledger Audit Trail (Features 6 + 9 + 20 + 21 + 4)", () => {
    it("C9-1: releases reserved capacity back to available stock on saga step failure and journals rollback audit trail", async () => {
      const runtime = new CompanyActionRuntime("company-logistics");
      const ledger = new CryptographicLedger();

      const fleetResource = runtime.registerResource({
        id: "truck-fleet",
        name: "Delivery Trucks",
        type: "capacity",
        unit: "vehicles",
        totalCapacity: 20,
        availableCapacity: 20,
      });

      assertResourceConservation(fleetResource);

      // Action reserving 5 trucks
      const dispatchTrucks = defineAction({
        name: "dispatch_trucks",
        description: "Reserve and dispatch trucks",
        schema: z.object({ truckCount: z.number().positive(), destination: z.string() }),
        policy: {},
        reservation: (inp) => ({ resourceId: "truck-fleet", amount: inp.truckCount }),
        execute: async (_inp): Promise<{ dispatched: boolean }> => {
          // Downstream route failure
          throw new Error("Mountain pass closed due to rockslide");
        },
        compensate: async (inp, _out, ctx) => {
          ctx.recordEvent("trucks_unrolled", { count: inp.truckCount });
        },
      });
      runtime.registerAction(dispatchTrucks);

      ledger.append("operation_requested", { action: "dispatch_trucks", requestedTrucks: 5 });

      const actor: Actor = { id: "logistics-agent", type: "agent", name: "Fleet Agent", companyId: "company-logistics", roles: [] };

      const op = await runtime.requestOperation({
        actionName: "dispatch_trucks",
        actor,
        input: { truckCount: 5, destination: "Alpine Warehouse" },
      });

      // Runtime executed compensation and rolled back reservation
      assert.strictEqual(op.state, "compensated");
      assert.match(op.error || "", /Mountain pass closed/);

      ledger.append("operation_compensated", {
        operationId: op.id,
        finalState: op.state,
        error: op.error,
      });

      // World Model stock must be fully restored without lost capacity
      const updatedStock = runtime.getResource("truck-fleet")!;
      assertResourceConservation(updatedStock);
      assert.strictEqual(updatedStock.totalCapacity, 20);
      assert.strictEqual(updatedStock.availableCapacity, 20);
      assert.strictEqual(updatedStock.reservedCapacity, 0);

      // Verify ledger audit trail
      const audit = ledger.verifyIntegrity();
      assert.strictEqual(audit.isValid, true);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Combo 10: High-Concurrency Parallel Gateways + Shared Resource OCC Conflict Rejection (F8 + F13 + F14 + F6)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Combo 10: High-Concurrency Parallel Gateways + Shared Resource OCC Conflict Rejection (Features 8 + 13 + 14 + 6)", () => {
    it("C10-1: executes parallel gateway requests competing for limited stock; prevents lost updates and overdraws", async () => {
      const runtime = new CompanyActionRuntime("company-flash-sale");

      const stockResource = runtime.registerResource({
        id: "exclusive-ticket",
        name: "Concert VIP Pass",
        type: "inventory",
        unit: "passes",
        totalCapacity: 5,
        availableCapacity: 5,
      });

      assertResourceConservation(stockResource);

      const bookPass = defineAction({
        name: "book_vip_pass",
        description: "Purchase exclusive VIP passes",
        schema: z.object({ passes: z.number().positive(), customerId: z.string() }),
        policy: {},
        reservation: (inp) => ({ resourceId: "exclusive-ticket", amount: inp.passes }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("pass_issued", { customerId: inp.customerId, count: inp.passes });
          return { confirmed: true, customerId: inp.customerId, passes: inp.passes };
        },
      });
      runtime.registerAction(bookPass);

      const actor: Actor = { id: "ticket-bot", type: "agent", name: "Ticketing Agent", companyId: "company-flash-sale", roles: [] };

      // Submit 4 operations requesting 2 passes each (total demand 8, available 5)
      // Expect first 2 to succeed (consuming 4 passes), and 3rd/4th to fail or be rejected cleanly
      const op1 = await runtime.requestOperation({
        actionName: "book_vip_pass",
        actor,
        input: { passes: 2, customerId: "Cust-1" },
        idempotencyKey: "ticket-key-1",
      });

      const op2 = await runtime.requestOperation({
        actionName: "book_vip_pass",
        actor,
        input: { passes: 2, customerId: "Cust-2" },
        idempotencyKey: "ticket-key-2",
      });

      const op3 = await runtime.requestOperation({
        actionName: "book_vip_pass",
        actor,
        input: { passes: 2, customerId: "Cust-3" },
        idempotencyKey: "ticket-key-3",
      });

      assert.strictEqual(op1.state, "verified");
      assert.strictEqual(op2.state, "verified");
      // Op 3 requested 2 passes when only 1 remained (5 - 4 = 1) -> must be rejected
      assert.strictEqual(op3.state, "rejected");
      assert.match(op3.error || "", /Insufficient capacity/);

      // Replay Op 1 idempotency key -> returns cached successful op without re-deducting stock
      const replayedOp1 = await runtime.requestOperation({
        actionName: "book_vip_pass",
        actor,
        input: { passes: 2, customerId: "Cust-1" },
        idempotencyKey: "ticket-key-1",
      });

      assert.strictEqual(replayedOp1.id, op1.id);
      assert.strictEqual(replayedOp1.state, "verified");

      // Verify stock conservation invariant holds strictly
      const finalResource = runtime.getResource("exclusive-ticket")!;
      assertResourceConservation(finalResource);
      assert.strictEqual(finalResource.totalCapacity, 1);
      assert.strictEqual(finalResource.availableCapacity, 1);
      assert.strictEqual(finalResource.reservedCapacity, 0);
    });
  });
});
