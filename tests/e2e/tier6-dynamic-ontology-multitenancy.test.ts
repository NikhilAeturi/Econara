import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  DynamicOntologyEngine,
  EnterpriseHostRuntime,
  defineCapability,
  defineCapabilityPack,
  CapabilityProvider,
  ManagedCompanyRuntime,
  OntologyValidationError,
  FootprintConflictError,
  InvariantViolationError,
  ResourceExhaustedError,
  Actor,
} from "../../src/lib/kernel";
import { AIComputeCapabilityProvider } from "../fixtures/kernel/ai-compute-pack";
import { MaritimeCarrierCapabilityProvider } from "../fixtures/kernel/maritime-carrier-pack";
import { assertResourceConservation } from "../helpers/state-helpers";
import { hashCanonical } from "../../src/lib/crypto/hasher";
import { verifySignature } from "../../src/lib/crypto/keys";

describe("Tier 6: Universal Kernel SPI, Dynamic Ontology & Multi-Tenancy (Part A Step 1)", () => {
  // ─────────────────────────────────────────────────────────────────────────────
  // Scenario 1: Dynamic Ontology Engine (The Palantir Principle) & Conservation
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Scenario 1: Dynamic Ontology Engine (The Palantir Principle) & Conservation", () => {
    it("T6-1.1: dynamically registers custom units, resource types, and discrete constraints", () => {
      const ontology = new DynamicOntologyEngine("tenant-green-grid");

      // Register custom energy unit
      const mwUnit = ontology.registerUnit({
        symbol: "MW_CAP",
        name: "Megawatt Generation Capacity",
        dimension: "energy",
        isFractional: true,
        precision: 3,
      });
      assert.strictEqual(mwUnit.symbol, "MW_CAP");
      assert.strictEqual(ontology.getUnit("MW_CAP")?.name, "Megawatt Generation Capacity");

      // Register discrete storage battery cell unit
      const batteryCell = ontology.registerUnit({
        symbol: "BATT_PACK",
        name: "Lithium-Ion Battery Pack Modules",
        dimension: "count",
        isFractional: false,
      });
      assert.strictEqual(batteryCell.isFractional, false);

      // Register custom resource type
      const rt = ontology.registerResourceType({
        type: "grid_battery_storage",
        name: "Grid Battery Storage Substation",
        description: "BESS modular battery array",
        allowedUnits: ["BATT_PACK", "MW_CAP"],
        defaultUnit: "BATT_PACK",
      });
      assert.strictEqual(rt.type, "grid_battery_storage");
      assert.deepStrictEqual(rt.allowedUnits, ["BATT_PACK", "MW_CAP"]);

      // Register dynamic resource
      const resource = ontology.registerResource({
        id: "substation-bess-01",
        name: "Hornsdale Substation Battery Alpha",
        type: "grid_battery_storage",
        unit: "BATT_PACK",
        totalCapacity: 400,
        availableCapacity: 400,
        reservedCapacity: 0,
      });

      assert.strictEqual(resource.id, "substation-bess-01");
      assert.strictEqual(resource.totalCapacity, 400);
      assert.strictEqual(resource.availableCapacity, 400);
      assert.strictEqual(resource.reservedCapacity, 0);

      // Verify mathematical conservation law: C_tot = C_avail + C_res within 1e-9
      assertResourceConservation(resource);
    });

    it("T6-1.2: enforces strict conservation epsilon (1e-9) and non-negativity across dynamic allocations", () => {
      const ontology = new DynamicOntologyEngine("tenant-precision-labs");

      const res = ontology.registerResource({
        id: "liquid-helium-dewar",
        name: "Cryogenic Liquid Helium Reserve",
        type: "inventory",
        unit: "liters",
        totalCapacity: 1000.000000001,
        availableCapacity: 750.0000000005,
        reservedCapacity: 250.0000000005,
      });

      assertResourceConservation(res);

      // Violation beyond 1e-9 must throw InvariantViolationError
      assert.throws(
        () => {
          ontology.registerResource({
            id: "violating-dewar",
            name: "Unbalanced Dewar",
            type: "inventory",
            unit: "liters",
            totalCapacity: 1000,
            availableCapacity: 750,
            reservedCapacity: 250.001, // 0.001 delta > 1e-9
          });
        },
        (err: any) => err instanceof InvariantViolationError && err.code === "ERR_INVARIANT_VIOLATION"
      );
    });

    it("T6-1.3: rejects invalid schemas, negative capacities, duplicate IDs, and discrete unit violations with OntologyValidationError", () => {
      const ontology = new DynamicOntologyEngine("tenant-strict-governance");

      // 1. Reject duplicate unit
      assert.throws(
        () => {
          ontology.registerUnit({
            symbol: "USD", // Pre-seeded standard unit
            name: "Duplicate US Dollar",
            dimension: "currency",
            isFractional: true,
          });
        },
        (err: any) =>
          err instanceof OntologyValidationError &&
          err.code === "ERR_ONTOLOGY_VALIDATION" &&
          err.validationErrors.some((v) => v.message.includes("Duplicate unit symbol"))
      );

      // 2. Reject discrete unit with fractional precision > 0
      assert.throws(
        () => {
          ontology.registerUnit({
            symbol: "DISCRETE_ITEM",
            name: "Discrete Hardware Unit",
            dimension: "count",
            isFractional: false,
            precision: 2,
          });
        },
        (err: any) => err instanceof OntologyValidationError && err.code === "ERR_ONTOLOGY_VALIDATION"
      );

      // 3. Reject negative capacity
      assert.throws(
        () => {
          ontology.registerResource({
            id: "neg-resource",
            name: "Negative Capacity Asset",
            type: "currency",
            unit: "USD",
            totalCapacity: -100,
          });
        },
        (err: any) => err instanceof OntologyValidationError && err.code === "ERR_ONTOLOGY_VALIDATION"
      );

      // 4. Reject fractional capacity for discrete unit
      ontology.registerUnit({
        symbol: "HARDWARE_CHASSIS",
        name: "Server Rack Chassis",
        dimension: "count",
        isFractional: false,
      });
      ontology.registerResourceType({
        type: "rack_infrastructure",
        name: "Server Racks",
        allowedUnits: ["HARDWARE_CHASSIS"],
        defaultUnit: "HARDWARE_CHASSIS",
      });

      assert.throws(
        () => {
          ontology.registerResource({
            id: "rack-chassis-01",
            name: "Partial Chassis",
            type: "rack_infrastructure",
            unit: "HARDWARE_CHASSIS",
            totalCapacity: 10.5, // Fractional violation!
          });
        },
        (err: any) =>
          err instanceof OntologyValidationError &&
          err.validationErrors.some((v) => v.message.includes("Discrete unit"))
      );

      // 5. Reject unregistered unit on resource
      assert.throws(
        () => {
          ontology.registerResource({
            id: "mystery-resource",
            name: "Mystery Asset",
            type: "currency",
            unit: "NON_EXISTENT_UNIT_XYZ",
            totalCapacity: 100,
          });
        },
        (err: any) => err instanceof OntologyValidationError
      );
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Scenario 2: BYOC Capability Provider SDK (5W1H+Which)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Scenario 2: BYOC Capability Provider SDK (5W1H+Which)", () => {
    it("T6-2.1: defines and bundles 5W1H+Which capability packs using defineCapability & defineCapabilityPack", () => {
      const customAction = defineCapability({
        who: {
          requiredRoles: ["quantum_operator"],
          minTrustLevel: "autonomous",
        },
        what: {
          name: "quantum_anneal_optimize",
          description: "Runs adiabatic quantum annealing on combinatorial scheduling matrix",
          inputSchema: z.object({ problemId: z.string(), qubitCount: z.number().int().positive() }),
          outputSchema: z.object({ problemId: z.string(), energyGroundState: z.number() }),
        },
        how: {
          execute: async (inp, ctx) => {
            ctx.recordEvent("annealing_completed", { qubits: inp.qubitCount });
            return { problemId: inp.problemId, energyGroundState: -42.85 };
          },
          verify: (out) => out.energyGroundState < 0,
        },
        which: {
          version: "1.0.0",
          footprint: (inp) => ({
            readKeys: [`quantum/problems/${inp.problemId}`],
            writeKeys: [`quantum/solutions/${inp.problemId}`],
          }),
        },
      });

      assert.strictEqual(customAction.name, "quantum_anneal_optimize");
      assert.strictEqual(customAction.version, "1.0.0");
      assert.ok(customAction.fiveWOneH?.who?.requiredRoles?.includes("quantum_operator"));
      assert.ok(typeof (customAction as any).stateFootprint === "function");

      const pack = defineCapabilityPack({
        name: "quantum-optimization-pack",
        version: "1.0.0",
        description: "Autonomous quantum computing acceleration pack",
        capabilities: [customAction],
      });

      assert.strictEqual(pack.name, "quantum-optimization-pack");
      assert.strictEqual(pack.capabilities.length, 1);
    });

    it("T6-2.2: executes full 5W1H+Which lifecycle with authentic evidence, reservations, and state deltas", async () => {
      const runtime = new ManagedCompanyRuntime("tenant-quantum-labs");

      // Register resource
      runtime.registerResource({
        id: "qubit-seconds",
        name: "QPU Coherence Time",
        type: "compute",
        unit: "seconds",
        totalCapacity: 3600,
        availableCapacity: 3600,
        reservedCapacity: 0,
      });

      let executeRan = false;
      let verifyRan = false;

      const qpuTask = defineCapability({
        who: { requiredRoles: ["researcher"] },
        what: {
          name: "run_qpu_circuit",
          description: "Executes parametric quantum circuit on dilution refrigerator QPU",
          inputSchema: z.object({ circuitId: z.string(), shots: z.number().positive(), seconds: z.number().positive() }),
        },
        how: {
          reservation: (inp) => ({ resourceId: "qubit-seconds", amount: inp.seconds }),
          execute: async (inp, ctx) => {
            executeRan = true;
            ctx.setState?.(`circuits/${inp.circuitId}/state`, "executed");
            const hash = hashCanonical({ circuitId: inp.circuitId, shots: inp.shots });
            ctx.attachEvidence({
              type: "qpu_telemetry_receipt",
              summary: `Circuit ${inp.circuitId} executed for ${inp.seconds}s`,
              hash,
              payload: { circuitId: inp.circuitId, shots: inp.shots },
              verifiedBy: "cryogenic_telemetry_agent",
            });
            return { circuitId: inp.circuitId, fidelity: 0.994, receiptHash: hash };
          },
          verify: async (output) => {
            verifyRan = true;
            return output.fidelity > 0.99;
          },
        },
      });

      runtime.registerAction(qpuTask);

      const actor: Actor = {
        id: "researcher-01",
        type: "agent",
        name: "Dr. Alice Quantum",
        companyId: "tenant-quantum-labs",
        roles: ["researcher"],
      };

      const record = await runtime.requestOperation({
        actionName: "run_qpu_circuit",
        actor,
        input: { circuitId: "cir-bell-state-001", shots: 10000, seconds: 120 },
      });

      assert.strictEqual(executeRan, true);
      assert.strictEqual(verifyRan, true);
      assert.strictEqual(record.state, "verified");
      assert.strictEqual(record.evidence.length, 1);
      assert.strictEqual(record.evidence[0].type, "qpu_telemetry_receipt");

      // Invariant conservation: committed deduction from 3600 total -> 3480 total
      const resAfter = runtime.getResource("qubit-seconds")!;
      assertResourceConservation(resAfter);
      assert.strictEqual(resAfter.totalCapacity, 3480);
      assert.strictEqual(resAfter.availableCapacity, 3480);
      assert.strictEqual(resAfter.reservedCapacity, 0);

      // Verify WorldModel state set by ctx.setState
      assert.strictEqual(runtime.worldModel.getState("circuits/cir-bell-state-001/state"), "executed");
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Scenario 3: State Footprint OCC Concurrency Conflict Guard (arXiv:2610.03140)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Scenario 3: State Footprint OCC Concurrency Conflict Guard (arXiv:2610.03140)", () => {
    it("T6-3.1: permits concurrent disjoint operations and concurrent read-read executions", async () => {
      const runtime = new ManagedCompanyRuntime("tenant-occ-arena");

      const readWriteAction = defineCapability({
        who: { requiredRoles: ["worker"] },
        what: {
          name: "occ_operation",
          description: "Tests parallel state footprint operations",
          inputSchema: z.object({
            id: z.string(),
            readKey: z.string(),
            writeKey: z.string(),
            delayMs: z.number().default(20),
          }),
        },
        how: {
          execute: async (inp, ctx) => {
            await new Promise((resolve) => setTimeout(resolve, inp.delayMs));
            return { id: inp.id, done: true };
          },
        },
        which: {
          footprint: (inp) => ({
            readKeys: [inp.readKey],
            writeKeys: [inp.writeKey],
          }),
        },
      });

      runtime.registerAction(readWriteAction);

      const actor: Actor = {
        id: "worker-01",
        type: "agent",
        name: "Worker Agent",
        companyId: "tenant-occ-arena",
        roles: ["worker"],
      };

      // Disjoint footprints: Op A touches key-A, Op B touches key-B -> Both run in parallel cleanly
      const [resA, resB] = await Promise.all([
        runtime.requestOperation({
          actionName: "occ_operation",
          actor,
          input: { id: "op-A", readKey: "state/key-A", writeKey: "state/key-A", delayMs: 15 },
        }),
        runtime.requestOperation({
          actionName: "occ_operation",
          actor,
          input: { id: "op-B", readKey: "state/key-B", writeKey: "state/key-B", delayMs: 15 },
        }),
      ]);

      assert.strictEqual(resA.state, "verified");
      assert.strictEqual(resB.state, "verified");

      // Read-Read concurrency: Op C and Op D both read shared state/config, neither writes it
      const [resC, resD] = await Promise.all([
        runtime.requestOperation({
          actionName: "occ_operation",
          actor,
          input: { id: "op-C", readKey: "state/shared-config", writeKey: "state/out-C", delayMs: 15 },
        }),
        runtime.requestOperation({
          actionName: "occ_operation",
          actor,
          input: { id: "op-D", readKey: "state/shared-config", writeKey: "state/out-D", delayMs: 15 },
        }),
      ]);

      assert.strictEqual(resC.state, "verified");
      assert.strictEqual(resD.state, "verified");
    });

    it("T6-3.2: detects in-flight OCC conflict (WAW/RAW) and throws FootprintConflictError per arXiv:2610.03140", async () => {
      const runtime = new ManagedCompanyRuntime("tenant-occ-collision");

      const contentiousAction = defineCapability({
        who: { requiredRoles: ["trader"] },
        what: {
          name: "contentious_mutation",
          description: "Simulates long-running mutation on a shared state key",
          inputSchema: z.object({ id: z.string(), targetKey: z.string(), holdTimeMs: z.number() }),
        },
        how: {
          execute: async (inp) => {
            // Hold the in-flight state lock for duration of execution
            await new Promise((resolve) => setTimeout(resolve, inp.holdTimeMs));
            return { id: inp.id, status: "mutated" };
          },
        },
        which: {
          footprint: (inp) => ({
            readKeys: [inp.targetKey],
            writeKeys: [inp.targetKey], // WAW / RAW hazard on targetKey
          }),
        },
      });

      runtime.registerAction(contentiousAction);

      const actor: Actor = {
        id: "trader-01",
        type: "agent",
        name: "Trader Agent",
        companyId: "tenant-occ-collision",
        roles: ["trader"],
      };

      // Launch Op 1 which holds targetKey for 60ms
      const promise1 = runtime.requestOperation({
        actionName: "contentious_mutation",
        actor,
        input: { id: "tx-1", targetKey: "ledger/orderbook/sol-usd", holdTimeMs: 60 },
      });

      // Give event loop tick to ensure Op 1 has acquired footprint
      await new Promise((resolve) => setTimeout(resolve, 5));

      // Launch conflicting Op 2 attempting to mutate the exact same targetKey while Op 1 is in-flight
      await assert.rejects(
        async () => {
          await runtime.requestOperation({
            actionName: "contentious_mutation",
            actor,
            input: { id: "tx-2", targetKey: "ledger/orderbook/sol-usd", holdTimeMs: 10 },
          });
        },
        (err: any) => {
          assert.ok(err instanceof FootprintConflictError);
          assert.strictEqual(err.code, "ERR_FOOTPRINT_CONFLICT");
          assert.ok(err.conflictingKeys.includes("ledger/orderbook/sol-usd"));
          assert.ok(/State footprint conflict detected/.test(err.message));
          return true;
        }
      );

      // Confirm Op 1 still completes cleanly
      const res1 = await promise1;
      assert.strictEqual(res1.state, "verified");
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Scenario 4: Deterministic Backward Compensation (arXiv:2608.13900)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Scenario 4: Deterministic Backward Compensation (arXiv:2608.13900)", () => {
    it("T6-4.1: triggers backward compensation and restores reserved capacity on execution handler failure", async () => {
      const runtime = new ManagedCompanyRuntime("tenant-saga-recovery");

      runtime.registerResource({
        id: "escrow-liquidity",
        name: "Escrow Liquidity Pool",
        type: "currency",
        unit: "USD",
        totalCapacity: 50000,
        availableCapacity: 50000,
        reservedCapacity: 0,
      });

      let compensationRan = false;

      const failingAction = defineCapability<{ transferId: string; amount: number }, any>({
        who: { requiredRoles: ["finance_bot"] },
        what: {
          name: "failing_transfer",
          description: "Throws an unrecoverable exception mid-execution",
          inputSchema: z.object({ transferId: z.string(), amount: z.number().positive() }),
        },
        how: {
          reservation: (inp) => ({ resourceId: "escrow-liquidity", amount: inp.amount }),
          execute: async () => {
            throw new Error("Downstream banking API connection dropped (503 Service Unavailable)");
          },
          compensate: async (inp, output, ctx) => {
            compensationRan = true;
            ctx.recordEvent("transfer_compensated", { transferId: inp.transferId });
          },
        },
      });

      runtime.registerAction(failingAction);

      const actor: Actor = {
        id: "finance-bot-01",
        type: "agent",
        name: "Settlement Bot",
        companyId: "tenant-saga-recovery",
        roles: ["finance_bot"],
      };

      const record = await runtime.requestOperation({
        actionName: "failing_transfer",
        actor,
        input: { transferId: "xfer-999", amount: 15000 },
      });

      assert.strictEqual(compensationRan, true);
      assert.strictEqual(record.state, "compensated");

      // Verify locked capacity was released back to available, preserving conservation
      const stock = runtime.getResource("escrow-liquidity")!;
      assertResourceConservation(stock);
      assert.strictEqual(stock.totalCapacity, 50000);
      assert.strictEqual(stock.availableCapacity, 50000);
      assert.strictEqual(stock.reservedCapacity, 0);

      // Verify compensation logged in cryptographic ledger
      const entries = runtime.ledger.getEntries();
      const compLog = entries.find((e: any) => e.type === "OPERATION_COMPENSATED");
      assert.ok(compLog);
    });

    it("T6-4.2: triggers backward compensation when fulfillment verification returns false", async () => {
      const runtime = new ManagedCompanyRuntime("tenant-verify-rollback");

      runtime.registerResource({
        id: "telecom-bandwidth-pool",
        name: "Satellite Uplink Budget",
        type: "capacity",
        unit: "kbps",
        totalCapacity: 5000,
        availableCapacity: 5000,
        reservedCapacity: 0,
      });

      let verifyCompensated = false;

      const unverifiedAction = defineCapability({
        who: { requiredRoles: ["telecom_agent"] },
        what: {
          name: "unverified_stream",
          description: "Executes successfully but produces invalid cryptographic telemetry",
          inputSchema: z.object({ streamId: z.string(), bandwidthKbps: z.number().positive() }),
        },
        how: {
          reservation: (inp) => ({ resourceId: "telecom-bandwidth-pool", amount: inp.bandwidthKbps }),
          execute: async (inp) => ({ streamId: inp.streamId, checksum: "BAD_CHECKSUM" }),
          verify: async (output) => output.checksum === "VALID_AUTHENTIC_CHECKSUM", // FAILS!
          compensate: async (inp, output, ctx) => {
            verifyCompensated = true;
            ctx.recordEvent("unverified_stream_compensated", { streamId: inp.streamId });
          },
        },
      });

      runtime.registerAction(unverifiedAction);

      const actor: Actor = {
        id: "telecom-bot",
        type: "agent",
        name: "Satellite Daemon",
        companyId: "tenant-verify-rollback",
        roles: ["telecom_agent"],
      };

      const record = await runtime.requestOperation({
        actionName: "unverified_stream",
        actor,
        input: { streamId: "stream-orbcomm-01", bandwidthKbps: 512 },
      });

      assert.strictEqual(verifyCompensated, true);
      assert.strictEqual(record.state, "compensated");

      // Reserved bandwidth was released
      const stock = runtime.getResource("telecom-bandwidth-pool")!;
      assertResourceConservation(stock);
      assert.strictEqual(stock.totalCapacity, 5000);
      assert.strictEqual(stock.availableCapacity, 5000);
      assert.strictEqual(stock.reservedCapacity, 0);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Scenario 5: Multi-Tenant Enterprise Host Runtime & Zero State Leakage
  // ─────────────────────────────────────────────────────────────────────────────
  describe("Scenario 5: Multi-Tenant Enterprise Host Runtime & Zero State Leakage", () => {
    it("T6-5.1: hosts AI Compute Provider and Maritime Freight Carrier concurrently with authentic packs and zero cross-tenant leakage", async () => {
      const host = new EnterpriseHostRuntime();

      // Provision Tenant A: NeoCloud AI Compute Provider
      const computeRuntime = host.registerTenant("tenant-neocloud-compute", {
        name: "NeoCloud AI Compute Infrastructure",
        currencyUnit: "USD",
        metadata: { sector: "accelerated_cloud_datacenter" },
      });

      // Provision Tenant B: Oceanic Maritime Freight Carrier
      const maritimeRuntime = host.registerTenant("tenant-oceanic-freight", {
        name: "Oceanic Autonomous Freight Line",
        currencyUnit: "USD",
        metadata: { sector: "deep_sea_intermodal_shipping" },
      });

      // Mount Capability Packs via SPI
      const computeProvider = new AIComputeCapabilityProvider();
      await host.loadCapabilityPack("tenant-neocloud-compute", computeProvider);

      const maritimeProvider = new MaritimeCarrierCapabilityProvider();
      await host.loadCapabilityPack("tenant-oceanic-freight", maritimeProvider);

      // Verify dynamic resources were registered in the respective isolated world models
      const h100Res = computeRuntime.getResource("h100-cluster-alpha");
      assert.ok(h100Res);
      assert.strictEqual(h100Res.totalCapacity, 5000);
      assert.strictEqual(h100Res.unit, "GPU_HR");

      const teuRes = maritimeRuntime.getResource("vessel-atlantic-mercury");
      assert.ok(teuRes);
      assert.strictEqual(teuRes.totalCapacity, 2500);
      assert.strictEqual(teuRes.unit, "TEU");

      // PROVE ZERO STATE LEAKAGE:
      // Compute tenant does NOT see Maritime resources
      assert.strictEqual(computeRuntime.getResource("vessel-atlantic-mercury"), undefined);
      // Maritime tenant does NOT see Compute resources
      assert.strictEqual(maritimeRuntime.getResource("h100-cluster-alpha"), undefined);

      // Concurrently execute authentic operations on both sovereign runtimes
      const computeActor: Actor = {
        id: "sales-agent-neo",
        type: "agent",
        name: "NeoCloud AI Sales Engine",
        companyId: "tenant-neocloud-compute",
        roles: ["compute_sales_agent"],
      };

      const maritimeActor: Actor = {
        id: "dispatcher-ocean",
        type: "agent",
        name: "Oceanic Autonomous Dispatcher",
        companyId: "tenant-oceanic-freight",
        roles: ["autonomous_dispatcher"],
      };

      const [computeOp, maritimeOp] = await Promise.all([
        computeRuntime.requestOperation({
          actionName: "compute_reserve_cluster",
          actor: computeActor,
          input: {
            clusterId: "cluster-alpha-01",
            gpuCount: 8,
            durationHours: 24,
            workloadProfile: "training",
            customerTenantId: "tenant-biotech-ai",
          },
        }),
        maritimeRuntime.requestOperation({
          actionName: "maritime_dispatch_freight",
          actor: maritimeActor,
          input: {
            vesselImo: "IMO9412356",
            voyageNumber: "VOY-2026-EU08",
            originPort: "NLRTM", // Rotterdam
            destinationPort: "SGSIN", // Singapore
            teuCount: 150,
            cargoType: "reefer",
            shipperCompanyId: "tenant-nordic-pharma",
          },
        }),
      ]);

      // Assert Compute Operation Succeeded
      assert.strictEqual(computeOp.state, "verified");
      const computeOut = computeOp.output as any;
      assert.strictEqual(computeOut.totalGpuHours, 192); // 8 GPUs * 24h
      assert.strictEqual(computeOut.totalPriceUsd, 739.2); // 192 * $3.85
      assert.ok(computeOut.leaseSignature);
      assert.strictEqual(computeOut.leaseSignature.length, 128); // 64-byte Ed25519 signature hex

      // Verify Compute Resource Conservation after commitment
      const h100After = computeRuntime.getResource("h100-cluster-alpha")!;
      assertResourceConservation(h100After);
      assert.strictEqual(h100After.totalCapacity, 5000 - 192);
      assert.strictEqual(h100After.availableCapacity, 5000 - 192);

      // Assert Maritime Operation Succeeded
      assert.strictEqual(maritimeOp.state, "verified");
      const maritimeOut = maritimeOp.output as any;
      assert.strictEqual(maritimeOut.teuCount, 150);
      assert.ok(maritimeOut.stowageCoordinates.bay > 0);
      assert.ok(maritimeOut.eblSignature);
      assert.strictEqual(maritimeOut.eblSignature.length, 128);

      // Verify Maritime Resource Conservation after commitment
      const teuAfter = maritimeRuntime.getResource("vessel-atlantic-mercury")!;
      assertResourceConservation(teuAfter);
      assert.strictEqual(teuAfter.totalCapacity, 2500 - 150);
      assert.strictEqual(teuAfter.availableCapacity, 2500 - 150);

      // PROVE CRYPTOGRAPHIC LEDGER ISOLATION:
      // Independent sequence 0 Genesis blocks, independent entry sets
      const computeLedger = computeRuntime.ledger.getEntries();
      const maritimeLedger = maritimeRuntime.ledger.getEntries();

      assert.strictEqual(computeLedger[0].payload.companyId, "tenant-neocloud-compute");
      assert.strictEqual(maritimeLedger[0].payload.companyId, "tenant-oceanic-freight");
      assert.notStrictEqual(computeLedger[0].hash, maritimeLedger[0].hash);

      assert.ok(computeRuntime.ledger.verifyIntegrity().isValid);
      assert.ok(maritimeRuntime.ledger.verifyIntegrity().isValid);
    });

    it("T6-5.2: consumes provisioned resources through configured telemetry on the primary company", async (context) => {
      const previous = process.env.ECONARA_MARITIME_WEBHOOK_SECRET;
      const secret = randomBytes(32).toString("hex");
      process.env.ECONARA_MARITIME_WEBHOOK_SECRET = secret;
      context.after(() => {
        if (previous === undefined) delete process.env.ECONARA_MARITIME_WEBHOOK_SECRET;
        else process.env.ECONARA_MARITIME_WEBHOOK_SECRET = previous;
      });
      const { runtimeService } = await import("../../src/lib/runtime-service");
      const primary = await runtimeService.ready();
      assert.strictEqual(primary, runtimeService.getHostRuntime().getTenant(runtimeService.companyId));
      assert.deepEqual(runtimeService.getResources(), []);
      primary.registerResource({
        id: "telematics-bandwidth", name: "Telemetry bandwidth", type: "capacity", unit: "kbps",
        totalCapacity: 1024, availableCapacity: 1024,
      });
      const packet = JSON.stringify({
        sensorId: "test-sensor", vesselId: "test-vessel",
        fuelBurnKg: 850.2, co2EmittedTons: 2.65,
        coordinates: { lat: 55.12, lon: 4.15 },
      });
      const pending = runtimeService.ingestPayload("starlink-maritime-telematics", packet, {
        "x-signature-sha256": createHmac("sha256", secret).update(packet).digest("hex"),
        "x-timestamp": new Date().toISOString(), "x-packet-nonce": randomUUID(),
      });
      const delay = setTimeout(() => {}, 2_000);
      try {
        const result = await pending;
        assert.equal(result.operationState, "verified");
        assert.equal(result.status, "dispatched");
      } finally {
        clearTimeout(delay);
      }
      assert.strictEqual(runtimeService.getLedgerIntegrity().isValid, true);
    });
  });
});
