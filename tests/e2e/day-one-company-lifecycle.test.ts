import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { runtimeService } from "../../src/lib/runtime-service";
import { assertResourceConservation } from "../helpers/state-helpers";
import { Actor } from "../../src/lib/kernel/types";

describe("E2E: Day-One Company Operational Lifecycle (GEMINI.md Principles)", () => {
  const companyId = "company-helios-microgrid";
  const companyName = "Helios Clean Energy Microgrid Corp";

  it("executes the complete day-one company operational lifecycle from onboarding to cryptographic proof", async () => {
    // ─────────────────────────────────────────────────────────────────────────────
    // 1. Onboard Brand New Sovereign Tenant (Day-One Initialization)
    // ─────────────────────────────────────────────────────────────────────────────
    const tenantRuntime = runtimeService.registerTenant(companyId, {
      name: companyName,
      currencyUnit: "USD",
    });

    assert.equal(tenantRuntime.companyId, companyId);
    assert.ok(tenantRuntime.keyPair.publicKey, "Tenant must possess Ed25519 identity keypair");

    // Verify Genesis block in tenant ledger
    const genesisEntries = tenantRuntime.ledger.getEntries();
    assert.equal(genesisEntries.length, 1);
    assert.equal(genesisEntries[0].sequence, 0);
    assert.equal(genesisEntries[0].payload.companyId, companyId);

    // ─────────────────────────────────────────────────────────────────────────────
    // 2. Establish Dynamic Ontology (The Palantir Principle)
    // ─────────────────────────────────────────────────────────────────────────────
    const mwhUnit = tenantRuntime.ontology.registerUnit({
      symbol: "MWH",
      name: "Megawatt Hours Clean Energy",
      dimension: "energy",
      isFractional: true,
      precision: 3,
    });
    assert.equal(mwhUnit.symbol, "MWH");

    const battUnit = tenantRuntime.ontology.registerUnit({
      symbol: "BATT_CELL",
      name: "Lithium Ferro-Phosphate Battery Cells",
      dimension: "count",
      isFractional: false,
    });
    assert.equal(battUnit.isFractional, false);

    const storageType = tenantRuntime.ontology.registerResourceType({
      type: "grid_battery_storage",
      name: "Grid Battery Energy Storage System (BESS)",
      description: "Utility-scale containerized BESS arrays",
      allowedUnits: ["MWH", "BATT_CELL"],
      defaultUnit: "MWH",
    });
    assert.equal(storageType.type, "grid_battery_storage");

    // ─────────────────────────────────────────────────────────────────────────────
    // 3. Fund Core Resources & Verify Mathematical Conservation Invariants
    // ─────────────────────────────────────────────────────────────────────────────
    // A. Currency Stock
    const cashRes = tenantRuntime.registerDynamicResource({
      id: "res-usd-treasury",
      name: "Operating Cash Treasury",
      type: "currency",
      unit: "USD",
      totalCapacity: 1_000_000,
      availableCapacity: 1_000_000,
      reservedCapacity: 0,
    });
    assertResourceConservation(cashRes);

    // B. Battery Capacity Stock
    const batteryRes = tenantRuntime.registerDynamicResource({
      id: "res-bess-hornsea-01",
      name: "Hornsea BESS Substation Alpha",
      type: "grid_battery_storage",
      unit: "MWH",
      totalCapacity: 5000,
      availableCapacity: 5000,
      reservedCapacity: 0,
    });
    assertResourceConservation(batteryRes);

    // ─────────────────────────────────────────────────────────────────────────────
    // 4. Register Bring-Your-Own-Code (BYOC) Capability Pack
    // ─────────────────────────────────────────────────────────────────────────────
    const dispatchSourceCode = `
module.exports = async function(input, ctx) {
  const mwhRequested = Number(input.mwhRequested) || 100;
  const pricePerMwh = Number(input.pricePerMwh) || 68.50;
  const gridNode = input.gridNode || "NODE-UK-EAST";

  const totalRevenueUsd = Math.round(mwhRequested * pricePerMwh * 100) / 100;

  ctx.setState("dispatch/last_event", {
    mwhRequested,
    totalRevenueUsd,
    gridNode,
    timestamp: new Date().toISOString()
  });

  ctx.recordEvent("grid_power_dispatched", { mwhRequested, totalRevenueUsd });

  ctx.attachEvidence({
    type: "inverter_telematics_receipt",
    frequencyHz: 50.02,
    voltageKv: 132.0,
    mwhDelivered: mwhRequested
  });

  return {
    dispatchId: "DSP-" + Math.floor(Math.random() * 90000 + 10000),
    mwhDelivered: mwhRequested,
    totalRevenueUsd,
    gridNode,
    status: "DELIVERED"
  };
};
`.trim();

    const byocModule = await tenantRuntime.byoc.registerModule({
      name: "Autonomous Grid Power Dispatcher",
      category: "dispatch",
      description: "Dispatches BESS battery storage power onto regional wholesale grid nodes",
      author: "operator:energy-lead",
      sourceCode: dispatchSourceCode,
      actionName: "dispatch_grid_power",
      requiredRoles: ["energy_trader", "grid_operator"],
      minTrustLevel: "medium",
      timeoutMs: 3000,
      footprintKeys: {
        readKeys: ["telematics/substation/temperature", "market/wholesale_price_mwh"],
        writeKeys: ["dispatch/active_schedules", "telematics/inverter_logs"],
      },
      reservationRule: {
        resourceId: "res-bess-hornsea-01",
        amountField: "mwhRequested",
      },
    });

    assert.equal(byocModule.name, "Autonomous Grid Power Dispatcher");
    assert.equal(byocModule.actionName, "dispatch_grid_power");

    // Verify code hash in ledger
    const expectedHash = crypto.createHash("sha256").update(dispatchSourceCode).digest("hex");
    assert.equal(byocModule.codeHash, expectedHash);

    const latestLedgerEntry = tenantRuntime.ledger.getLatestEntry();
    assert.equal(latestLedgerEntry?.type, "BYOC_MODULE_REGISTERED");
    assert.equal(latestLedgerEntry?.payload.codeHash, expectedHash);

    // ─────────────────────────────────────────────────────────────────────────────
    // 5. CapBAC Security Enforcement: Reject Unauthorized Caller
    // ─────────────────────────────────────────────────────────────────────────────
    const unauthorizedActor: Actor = {
      id: "actor-contractor-01",
      type: "human",
      name: "External Maintenance Contractor",
      companyId,
      roles: ["facility_maintenance"],
    };

    const rejectedRecord = await tenantRuntime.byoc.executeModuleAction(
      byocModule.id,
      "dispatch_grid_power",
      unauthorizedActor,
      { mwhRequested: 500, pricePerMwh: 72.0 }
    );

    assert.equal(rejectedRecord.state, "rejected");
    assert.ok(rejectedRecord.error?.includes("Unauthorized") || rejectedRecord.error?.includes("role"));

    // Verify battery capacity was NOT deducted
    const batteryAfterRejection = tenantRuntime.getResource("res-bess-hornsea-01")!;
    assertResourceConservation(batteryAfterRejection);
    assert.equal(batteryAfterRejection.availableCapacity, 5000);

    // ─────────────────────────────────────────────────────────────────────────────
    // 6. Authorized Execution Through 10-State FSM with Two-Phase Reservation
    // ─────────────────────────────────────────────────────────────────────────────
    const authorizedTrader: Actor = {
      id: "trader-01",
      type: "agent",
      name: "Helios Autonomous Algorithmic Trader",
      companyId,
      roles: ["energy_trader"],
    };

    const successfulRecord = await tenantRuntime.byoc.executeModuleAction(
      byocModule.id,
      "dispatch_grid_power",
      authorizedTrader,
      { mwhRequested: 400, pricePerMwh: 75.0, gridNode: "NODE-UK-SOUTH" }
    );

    assert.equal(successfulRecord.state, "verified");
    assert.equal((successfulRecord.output as any).mwhDelivered, 400);
    assert.equal((successfulRecord.output as any).totalRevenueUsd, 30000);
    assert.equal((successfulRecord.output as any).status, "DELIVERED");

    // Verify evidence attached
    assert.equal(successfulRecord.evidence.length, 1);
    assert.equal(successfulRecord.evidence[0].type, "inverter_telematics_receipt");

    // Invariant Conservation Law check after execution
    const batteryAfterDispatch = tenantRuntime.getResource("res-bess-hornsea-01")!;
    assertResourceConservation(batteryAfterDispatch);
    assert.equal(batteryAfterDispatch.totalCapacity, 4600);
    assert.equal(batteryAfterDispatch.availableCapacity, 4600);
    assert.equal(batteryAfterDispatch.reservedCapacity, 0);

    // ─────────────────────────────────────────────────────────────────────────────
    // 7. Human Governance Gate & Separation of Duties (SoD) Adjudication
    // ─────────────────────────────────────────────────────────────────────────────
    // Define high-stakes capability with policy threshold
    tenantRuntime.registerAction({
      name: "disburse_dividend_capital",
      version: "1.0.0",
      description: "Disburses shareholder capital requiring board approval",
      schema: { parse: (x: any) => x } as any,
      policy: {
        whoMayRequest: {
          requiredRoles: ["treasury_manager"],
          maxAutonomousAmount: 50000, // Over 50k requires human board gate
        },
        requiresHumanApproval: (inp: any) => Number(inp.amountUsd) > 50000,
      },
      reservation: (inp: any) => ({ resourceId: "res-usd-treasury", amount: inp.amountUsd }),
      execute: async (inp, ctx) => ({ disbursedUsd: inp.amountUsd, status: "DISBURSED" }),
    });

    const treasuryRequester: Actor = {
      id: "actor-treasury-lead",
      type: "human",
      name: "Marcus Aurelius (Treasury Lead)",
      companyId,
      roles: ["treasury_manager"],
    };

    const pendingGateRecord = await tenantRuntime.requestOperation({
      actionName: "disburse_dividend_capital",
      actor: treasuryRequester,
      input: { amountUsd: 150000 },
      idempotencyKey: "gate-op-001",
    });

    assert.equal(pendingGateRecord.state, "pending_approval");

    // Verify Separation of Duties: Requester CANNOT approve their own request
    await assert.rejects(
      async () => {
        await tenantRuntime.approveOperation(pendingGateRecord.id, treasuryRequester);
      },
      (err: any) => {
        assert.ok(err.message.includes("Separation of Duties") || err.message.includes("cannot approve"));
        return true;
      }
    );

    // Independent Board Director approves
    const boardDirector: Actor = {
      id: "actor-board-director",
      type: "human",
      name: "Eleanor Vance (Executive Board Director)",
      companyId,
      roles: ["board_member", "finance_director"],
    };

    const approvedRecord = await tenantRuntime.approveOperation(pendingGateRecord.id, boardDirector);
    assert.equal(approvedRecord.state, "verified");
    assert.equal((approvedRecord.output as any).disbursedUsd, 150000);

    // Conservation check on treasury cash: 1,000,000 - 150,000 = 850,000
    const cashFinal = tenantRuntime.getResource("res-usd-treasury")!;
    assertResourceConservation(cashFinal);
    assert.equal(cashFinal.totalCapacity, 850000);
    assert.equal(cashFinal.availableCapacity, 850000);

    // ─────────────────────────────────────────────────────────────────────────────
    // 8. Cryptographic Proofs & Append-Only Ledger Integrity
    // ─────────────────────────────────────────────────────────────────────────────
    const ledgerIntegrity = tenantRuntime.ledger.verifyIntegrity();
    assert.equal(ledgerIntegrity.isValid, true, "Tenant ledger must have mathematically verified hash-chain");
    assert.equal(ledgerIntegrity.corruptedIndex, undefined);
    assert.ok(tenantRuntime.ledger.getEntries().length >= 8);

    // ─────────────────────────────────────────────────────────────────────────────
    // 9. Executive Vital Signs Snapshot
    // ─────────────────────────────────────────────────────────────────────────────
    const vitals = await tenantRuntime.analytics.getExecutiveVitalSigns(companyId);
    assert.equal(vitals.companyId, companyId);
    assert.ok(vitals.resourceHealth.totalResources >= 2);
    assert.equal(vitals.resourceHealth.criticalReserveCount, 0);
    assert.ok(vitals.timestamp);
  });
});
