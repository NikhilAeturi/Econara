import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import * as os from "node:os";
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  FileWALStorageAdapter,
  InMemoryStorageAdapter,
  RehydrationEngine,
  ManagedCompanyRuntime,
  EnterpriseHostRuntime,
  CryptographicLedger,
  LedgerEntry,
} from "../../src/lib/kernel";
import { AIComputeCapabilityProvider } from "../fixtures/kernel/ai-compute-pack";

describe("Step 2: Durable Persistence & Write-Ahead Log (WAL) Rehydration", () => {
  // Helper to make a clean temporary directory
  const makeTempDir = async (prefix: string = "econara-wal-test"): Promise<string> => {
    const dir = path.join(os.tmpdir(), `${prefix}-${randomUUID()}`);
    await fs.mkdir(dir, { recursive: true });
    return dir;
  };

  // ── 1. FileWALStorageAdapter Framing & Durability ──
  describe("FileWALStorageAdapter Binary Framing", () => {
    it("creates WAL file with valid magic header and appends framed blocks", async () => {
      const storageDir = await makeTempDir();
      const adapter = new FileWALStorageAdapter({ storageDir, syncMode: "fsync" });

      await adapter.init();

      const ledger = new CryptographicLedger({
        genesisPayload: { message: "Genesis Block", companyId: "test-co" },
      });

      const genesis = ledger.getLatestEntry();
      await adapter.appendBlock(genesis);

      const opEntry = ledger.append("RESOURCE_REGISTERED", {
        resource: {
          id: "gpu-h100",
          name: "H100 GPU Hours",
          type: "compute",
          unit: "hours",
          totalCapacity: 1000,
          availableCapacity: 1000,
          reservedCapacity: 0,
        },
      });
      await adapter.appendBlock(opEntry);

      await adapter.flush();
      await adapter.close();

      // Verify file exists on disk and is non-empty
      const walPath = path.join(storageDir, "ledger.wal");
      const stat = await fs.stat(walPath);
      assert.ok(stat.size > 20, "WAL file should be larger than magic header");

      // Re-open adapter and read blocks
      const reader = new FileWALStorageAdapter({ storageDir });
      await reader.init();
      const readBlocks = await reader.readBlocks();
      await reader.close();

      assert.equal(readBlocks.length, 2, "Should have read exactly 2 blocks");
      assert.equal(readBlocks[0].sequence, 0);
      assert.equal(readBlocks[0].type, "GENESIS");
      assert.equal(readBlocks[1].sequence, 1);
      assert.equal(readBlocks[1].type, "RESOURCE_REGISTERED");
      assert.equal(readBlocks[1].hash, opEntry.hash);

      await fs.rm(storageDir, { recursive: true, force: true });
    });

    it("detects and auto-recovers from torn / incomplete writes at EOF", async () => {
      const storageDir = await makeTempDir();
      const adapter = new FileWALStorageAdapter({ storageDir, syncMode: "fsync" });
      await adapter.init();

      const ledger = new CryptographicLedger();
      const genesis = ledger.getLatestEntry();
      await adapter.appendBlock(genesis);

      const block1 = ledger.append("BLOCK_ONE", { data: 1 });
      await adapter.appendBlock(block1);
      const block2 = ledger.append("BLOCK_TWO", { data: 2 });
      await adapter.appendBlock(block2);
      await adapter.close();

      // Corrupt file by appending truncated garbage bytes to simulate a hard power cut mid-write
      const walPath = path.join(storageDir, "ledger.wal");
      const validSize = (await fs.stat(walPath)).size;
      const corruptedBytes = Buffer.from([0xaa, 0x55, 0xaa, 0x55, 0x00, 0x00, 0x04]); // partial frame header
      await fs.appendFile(walPath, corruptedBytes);

      const corruptedSize = (await fs.stat(walPath)).size;
      assert.ok(corruptedSize > validSize, "File size should include corrupt trailing bytes");

      // Reader should read valid blocks and automatically truncate corrupted bytes
      const reader = new FileWALStorageAdapter({ storageDir });
      await reader.init();
      const recoveredBlocks = await reader.readBlocks();
      await reader.close();

      assert.equal(recoveredBlocks.length, 3, "Should have recovered all 3 valid blocks");
      assert.equal(recoveredBlocks[2].type, "BLOCK_TWO");

      // Verify file was truncated back to valid size
      const recoveredSize = (await fs.stat(walPath)).size;
      assert.equal(recoveredSize, validSize, "WAL file should have been cleanly truncated to last valid frame");

      await fs.rm(storageDir, { recursive: true, force: true });
    });

    it("atomically writes and restores state snapshots", async () => {
      const storageDir = await makeTempDir();
      const adapter = new FileWALStorageAdapter({ storageDir });
      await adapter.init();

      const snapshot = {
        snapshotId: "snap-001",
        companyId: "corp-alpha",
        timestamp: new Date().toISOString(),
        resources: {
          "usd-reserve": {
            id: "usd-reserve",
            companyId: "corp-alpha",
            name: "USD Reserve",
            type: "currency" as const,
            unit: "USD",
            totalCapacity: 500000,
            availableCapacity: 450000,
            reservedCapacity: 50000,
            updatedAt: new Date().toISOString(),
          },
        },
        reservations: {},
        state: { "metadata/tier": "enterprise" },
        versions: { "resources/usd-reserve": 3 },
      };

      await adapter.writeSnapshot(snapshot);
      const readSnap = await adapter.readLatestSnapshot();
      await adapter.close();

      assert.ok(readSnap, "Snapshot should exist");
      assert.equal(readSnap.snapshotId, "snap-001");
      assert.equal(readSnap.resources["usd-reserve"].availableCapacity, 450000);
      assert.equal(readSnap.versions["resources/usd-reserve"], 3);

      await fs.rm(storageDir, { recursive: true, force: true });
    });
  });

  // ── 2. Rehydration Engine Deterministic State Recovery ──
  describe("RehydrationEngine State Reconstruction", () => {
    it("reconstructs resources and enforces conservation laws during rehydration", async () => {
      const runtime = new ManagedCompanyRuntime("tenant-rehydrate-test");

      // Use authentic CryptographicLedger to produce valid hash chains
      const sourceLedger = new CryptographicLedger({
        genesisPayload: { message: "Econara Genesis", companyId: "tenant-rehydrate-test" },
      });

      sourceLedger.append("RESOURCE_REGISTERED", {
        resource: {
          id: "mwh-power",
          name: "Renewable Power Reserve",
          type: "capacity",
          unit: "MWh",
          totalCapacity: 5000,
          availableCapacity: 5000,
          reservedCapacity: 0,
          companyId: "tenant-rehydrate-test",
        },
      });

      sourceLedger.append("RESOURCE_RESERVED", {
        resourceId: "mwh-power",
        amount: 800,
        operationId: "op-grid-dispatch-01",
        reservationId: "resv-001",
      });

      sourceLedger.append("OPERATION_SETTLED", {
        operationId: "op-grid-dispatch-01",
        reservationId: "resv-001",
        result: { status: "grid_dispatched", mwhDelivered: 800 },
      });

      const blocks = Array.from(sourceLedger.getEntries());

      // Rehydrate into runtime
      const result = await RehydrationEngine.rehydrate(runtime, blocks);

      assert.equal(result.blocksReplayed, 4);
      assert.equal(result.resourcesRehydrated, 1);
      assert.equal(result.activeReservations, 0, "Reservation was committed, so active reservations should be 0");
      assert.equal(result.invariantVerified, true);

      // Verify resource numbers in World Model
      const powerRes = runtime.getResource("mwh-power");
      assert.ok(powerRes, "mwh-power should exist in rehydrated World Model");
      assert.equal(powerRes.totalCapacity, 4200, "5000 - 800 committed = 4200");
      assert.equal(powerRes.availableCapacity, 4200);
      assert.equal(powerRes.reservedCapacity, 0);

      // Strict conservation invariant check: C_tot = C_avail + C_res
      assert.equal(powerRes.totalCapacity, powerRes.availableCapacity + powerRes.reservedCapacity);
    });

    it("reconstructs in-flight locked reservations across process crashes", async () => {
      const runtime = new ManagedCompanyRuntime("tenant-crash-test");

      const sourceLedger = new CryptographicLedger({
        genesisPayload: { message: "Genesis", companyId: "tenant-crash-test" },
      });

      sourceLedger.append("RESOURCE_REGISTERED", {
        resource: {
          id: "container-slots",
          name: "Vessel TEU Slots",
          type: "capacity",
          unit: "TEU",
          totalCapacity: 2000,
          availableCapacity: 2000,
          reservedCapacity: 0,
          companyId: "tenant-crash-test",
        },
      });

      sourceLedger.append("OPERATION_PROPOSED", {
        opId: "op-cargo-reserve-001",
        actionName: "freight_booking",
        actor: { id: "agent-freight", type: "agent", name: "Freight Agent", companyId: "tenant-crash-test", roles: ["carrier"] },
        input: { slots: 400 },
        idempotencyKey: "idem-cargo-001",
      });

      sourceLedger.append("RESOURCE_RESERVED", {
        resourceId: "container-slots",
        amount: 400,
        operationId: "op-cargo-reserve-001",
        reservationId: "resv-active-001",
      });

      const blocks = Array.from(sourceLedger.getEntries());

      // Rehydrate
      const result = await RehydrationEngine.rehydrate(runtime, blocks);

      assert.equal(result.blocksReplayed, 4);
      assert.equal(result.activeReservations, 1, "Should hold 1 active locked reservation");

      // Verify active reservation exists with exact state
      const resv = runtime.worldModel.getReservation("resv-active-001");
      assert.ok(resv, "Active reservation must be recovered");
      assert.equal(resv.status, "locked");
      assert.equal(resv.amount, 400);

      // Verify capacity balance: total = 2000, available = 1600, reserved = 400
      const res = runtime.getResource("container-slots");
      assert.ok(res);
      assert.equal(res.totalCapacity, 2000);
      assert.equal(res.availableCapacity, 1600);
      assert.equal(res.reservedCapacity, 400);
      assert.equal(res.totalCapacity, res.availableCapacity + res.reservedCapacity);

      // Now resume operations after recovery: commit the reservation
      runtime.worldModel.commitReservation("resv-active-001");

      const committedRes = runtime.getResource("container-slots")!;
      assert.equal(committedRes.totalCapacity, 1600);
      assert.equal(committedRes.availableCapacity, 1600);
      assert.equal(committedRes.reservedCapacity, 0);
      assert.equal(committedRes.totalCapacity, committedRes.availableCapacity + committedRes.reservedCapacity);
    });
  });

  // ── 3. Full Crash Resilience with ManagedCompanyRuntime and FileWAL ──
  describe("End-to-End Hard Crash Resilience", () => {
    it("persists dynamic capability executions to disk and fully recovers on hard reboot", async () => {
      const storageDir = await makeTempDir("econara-crash-sim");

      // ── PHASE 1: Runtime boots, registers resources, and executes operations ──
      const runtime1 = new ManagedCompanyRuntime("enterprise-durability-test", {
        storageDir,
      });

      // Register AI Compute capability pack (which mounts ontology & default cluster resource)
      await runtime1.registerCapabilityPack(new AIComputeCapabilityProvider());

      // Verify compute resource is present from capability pack
      const clusterRes = runtime1.getResource("h100-cluster-alpha")!;
      assert.ok(clusterRes);
      assert.equal(clusterRes.availableCapacity, 5000);
      assert.equal(clusterRes.unit, "GPU_HR");

      // Execute autonomous compute reservation capability
      const caller: any = {
        id: "ai-compute-broker",
        type: "agent",
        name: "Autonomous Compute Broker",
        companyId: "enterprise-durability-test",
        roles: ["compute_sales_agent", "system"],
      };

      const record1 = await runtime1.executeOperation(
        "compute_reserve_cluster",
        caller,
        {
          clusterId: "cluster-alpha-01",
          gpuCount: 8,
          durationHours: 25, // 8 * 25 = 200 GPU_HR
          workloadProfile: "training",
          customerTenantId: "buyer-ai-lab",
        },
        "idem-lease-001"
      );

      assert.equal(record1.state, "verified");

      // Verify capacity immediately after execution: 5000 - 200 committed = 4800
      const resAfterLease = runtime1.getResource("h100-cluster-alpha")!;
      assert.equal(resAfterLease.availableCapacity, 4800);
      assert.equal(resAfterLease.totalCapacity, 4800);
      assert.equal(resAfterLease.reservedCapacity, 0);

      // Now create an active in-flight reservation
      const activeResv = runtime1.reserveResource(
        "h100-cluster-alpha",
        150,
        "op-pending-job-42",
        "resv-pending-42"
      );
      assert.equal(activeResv.status, "locked");

      const resWithReservation = runtime1.getResource("h100-cluster-alpha")!;
      assert.equal(resWithReservation.availableCapacity, 4650);
      assert.equal(resWithReservation.reservedCapacity, 150);
      assert.equal(resWithReservation.totalCapacity, 4800);

      // ── PHASE 2: Hard Crash Simulation (Abrupt process shutdown) ──
      // Close file handle cleanly to simulate OS closing file descriptors on crash
      await runtime1.close();

      // ── PHASE 3: Reboot from Disk Storage ──
      const runtime2 = new ManagedCompanyRuntime("enterprise-durability-test", {
        storageDir,
      });

      // Rehydrate state from WAL
      const rehydration = await runtime2.rehydrateFromStorage();

      assert.ok(rehydration.blocksReplayed >= 4, "Should have replayed at least 4 blocks");
      assert.equal(rehydration.invariantVerified, true);
      assert.equal(rehydration.activeReservations, 1, "Should have recovered 1 active locked reservation");

      // Verify World Model restored exactly
      const recoveredCluster = runtime2.getResource("h100-cluster-alpha");
      assert.ok(recoveredCluster, "Dynamic resource must exist after rehydration");
      assert.equal(recoveredCluster.totalCapacity, 4800);
      assert.equal(recoveredCluster.availableCapacity, 4650);
      assert.equal(recoveredCluster.reservedCapacity, 150);

      // Mathematical conservation invariant holds
      assert.equal(
        recoveredCluster.totalCapacity,
        recoveredCluster.availableCapacity + recoveredCluster.reservedCapacity
      );

      // Verify the in-flight reservation is active and can be completed
      const recoveredResv = runtime2.worldModel.getReservation("resv-pending-42");
      assert.ok(recoveredResv);
      assert.equal(recoveredResv.status, "locked");
      assert.equal(recoveredResv.amount, 150);

      // Commit the reservation in the new runtime process
      runtime2.worldModel.commitReservation("resv-pending-42");
      const postCommitCluster = runtime2.getResource("h100-cluster-alpha")!;
      assert.equal(postCommitCluster.totalCapacity, 4650);
      assert.equal(postCommitCluster.availableCapacity, 4650);
      assert.equal(postCommitCluster.reservedCapacity, 0);

      await runtime2.close();
      await fs.rm(storageDir, { recursive: true, force: true });
    });

    it("isolates persistent WAL logs across multiple tenants in EnterpriseHostRuntime", async () => {
      const baseStorageDir = await makeTempDir("econara-multitenant-wal");

      const host1 = new EnterpriseHostRuntime({ baseStorageDir });

      const tenantA = host1.registerTenant("company-compute", { name: "Compute Corp" });
      const tenantB = host1.registerTenant("company-freight", { name: "Freight Global" });

      tenantA.registerResource({
        id: "vcpus",
        name: "Virtual CPUs",
        type: "compute",
        unit: "vCPU",
        totalCapacity: 10000,
        availableCapacity: 10000,
      });

      tenantB.registerResource({
        id: "tanker-fuel",
        name: "VLSFO Marine Fuel",
        type: "capacity",
        unit: "metric_tons",
        totalCapacity: 50000,
        availableCapacity: 50000,
      });

      // Flush and close all storage handles
      await host1.close();

      // Verify separate WAL files exist for each tenant
      const walA = path.join(baseStorageDir, "company-compute", "ledger.wal");
      const walB = path.join(baseStorageDir, "company-freight", "ledger.wal");

      assert.ok((await fs.stat(walA)).size > 0, "Tenant A should have independent WAL file");
      assert.ok((await fs.stat(walB)).size > 0, "Tenant B should have independent WAL file");

      // Reboot host and rehydrate both tenants
      const host2 = new EnterpriseHostRuntime({ baseStorageDir });
      const rehydratedA = host2.registerTenant("company-compute", { name: "Compute Corp" });
      const rehydratedB = host2.registerTenant("company-freight", { name: "Freight Global" });

      await rehydratedA.rehydrateFromStorage();
      await rehydratedB.rehydrateFromStorage();

      assert.ok(rehydratedA.getResource("vcpus"), "Tenant A must recover vcpus");
      assert.equal(rehydratedA.getResource("tanker-fuel"), undefined, "Tenant A must NOT have Tenant B resources");

      assert.ok(rehydratedB.getResource("tanker-fuel"), "Tenant B must recover tanker-fuel");
      assert.equal(rehydratedB.getResource("vcpus"), undefined, "Tenant B must NOT have Tenant A resources");

      await host2.close();
      await fs.rm(baseStorageDir, { recursive: true, force: true });
    });
  });
});
