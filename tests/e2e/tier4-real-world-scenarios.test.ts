/**
 * Tier 4: Real-World Multi-Company Application Scenarios End-to-End Test Suite
 *
 * Verifies >= 5 complex, autonomous multi-company operational workflows from PROJECT.md & TEST_INFRA.md:
 * - Scenario 1: Multi-Tier Supply Chain Fulfillment (OEM -> Tier 1 Supplier -> Logistics Partner)
 * - Scenario 2: Failed Marketing Campaign Saga with Strict LIFO Compensation Rollback
 * - Scenario 3: High-Concurrency Flash Allocation & OCC Contention (10 concurrent agents)
 * - Scenario 4: Zero-Knowledge Regulatory & Tamper-Evident Merkle Proof Audit
 * - Scenario 5: Cross-Border Bilateral Currency & Asset Escrow Exchange (Atomic DvP Swap)
 *
 * Strictly adheres to Zero-Mock constraint (R4): genuine deterministic state transitions,
 * real cryptographic signatures and Merkle proofs, no synthetic test doubles.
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

describe("Tier 4: Real-World Multi-Company Application Scenarios", () => {
  // ─────────────────────────────────────────────────────────────────────────────
  // Scenario 1: Multi-Tier Supply Chain Fulfillment (OEM -> Tier 1 -> Logistics)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Scenario 1: Multi-Tier Supply Chain Fulfillment", () => {
    it("S1: executes multi-tier supply chain with bilateral BOCs, escrow locks, Merkle waybill proofs, and atomic settlement", async () => {
      const network = new FederatedNetworkHarness();

      // 1. Register 3 Sovereign Enterprises in the Mesh
      const oemId = network.registerCompany("company-oem", "Atlas Automotive OEM").companyId;
      const supplierId = network.registerCompany("company-supplier", "VoltMax Battery Systems").companyId;
      const logisticsId = network.registerCompany("company-logistics", "Apex Freight Logistics").companyId;

      const oem = network.getCompany(oemId)!;
      const supplier = network.getCompany(supplierId)!;
      const logistics = network.getCompany(logisticsId)!;

      // 2. Initialize World Models and Cryptographic Ledgers
      const oemRuntime = new CompanyActionRuntime(oemId);
      const supplierRuntime = new CompanyActionRuntime(supplierId);
      const logisticsRuntime = new CompanyActionRuntime(logisticsId);

      const oemLedger = new CryptographicLedger();
      const supplierLedger = new CryptographicLedger();
      const logisticsLedger = new CryptographicLedger();

      // Resources
      const oemTreasury = oemRuntime.registerResource({
        id: "oem-usd-treasury",
        name: "OEM Operating Funds",
        type: "currency",
        unit: "USD",
        totalCapacity: 1500000,
        availableCapacity: 1500000,
      });

      const supplierBatteryStock = supplierRuntime.registerResource({
        id: "battery-packs-ev",
        name: "80kWh EV Battery Packs",
        type: "inventory",
        unit: "packs",
        totalCapacity: 50,
        availableCapacity: 50,
      });

      const logisticsFleet = logisticsRuntime.registerResource({
        id: "refrigerated-transports",
        name: "Climate-Controlled Transport Slots",
        type: "capacity",
        unit: "trucks",
        totalCapacity: 10,
        availableCapacity: 10,
      });

      assertResourceConservation(oemTreasury);
      assertResourceConservation(supplierBatteryStock);
      assertResourceConservation(logisticsFleet);

      // 3. Bilateral BOC 1: OEM <-> Tier 1 Supplier (20 Battery Packs @ $12,000 = $240,000)
      const supplyBOC = {
        contractId: "BOC-OEM-BATTERY-2026-001",
        buyerCompanyId: oemId,
        sellerCompanyId: supplierId,
        item: "80kWh EV Battery Packs",
        quantity: 20,
        unitPriceUSD: 12000,
        totalUSD: 240000,
        requiredDeliveryDate: "2026-12-01",
      };

      const supplyBOCSigOEM = helperSignPayload(supplyBOC, oem.keyPair.privateKey);
      const supplyBOCSigSupplier = helperSignPayload(supplyBOC, supplier.keyPair.privateKey);

      assert.strictEqual(helperVerifySignature(supplyBOC, supplyBOCSigOEM, oem.keyPair.publicKey), true);
      assert.strictEqual(helperVerifySignature(supplyBOC, supplyBOCSigSupplier, supplier.keyPair.publicKey), true);

      oemLedger.append("boc_signed", { boc: supplyBOC, signature: supplyBOCSigOEM });
      supplierLedger.append("boc_signed", { boc: supplyBOC, signature: supplyBOCSigSupplier });

      // 4. Bilateral BOC 2: Tier 1 Supplier <-> Logistics Partner ($8,000 freight)
      const freightBOC = {
        contractId: "BOC-SUPPLIER-FREIGHT-2026-002",
        shipperCompanyId: supplierId,
        carrierCompanyId: logisticsId,
        cargoDescription: "20x 80kWh Battery Packs HazMat Class 9",
        freightChargeUSD: 8000,
        origin: "VoltMax Gigafactory Nevada",
        destination: "Atlas Auto Assembly Plant Michigan",
      };

      const freightBOCSigSupplier = helperSignPayload(freightBOC, supplier.keyPair.privateKey);
      const freightBOCSigLogistics = helperSignPayload(freightBOC, logistics.keyPair.privateKey);

      assert.strictEqual(helperVerifySignature(freightBOC, freightBOCSigSupplier, supplier.keyPair.publicKey), true);
      assert.strictEqual(helperVerifySignature(freightBOC, freightBOCSigLogistics, logistics.keyPair.publicKey), true);

      logisticsLedger.append("freight_boc_signed", { boc: freightBOC, signature: freightBOCSigLogistics });

      // 5. Reserve Escrow & Stock in World Models
      oemRuntime.registerAction(
        defineAction({
          name: "lock_procurement_escrow",
          description: "Lock $240k in escrow for battery procurement",
          schema: z.object({ amount: z.number().positive(), contractId: z.string() }),
          policy: {},
          reservation: (inp) => ({ resourceId: "oem-usd-treasury", amount: inp.amount }),
          execute: async (inp, ctx) => {
            ctx.recordEvent("escrow_locked", { contractId: inp.contractId, amount: inp.amount });
            return { locked: true, amount: inp.amount };
          },
        })
      );

      supplierRuntime.registerAction(
        defineAction({
          name: "reserve_battery_inventory",
          description: "Reserve 20 battery packs for OEM order",
          schema: z.object({ packs: z.number().positive(), contractId: z.string() }),
          policy: {},
          reservation: (inp) => ({ resourceId: "battery-packs-ev", amount: inp.packs }),
          execute: async (inp, ctx) => {
            ctx.recordEvent("batteries_reserved", { contractId: inp.contractId, count: inp.packs });
            return { reserved: true, count: inp.packs };
          },
        })
      );

      logisticsRuntime.registerAction(
        defineAction({
          name: "reserve_transport_slot",
          description: "Reserve 1 climate-controlled transport vehicle",
          schema: z.object({ slots: z.number().positive(), contractId: z.string() }),
          policy: {},
          reservation: (inp) => ({ resourceId: "refrigerated-transports", amount: inp.slots }),
          execute: async (inp, ctx) => {
            ctx.recordEvent("truck_reserved", { contractId: inp.contractId, slots: inp.slots });
            return { reserved: true, slots: inp.slots };
          },
        })
      );

      const oemActor: Actor = { id: "oem-agent", type: "agent", name: "OEM Procurement Agent", companyId: oemId, roles: [] };
      const supplierActor: Actor = { id: "supplier-agent", type: "agent", name: "Supplier Operations Agent", companyId: supplierId, roles: [] };
      const logisticsActor: Actor = { id: "logistics-agent", type: "agent", name: "Dispatch Agent", companyId: logisticsId, roles: [] };

      const oemLockOp = await oemRuntime.requestOperation({
        actionName: "lock_procurement_escrow",
        actor: oemActor,
        input: { amount: 240000, contractId: supplyBOC.contractId },
      });

      const supplierReserveOp = await supplierRuntime.requestOperation({
        actionName: "reserve_battery_inventory",
        actor: supplierActor,
        input: { packs: 20, contractId: supplyBOC.contractId },
      });

      const logisticsReserveOp = await logisticsRuntime.requestOperation({
        actionName: "reserve_transport_slot",
        actor: logisticsActor,
        input: { slots: 1, contractId: freightBOC.contractId },
      });

      assert.strictEqual(oemLockOp.state, "verified");
      assert.strictEqual(supplierReserveOp.state, "verified");
      assert.strictEqual(logisticsReserveOp.state, "verified");

      // Verify intermediate conservation
      assertResourceConservation(oemRuntime.getResource("oem-usd-treasury")!);
      assertResourceConservation(supplierRuntime.getResource("battery-packs-ev")!);
      assertResourceConservation(logisticsRuntime.getResource("refrigerated-transports")!);

      // 6. Logistics Carrier executes transport and generates 4 canonical evidence records
      const waybillEvidenceBatch = [
        { type: "factory_dispatch", batchId: "BAT-2026-990", serials: ["EV-01", "EV-02", "EV-20"], timestamp: "2026-11-21T08:00:00Z" },
        { type: "telemetry_thermal", minTempC: 18.5, maxTempC: 22.1, sensorAudit: "PASSED", timestamp: "2026-11-21T14:00:00Z" },
        { type: "gps_waybill_milestone", waypoint: "Nebraska Border Intermodal", lat: 41.2565, lon: -95.9345, timestamp: "2026-11-21T18:00:00Z" },
        { type: "signed_delivery_receipt", receiver: "Atlas Auto Receiving Dock 4", unitsAccepted: 20, billOfLading: "BOL-APEX-88392", timestamp: "2026-11-22T10:00:00Z" },
      ];

      const leafHashes = waybillEvidenceBatch.map((ev) => hashCanonical(ev));
      const waybillMerkleTree = new MerkleTree(leafHashes);
      const waybillRoot = waybillMerkleTree.getRoot();

      // Logistics signs the published Merkle root
      const waybillRootSig = helperSignPayload({ root: waybillRoot, freightContractId: freightBOC.contractId }, logistics.keyPair.privateKey);

      logisticsLedger.append("waybill_merkle_published", { root: waybillRoot, signature: waybillRootSig });

      // 7. Extract Merkle inclusion proof for signed delivery receipt (Leaf index 3)
      const deliveryLeafIndex = 3;
      const deliveryProof = waybillMerkleTree.getProof(deliveryLeafIndex);

      // Verify Merkle inclusion proof against root
      const isDeliveryProofValid = MerkleTree.verifyProof(deliveryProof, waybillRoot);
      assert.strictEqual(isDeliveryProofValid, true);
      assert.strictEqual(deliveryProof.leaf, leafHashes[deliveryLeafIndex]);

      // 8. OEM and Tier 1 Supplier verify delivery proof over Federated Mesh
      const supplierGateway = network.getGateway(supplierId);
      supplierGateway.registerHandler("verify_and_settle", async (req) => {
        const payload = req.payload as { root: string; proof: any; contractId: string };
        const verified = MerkleTree.verifyProof(payload.proof, payload.root);
        if (!verified) throw new Error("Delivery Merkle proof verification failed");
        return { verified: true, settlementAuthorized: true };
      });

      const oemGateway = network.getGateway(oemId);
      const settleResponse = await oemGateway.dispatchOutbound(
        supplierId,
        "verify_and_settle",
        { root: waybillRoot, proof: deliveryProof, contractId: supplyBOC.contractId }
      );

      assert.strictEqual(settleResponse.success, true);
      assert.strictEqual((settleResponse.data as any).settlementAuthorized, true);

      // 9. Atomic Settlement: Final Ledger Appends and Conservation Invariant Checks
      oemLedger.append("settlement_completed", { contractId: supplyBOC.contractId, paidUSD: 240000, waybillRoot });
      supplierLedger.append("settlement_completed", { contractId: supplyBOC.contractId, receivedUSD: 240000, deliveredPacks: 20 });
      logisticsLedger.append("settlement_completed", { contractId: freightBOC.contractId, freightFeeEarnedUSD: 8000 });

      // Final Conservation Laws
      // OEM: initial 1.5M - 240k = 1.26M
      const finalOem = oemRuntime.getResource("oem-usd-treasury")!;
      assertResourceConservation(finalOem);
      assert.strictEqual(finalOem.totalCapacity, 1260000);
      assert.strictEqual(finalOem.availableCapacity, 1260000);

      // Supplier: initial 50 - 20 = 30 packs
      const finalSupplier = supplierRuntime.getResource("battery-packs-ev")!;
      assertResourceConservation(finalSupplier);
      assert.strictEqual(finalSupplier.totalCapacity, 30);
      assert.strictEqual(finalSupplier.availableCapacity, 30);

      // Logistics: initial 10 - 1 = 9 slots
      const finalLogistics = logisticsRuntime.getResource("refrigerated-transports")!;
      assertResourceConservation(finalLogistics);
      assert.strictEqual(finalLogistics.totalCapacity, 9);
      assert.strictEqual(finalLogistics.availableCapacity, 9);

      // Verify all 3 Ledgers are uncorrupted
      assert.strictEqual(oemLedger.verifyIntegrity().isValid, true);
      assert.strictEqual(supplierLedger.verifyIntegrity().isValid, true);
      assert.strictEqual(logisticsLedger.verifyIntegrity().isValid, true);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Scenario 2: Failed Marketing Campaign Saga with Strict LIFO Compensation Rollback
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Scenario 2: Failed Marketing Campaign Saga with Strict LIFO Compensation Rollback", () => {
    it("S2: reserves ad budget, passes HITL creative approval, fails downstream dispatch, and unrolls via LIFO compensation", async () => {
      const runtime = new CompanyActionRuntime("company-marketing-dept");
      const ledger = new CryptographicLedger();

      const adBudget = runtime.registerResource({
        id: "ad-budget",
        name: "Q4 Marketing Ad Budget",
        type: "currency",
        unit: "USD",
        totalCapacity: 75000,
        availableCapacity: 75000,
      });

      assertResourceConservation(adBudget);
      ledger.append("budget_initialized", { resourceId: "ad-budget", totalCapacity: 75000 });

      const compensationOrder: string[] = [];

      // Step 1: Budget Reservation ($25,000)
      let budgetLocked = false;
      const step1 = {
        name: "reserve_ad_budget",
        execute: async (inp: { amount: number }) => {
          const res = runtime.getResource("ad-budget")!;
          res.availableCapacity -= inp.amount;
          res.reservedCapacity += inp.amount;
          budgetLocked = true;
          ledger.append("saga_step_executed", { step: "reserve_ad_budget", amount: inp.amount });
          return { reservedAmount: inp.amount };
        },
        compensate: async (inp: { amount: number }) => {
          compensationOrder.push("unreserve_ad_budget");
          const res = runtime.getResource("ad-budget")!;
          res.availableCapacity += inp.amount;
          res.reservedCapacity -= inp.amount;
          budgetLocked = false;
          ledger.append("saga_step_compensated", { step: "reserve_ad_budget", refunded: inp.amount });
        },
      };

      // Step 2: Creative Asset Approval (Governance Policy Gate)
      let creativeApproved = false;
      const step2 = {
        name: "governance_creative_approval",
        execute: async (inp: { headline: string; approver: Actor }) => {
          if (!inp.approver.roles.includes("marketing_director")) {
            throw new UnauthorizedError("Approver lacks marketing_director role", {
              actorId: inp.approver.id,
              actorRoles: inp.approver.roles,
            });
          }
          creativeApproved = true;
          ledger.append("saga_step_executed", { step: "governance_creative_approval", approvedBy: inp.approver.name });
          return { creativeToken: "TOKEN-CREATIVE-APPROVED-99" };
        },
        compensate: async () => {
          compensationOrder.push("revoke_creative_approval");
          creativeApproved = false;
          ledger.append("saga_step_compensated", { step: "governance_creative_approval", revoked: true });
        },
      };

      // Step 3: Audience Segment Compilation
      let audienceCacheCleaned = false;
      const step3 = {
        name: "compile_audience_segment",
        execute: async (inp: { targetSegment: string }) => {
          const segmentEvidence = {
            segmentId: "SEG-HIGH-INTENT-LUXURY",
            userCount: 125000,
            compiledAt: "2026-11-21T09:00:00Z",
          };
          const hash = hashCanonical(segmentEvidence);
          ledger.append("saga_step_executed", { step: "compile_audience_segment", evidenceHash: hash });
          return { segmentId: segmentEvidence.segmentId, evidenceHash: hash };
        },
        compensate: async () => {
          compensationOrder.push("purge_audience_cache");
          audienceCacheCleaned = true;
          ledger.append("saga_step_compensated", { step: "compile_audience_segment", cachePurged: true });
        },
      };

      // Step 4: Ad Network Channel Dispatch (Fails deliberately)
      const step4 = {
        name: "dispatch_to_ad_channel",
        execute: async () => {
          // Simulated external Demand Side Platform failure
          throw new Error("DSP Gateway Error 503: Ad platform rate-limit exceeded and account under review");
        },
        compensate: async () => {
          compensationOrder.push("dispatch_compensate_should_not_run");
        },
      };

      const sagaSteps = [step1, step2, step3, step4];
      const completedSteps: Array<{ index: number; name: string; input: any; output: any }> = [];
      let sagaFailureCaught = false;

      const campaignInputs = [
        { amount: 25000 },
        { headline: "NextGen EV Revolution", approver: { id: "dir-1", type: "human", name: "Sarah Connor", companyId: "company-marketing-dept", roles: ["marketing_director"] } as Actor },
        { targetSegment: "EV Enthusiasts" },
        {},
      ];

      ledger.append("saga_started", { sagaName: "marketing_campaign_q4" });

      for (let i = 0; i < sagaSteps.length; i++) {
        const step = sagaSteps[i];
        const input = campaignInputs[i];
        try {
          const output = await step.execute(input as any);
          completedSteps.push({ index: i, name: step.name, input, output });
        } catch (err: any) {
          sagaFailureCaught = true;
          ledger.append("saga_step_failed", { stepIndex: i, stepName: step.name, error: err.message });

          // Trigger LIFO Reverse Compensation
          ledger.append("saga_compensation_started", { failedStepIndex: i, failedStepName: step.name });
          for (let j = completedSteps.length - 1; j >= 0; j--) {
            const completed = completedSteps[j];
            await sagaSteps[completed.index].compensate(completed.input);
          }
          ledger.append("saga_compensation_completed", { status: "compensated" });
          break;
        }
      }

      assert.strictEqual(sagaFailureCaught, true);

      // Verify strict LIFO compensation execution order: step 3 -> step 2 -> step 1
      assert.deepStrictEqual(compensationOrder, [
        "purge_audience_cache",
        "revoke_creative_approval",
        "unreserve_ad_budget",
      ]);

      // Verify compensation side-effects took place
      assert.strictEqual(audienceCacheCleaned, true);
      assert.strictEqual(creativeApproved, false);
      assert.strictEqual(budgetLocked, false);

      // Conservation Invariant strictly restored
      const restoredBudget = runtime.getResource("ad-budget")!;
      assertResourceConservation(restoredBudget);
      assert.strictEqual(restoredBudget.totalCapacity, 75000);
      assert.strictEqual(restoredBudget.availableCapacity, 75000);
      assert.strictEqual(restoredBudget.reservedCapacity, 0);

      // Ledger audit integrity verified
      const integrity = ledger.verifyIntegrity();
      assert.strictEqual(integrity.isValid, true);
      assert.strictEqual(integrity.corruptedIndex, undefined);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Scenario 3: High-Concurrency Flash Allocation & OCC Contention (10 agents)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Scenario 3: High-Concurrency Flash Allocation & OCC Contention", () => {
    it("S3: executes 10 concurrent autonomous agent allocation requests competing for scarce capacity without lost updates", async () => {
      const runtime = new CompanyActionRuntime("company-cloud-hpc");

      // Shared pool of 16 High-Performance GPU nodes
      const gpuStock = runtime.registerResource({
        id: "hpc-gpu-cluster",
        name: "NVIDIA H100 GPU Nodes",
        type: "compute",
        unit: "nodes",
        totalCapacity: 16,
        availableCapacity: 16,
      });

      assertResourceConservation(gpuStock);

      const allocateGPUs = defineAction({
        name: "reserve_gpu_nodes",
        description: "Allocate GPU nodes for LLM training run",
        schema: z.object({ nodes: z.number().positive(), runId: z.string() }),
        policy: {},
        reservation: (inp) => ({ resourceId: "hpc-gpu-cluster", amount: inp.nodes }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("nodes_assigned", { runId: inp.runId, nodes: inp.nodes });
          return { assigned: true, runId: inp.runId, nodeCount: inp.nodes };
        },
      });
      runtime.registerAction(allocateGPUs);

      // 10 concurrent autonomous agents requesting 2 to 4 nodes each
      // Total demand: 3 + 2 + 4 + 2 + 3 + 2 + 4 + 2 + 2 + 3 = 27 nodes (only 16 exist!)
      const agentRequests = [
        { agentId: "agent-01", nodes: 3, runId: "RUN-01", key: "idemp-run-01" },
        { agentId: "agent-02", nodes: 2, runId: "RUN-02", key: "idemp-run-02" },
        { agentId: "agent-03", nodes: 4, runId: "RUN-03", key: "idemp-run-03" },
        { agentId: "agent-04", nodes: 2, runId: "RUN-04", key: "idemp-run-04" },
        { agentId: "agent-05", nodes: 3, runId: "RUN-05", key: "idemp-run-05" },
        { agentId: "agent-06", nodes: 2, runId: "RUN-06", key: "idemp-run-06" },
        { agentId: "agent-07", nodes: 4, runId: "RUN-07", key: "idemp-run-07" },
        { agentId: "agent-08", nodes: 2, runId: "RUN-08", key: "idemp-run-08" },
        { agentId: "agent-09", nodes: 2, runId: "RUN-09", key: "idemp-run-09" },
        { agentId: "agent-10", nodes: 3, runId: "RUN-10", key: "idemp-run-10" },
      ];

      // Execute all 10 requests concurrently via Promise.all
      const results = await Promise.all(
        agentRequests.map((req) => {
          const actor: Actor = {
            id: req.agentId,
            type: "agent",
            name: `Training Scheduler ${req.agentId}`,
            companyId: "company-cloud-hpc",
            roles: ["hpc_operator"],
          };
          return runtime.requestOperation({
            actionName: "reserve_gpu_nodes",
            actor,
            input: { nodes: req.nodes, runId: req.runId },
            idempotencyKey: req.key,
          });
        })
      );

      assert.strictEqual(results.length, 10);

      // Separate successes vs rejections
      const successfulOps = results.filter((r) => r.state === "verified");
      const rejectedOps = results.filter((r) => r.state === "rejected");

      // Verify that at least one succeeded and at least one was rejected due to capacity limit
      assert.ok(successfulOps.length > 0);
      assert.ok(rejectedOps.length > 0);

      // Calculate total nodes allocated across all verified operations
      let totalNodesCommitted = 0;
      for (const op of successfulOps) {
        const inp = op.input as { nodes: number };
        totalNodesCommitted += inp.nodes;
      }

      // Must never exceed the initial 16 nodes
      assert.ok(totalNodesCommitted <= 16);

      // Final stock verification: totalCapacity was reduced by committed nodes
      const finalResource = runtime.getResource("hpc-gpu-cluster")!;
      assertResourceConservation(finalResource);
      assert.strictEqual(finalResource.totalCapacity + totalNodesCommitted, 16);
      assert.strictEqual(finalResource.availableCapacity, finalResource.totalCapacity);
      assert.strictEqual(finalResource.reservedCapacity, 0);

      // Test idempotency replay on one of the successful agents
      const firstSuccess = successfulOps[0];
      const replayed = await runtime.requestOperation({
        actionName: "reserve_gpu_nodes",
        actor: firstSuccess.actor,
        input: firstSuccess.input,
        idempotencyKey: firstSuccess.idempotencyKey,
      });

      assert.strictEqual(replayed.id, firstSuccess.id);
      assert.strictEqual(replayed.state, "verified");

      // Capacity remains unchanged after replay
      const resAfterReplay = runtime.getResource("hpc-gpu-cluster")!;
      assertResourceConservation(resAfterReplay);
      assert.strictEqual(resAfterReplay.totalCapacity + totalNodesCommitted, 16);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Scenario 4: Zero-Knowledge Regulatory & Tamper-Evident Merkle Proof Audit
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Scenario 4: Zero-Knowledge Regulatory & Tamper-Evident Merkle Proof Audit", () => {
    it("S4: enterprise publishes Merkle root; auditor cryptographically verifies single transaction proof without reading private entries", () => {
      const enterpriseLedger = new CryptographicLedger();

      // Enterprise records 16 sensitive corporate transactions
      const privateTransactions = Array.from({ length: 16 }, (_, i) => ({
        txId: `TX-SENSITIVE-${i + 1}`,
        facilityId: `FACILITY-${(i % 4) + 1}`,
        metricTonsCO2Offset: (i + 1) * 250,
        brokerSecretCode: `SEC-BROKER-${i + 1}-RESTRICTED`,
        monetaryCostUSD: (i + 1) * 7500,
        timestamp: `2026-11-${String(i + 1).padStart(2, "0")}T12:00:00Z`,
      }));

      // Append all 16 entries to the ledger
      for (const tx of privateTransactions) {
        enterpriseLedger.append("carbon_offset_settled", { ...tx });
      }

      assert.strictEqual(enterpriseLedger.getEntries().length, 17); // Genesis + 16

      // Build Binary Merkle Tree over canonical SHA-256 hashes of all 16 transactions
      const canonicalHashes = privateTransactions.map((tx) => hashCanonical(tx));
      const merkleTree = new MerkleTree(canonicalHashes);
      const publishedRoot = merkleTree.getRoot();

      // Enterprise publishes ONLY the 64-character Merkle root to the Public Regulatory Registry
      assert.match(publishedRoot, /^[0-9a-f]{64}$/);

      // ── Regulatory Audit Phase ──
      // Auditor selects transaction index 6 (Transaction 7: 1,750 tons CO2)
      const auditIndex = 6;
      const targetTransaction = privateTransactions[auditIndex];

      // Enterprise extracts inclusion proof for auditor
      const auditProof = merkleTree.getProof(auditIndex);

      // Verify the proof structure: 16 leaves -> depth = 4 steps
      assert.strictEqual(auditProof.path.length, 4);
      assert.strictEqual(auditProof.leaf, canonicalHashes[auditIndex]);

      // 1. Auditor independently computes SHA-256 of the audited transaction
      const auditorCalculatedLeaf = hashCanonical(targetTransaction);
      assert.strictEqual(auditorCalculatedLeaf, auditProof.leaf);

      // 2. Auditor verifies proof against the published root without seeing other 15 transactions
      const isAuditorSatisfied = MerkleTree.verifyProof(auditProof, publishedRoot);
      assert.strictEqual(isAuditorSatisfied, true);

      // 3. Adversarial Check: Enterprise attempts to forge transaction (alters CO2 offset from 1750 to 9999)
      const forgedTransaction = { ...targetTransaction, metricTonsCO2Offset: 9999 };
      const forgedLeaf = hashCanonical(forgedTransaction);
      const forgedProof = { ...auditProof, leaf: forgedLeaf };
      assert.strictEqual(MerkleTree.verifyProof(forgedProof, publishedRoot), false);

      // 4. Adversarial Check: Auditor attempts to verify against a tampered root
      const fakeRoot = cryptoSha256("rogue-root");
      assert.strictEqual(MerkleTree.verifyProof(auditProof, fakeRoot), false);

      // 5. Verify enterprise ledger hash-chain integrity
      const ledgerIntegrity = enterpriseLedger.verifyIntegrity();
      assert.strictEqual(ledgerIntegrity.isValid, true);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Scenario 5: Cross-Border Bilateral Currency & Asset Escrow Exchange (Atomic DvP Swap)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Scenario 5: Cross-Border Bilateral Currency & Asset Escrow Exchange", () => {
    it("S5: sovereign Tokyo and Silicon Valley companies execute atomic Delivery vs Payment cross-border currency swap", async () => {
      const mesh = new FederatedNetworkHarness();

      // Two sovereign corporate runtimes
      const tokyoId = mesh.registerCompany("company-tokyo-robotics", "Tokyo Robotics Inc").companyId;
      const svId = mesh.registerCompany("company-sv-ai", "Silicon Valley AI Corp").companyId;

      const tokyo = mesh.getCompany(tokyoId)!;
      const sv = mesh.getCompany(svId)!;

      const tokyoRuntime = new CompanyActionRuntime(tokyoId);
      const svRuntime = new CompanyActionRuntime(svId);

      // Initial Balances:
      // Tokyo Robotics has 10,000,000 JPY
      const tokyoJPY = tokyoRuntime.registerResource({
        id: "tokyo-jpy",
        name: "Japanese Yen Reserves",
        type: "currency",
        unit: "JPY",
        totalCapacity: 10000000,
        availableCapacity: 10000000,
      });

      // Silicon Valley AI has 80,000 USD
      const svUSD = svRuntime.registerResource({
        id: "sv-usd",
        name: "US Dollar Reserves",
        type: "currency",
        unit: "USD",
        totalCapacity: 80000,
        availableCapacity: 80000,
      });

      assertResourceConservation(tokyoJPY);
      assertResourceConservation(svUSD);

      // Bilateral Swap BOC: 10,000,000 JPY <-> 70,000 USD
      const swapContract = {
        swapId: "SWAP-USD-JPY-2026-001",
        partyA: tokyoId,
        partyB: svId,
        amountJPY: 10000000,
        amountUSD: 70000,
        settlementDeadline: "2026-11-21T23:59:59Z",
      };

      const sigTokyo = helperSignPayload(swapContract, tokyo.keyPair.privateKey);
      const sigSV = helperSignPayload(swapContract, sv.keyPair.privateKey);

      assert.strictEqual(helperVerifySignature(swapContract, sigTokyo, tokyo.keyPair.publicKey), true);
      assert.strictEqual(helperVerifySignature(swapContract, sigSV, sv.keyPair.publicKey), true);

      // Phase 1: Lock Escrows in respective World Models
      tokyoRuntime.registerAction(
        defineAction({
          name: "escrow_jpy_swap",
          description: "Lock 10,000,000 JPY for atomic swap",
          schema: z.object({ amount: z.number().positive(), swapId: z.string() }),
          policy: {},
          reservation: (inp) => ({ resourceId: "tokyo-jpy", amount: inp.amount }),
          execute: async (inp, ctx) => {
            ctx.recordEvent("jpy_locked", { swapId: inp.swapId, amount: inp.amount });
            return { lockedJPY: inp.amount };
          },
        })
      );

      svRuntime.registerAction(
        defineAction({
          name: "escrow_usd_swap",
          description: "Lock 70,000 USD for atomic swap",
          schema: z.object({ amount: z.number().positive(), swapId: z.string() }),
          policy: {},
          reservation: (inp) => ({ resourceId: "sv-usd", amount: inp.amount }),
          execute: async (inp, ctx) => {
            ctx.recordEvent("usd_locked", { swapId: inp.swapId, amount: inp.amount });
            return { lockedUSD: inp.amount };
          },
        })
      );

      const tokyoActor: Actor = { id: "tokyo-cfo", type: "agent", name: "Tokyo CFO Agent", companyId: tokyoId, roles: [] };
      const svActor: Actor = { id: "sv-treasurer", type: "agent", name: "SV Treasurer Agent", companyId: svId, roles: [] };

      // Execute Escrow locks
      const lockOpTokyo = await tokyoRuntime.requestOperation({
        actionName: "escrow_jpy_swap",
        actor: tokyoActor,
        input: { amount: 10000000, swapId: swapContract.swapId },
      });

      const lockOpSV = await svRuntime.requestOperation({
        actionName: "escrow_usd_swap",
        actor: svActor,
        input: { amount: 70000, swapId: swapContract.swapId },
      });

      assert.strictEqual(lockOpTokyo.state, "verified");
      assert.strictEqual(lockOpSV.state, "verified");

      // Verify escrows are locked & deducted permanently from source upon verified settlement
      const postTokyoJPY = tokyoRuntime.getResource("tokyo-jpy")!;
      assertResourceConservation(postTokyoJPY);
      assert.strictEqual(postTokyoJPY.totalCapacity, 0); // 10M spent
      assert.strictEqual(postTokyoJPY.availableCapacity, 0);

      const postSvUSD = svRuntime.getResource("sv-usd")!;
      assertResourceConservation(postSvUSD);
      assert.strictEqual(postSvUSD.totalCapacity, 10000); // 80k - 70k = 10k
      assert.strictEqual(postSvUSD.availableCapacity, 10000);

      // Phase 2: Credit newly acquired currencies in recipient runtimes
      const tokyoAcquiredUSD = tokyoRuntime.registerResource({
        id: "tokyo-usd-acquired",
        name: "Acquired USD Reserves",
        type: "currency",
        unit: "USD",
        totalCapacity: 70000,
        availableCapacity: 70000,
      });

      const svAcquiredJPY = svRuntime.registerResource({
        id: "sv-jpy-acquired",
        name: "Acquired JPY Reserves",
        type: "currency",
        unit: "JPY",
        totalCapacity: 10000000,
        availableCapacity: 10000000,
      });

      assertResourceConservation(tokyoAcquiredUSD);
      assertResourceConservation(svAcquiredJPY);

      assert.strictEqual(tokyoAcquiredUSD.totalCapacity, 70000);
      assert.strictEqual(svAcquiredJPY.totalCapacity, 10000000);

      // Phase 3: Fault branch test - simulated counterparty failure aborts swap
      // If a second swap fails during counterpart signature verification, unrolls reservation cleanly
      const tokyoRuntime2 = new CompanyActionRuntime("company-tokyo-test2");
      tokyoRuntime2.registerResource({
        id: "tokyo-reserve",
        name: "Reserve",
        type: "currency",
        unit: "JPY",
        totalCapacity: 5000000,
        availableCapacity: 5000000,
      });

      tokyoRuntime2.registerAction(
        defineAction({
          name: "fail_swap_action",
          description: "Simulated failing swap",
          schema: z.object({ amount: z.number() }),
          reservation: (inp) => ({ resourceId: "tokyo-reserve", amount: inp.amount }),
          policy: {},
          execute: async (): Promise<{ swapped: boolean }> => {
            throw new Error("Counterparty SV gateway signature expired");
          },
        })
      );

      const failedOp = await tokyoRuntime2.requestOperation({
        actionName: "fail_swap_action",
        actor: tokyoActor,
        input: { amount: 2000000 },
      });

      assert.strictEqual(failedOp.state, "failed");
      // Reservation released back to stock
      const stockAfterFail = tokyoRuntime2.getResource("tokyo-reserve")!;
      assertResourceConservation(stockAfterFail);
      assert.strictEqual(stockAfterFail.availableCapacity, 5000000);
      assert.strictEqual(stockAfterFail.reservedCapacity, 0);
    });
  });
});
