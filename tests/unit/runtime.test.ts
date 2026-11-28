import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  CONSERVATION_EPSILON,
  validateResourceConservation,
  assertResourceConservation,
  checkResourceConservation,
  validateSettlementIntegrity,
  ResourceCapacities,
} from "../../src/lib/runtime/invariants";

import {
  StateFootprintTracker,
  checkFootprintDisjoint,
  assertFootprintDisjoint,
  extractKeys,
} from "../../src/lib/runtime/state-footprint";

import { WorldModel } from "../../src/lib/runtime/world-model";
import { CapabilityRegistry } from "../../src/lib/runtime/capability-registry";
import { GovernanceEngine } from "../../src/lib/runtime/governance";
import {
  ManagedCompanyRuntime,
  ActionRuntime,
  CompanyActionRuntime,
} from "../../src/lib/runtime/action-runtime";

import {
  CompanyGateway,
  InvalidSignatureError,
  UnknownCompanyError,
  NetworkPartitionError,
} from "../../src/lib/runtime/gateway";

import {
  Actor,
  OperationContract,
  CapabilityContract,
} from "../../src/lib/kernel/types";
import {
  InvariantViolationError,
  FootprintConflictError,
  InvalidStateTransitionError,
  UnauthorizedError,
  ResourceExhaustedError,
  BOCValidationError,
  IdempotencyConflictError,
} from "../../src/lib/kernel/errors";
import { generateKeyPair, signPayload, hashCanonical } from "../../src/lib/crypto";

// ─────────────────────────────────────────────────────────────────────────────
// 1. INVARIANTS SUBSYSTEM
// ─────────────────────────────────────────────────────────────────────────────
describe("Runtime Subsystems: Invariants (src/lib/runtime/invariants.ts)", () => {
  it("validates well-formed resource conservation (C_tot = C_avail + C_res)", () => {
    const res: ResourceCapacities = {
      totalCapacity: 1000,
      availableCapacity: 750,
      reservedCapacity: 250,
    };
    assert.doesNotThrow(() => validateResourceConservation(res, "res-1"));
    assert.doesNotThrow(() => assertResourceConservation(res, "res-1"));

    const check = checkResourceConservation(res);
    assert.strictEqual(check.isValid, true);
  });

  it("handles floating-point arithmetic within epsilon (1e-9)", () => {
    // 0.1 + 0.2 = 0.30000000000000004 in IEEE 754
    const resWithinEpsilon: ResourceCapacities = {
      totalCapacity: 0.3,
      availableCapacity: 0.1,
      reservedCapacity: 0.2,
    };
    assert.doesNotThrow(() => validateResourceConservation(resWithinEpsilon));

    // Exceeding epsilon must throw InvariantViolationError
    const resOverEpsilon: ResourceCapacities = {
      totalCapacity: 100.0,
      availableCapacity: 60.0,
      reservedCapacity: 40.00001, // diff = 0.00001 > 1e-9
    };
    assert.throws(
      () => validateResourceConservation(resOverEpsilon),
      (err: any) =>
        err instanceof InvariantViolationError &&
        /Resource conservation invariant violated/.test(err.message)
    );
  });

  it("rejects non-finite values (NaN, Infinity, strings)", () => {
    const nanRes: any = {
      totalCapacity: NaN,
      availableCapacity: 50,
      reservedCapacity: 50,
    };
    assert.throws(
      () => validateResourceConservation(nanRes),
      /capacities must be a finite number/
    );

    const infRes: any = {
      totalCapacity: Infinity,
      availableCapacity: 100,
      reservedCapacity: 0,
    };
    assert.throws(
      () => validateResourceConservation(infRes),
      /capacities must be a finite number/
    );

    const strRes: any = {
      totalCapacity: "100",
      availableCapacity: 50,
      reservedCapacity: 50,
    };
    assert.throws(
      () => validateResourceConservation(strRes),
      /capacities must be a finite number/
    );
  });

  it("rejects negative capacities", () => {
    const negTotal: ResourceCapacities = {
      totalCapacity: -10,
      availableCapacity: -5,
      reservedCapacity: -5,
    };
    assert.throws(
      () => validateResourceConservation(negTotal),
      /capacities must be non-negative/
    );

    const negAvail: ResourceCapacities = {
      totalCapacity: 50,
      availableCapacity: -10,
      reservedCapacity: 60,
    };
    assert.throws(
      () => validateResourceConservation(negAvail),
      /capacities must be non-negative/
    );
  });

  it("validates boundary zero-capacity and fully exhausted resources", () => {
    const zeroRes: ResourceCapacities = {
      totalCapacity: 0,
      availableCapacity: 0,
      reservedCapacity: 0,
    };
    assert.doesNotThrow(() => validateResourceConservation(zeroRes));

    const exhaustedRes: ResourceCapacities = {
      totalCapacity: 500,
      availableCapacity: 0,
      reservedCapacity: 500,
    };
    assert.doesNotThrow(() => validateResourceConservation(exhaustedRes));
  });

  it("validates settlement integrity across reserve, commit, and release transitions", () => {
    const before: ResourceCapacities = {
      totalCapacity: 1000,
      availableCapacity: 1000,
      reservedCapacity: 0,
    };

    // 1. Reserve 300
    const afterReserve: ResourceCapacities = {
      totalCapacity: 1000,
      availableCapacity: 700,
      reservedCapacity: 300,
    };
    assert.doesNotThrow(() =>
      validateSettlementIntegrity({
        operationType: "reserve",
        amount: 300,
        before,
        after: afterReserve,
      })
    );

    // 2. Commit 300 permanently
    const afterCommit: ResourceCapacities = {
      totalCapacity: 700,
      availableCapacity: 700,
      reservedCapacity: 0,
    };
    assert.doesNotThrow(() =>
      validateSettlementIntegrity({
        operationType: "commit",
        amount: 300,
        before: afterReserve,
        after: afterCommit,
      })
    );

    // 3. Release 300 back to available
    assert.doesNotThrow(() =>
      validateSettlementIntegrity({
        operationType: "release",
        amount: 300,
        before: afterReserve,
        after: before,
      })
    );

    // 4. Invalid settlement transition throws InvariantViolationError
    const corruptAfter: ResourceCapacities = {
      totalCapacity: 1000,
      availableCapacity: 800, // Should be 700
      reservedCapacity: 200,
    };
    assert.throws(
      () =>
        validateSettlementIntegrity({
          operationType: "reserve",
          amount: 300,
          before,
          after: corruptAfter,
        }),
      /Settlement integrity violation/
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. STATE FOOTPRINT & OCC SUBSYSTEM
// ─────────────────────────────────────────────────────────────────────────────
describe("Runtime Subsystems: State Footprint & OCC (src/lib/runtime/state-footprint.ts)", () => {
  it("normalizes diverse footprint formats (readKeys/writeKeys and readSet/writeSet)", () => {
    const fp1 = {
      readKeys: ["account/alice", "balance"],
      writeKeys: ["account/bob"],
    };
    const extracted1 = extractKeys(fp1);
    assert.deepStrictEqual(extracted1.readKeys, ["account/alice", "balance"]);
    assert.deepStrictEqual(extracted1.writeKeys, ["account/bob"]);

    const fp2 = {
      readSet: [{ key: "ledger/entry", version: 1 }],
      writeSet: ["ledger/head"],
    };
    const extracted2 = extractKeys(fp2 as any);
    assert.deepStrictEqual(extracted2.readKeys, ["ledger/entry"]);
    assert.deepStrictEqual(extracted2.writeKeys, ["ledger/head"]);
  });

  it("allows disjoint footprints and concurrent read-read access", () => {
    const fpA = { readKeys: ["user/1"], writeKeys: ["order/1"] };
    const fpB = { readKeys: ["user/2"], writeKeys: ["order/2"] };
    const res1 = checkFootprintDisjoint(fpA, fpB);
    assert.strictEqual(res1.isDisjoint, true);
    assert.strictEqual(res1.conflicts.length, 0);
    assert.doesNotThrow(() => assertFootprintDisjoint(fpA, fpB));

    // Read-Read overlap is explicitly conflict-free
    const fpReader1 = { readKeys: ["config/global", "prices/usd"], writeKeys: [] };
    const fpReader2 = { readKeys: ["config/global", "rates/eur"], writeKeys: [] };
    const res2 = checkFootprintDisjoint(fpReader1, fpReader2);
    assert.strictEqual(res2.isDisjoint, true);
    assert.doesNotThrow(() => assertFootprintDisjoint(fpReader1, fpReader2));
  });

  it("detects RAW, WAW, and WAR hazards per arXiv:2610.03140", () => {
    // RAW Hazard: A writes 'stock/item_42', B reads 'stock/item_42'
    const fpWriteA = { readKeys: [], writeKeys: ["stock/item_42"] };
    const fpReadB = { readKeys: ["stock/item_42"], writeKeys: [] };
    const rawCheck = checkFootprintDisjoint(fpWriteA, fpReadB);
    assert.strictEqual(rawCheck.isDisjoint, false);
    assert.deepStrictEqual(rawCheck.conflicts, ["stock/item_42"]);

    assert.throws(
      () => assertFootprintDisjoint(fpWriteA, fpReadB),
      (err: any) =>
        err instanceof FootprintConflictError &&
        /State footprint conflict detected/.test(err.message)
    );

    // WAW Hazard: Both write 'stock/item_42'
    const fpWriteB = { readKeys: [], writeKeys: ["stock/item_42", "logs/w"] };
    const wawCheck = checkFootprintDisjoint(fpWriteA, fpWriteB);
    assert.strictEqual(wawCheck.isDisjoint, false);
    assert.ok(wawCheck.conflicts.includes("stock/item_42"));

    // WAR Hazard: B writes 'user/profile', A reads 'user/profile'
    const fpReadA = { readKeys: ["user/profile"], writeKeys: [] };
    const fpWriteB2 = { readKeys: [], writeKeys: ["user/profile"] };
    const warCheck = checkFootprintDisjoint(fpReadA, fpWriteB2);
    assert.strictEqual(warCheck.isDisjoint, false);
    assert.deepStrictEqual(warCheck.conflicts, ["user/profile"]);
  });

  it("records operations, generates immutable footprints, and validates OCC versions", () => {
    const tracker = new StateFootprintTracker();
    const opId = "tx-100";

    tracker.beginOperation(opId);
    tracker.recordRead(opId, "account/1", 1);
    tracker.recordWrite(opId, "account/1", {
      before: { balance: 100 },
      after: { balance: 80 },
    });
    // Subsequent write preserves original 'before' value
    tracker.recordWrite(opId, "account/1", {
      before: { balance: 80 },
      after: { balance: 50 },
    });

    const footprint = tracker.completeOperation(opId);
    assert.strictEqual(footprint.operationId, opId);
    assert.ok(Object.isFrozen(footprint));
    assert.strictEqual(footprint.writeSet.length, 1);
    assert.deepStrictEqual(footprint.deltas["account/1"], {
      before: { balance: 100 },
      after: { balance: 50 },
    });

    // Validate OCC with matching version (valid)
    const validOCC = tracker.validateOCC(footprint, (k) => 1);
    assert.strictEqual(validOCC.isValid, true);
    assert.strictEqual(validOCC.staleKeys.length, 0);

    // Validate OCC with stale version (conflict)
    const staleOCC = tracker.validateOCC(footprint, (k) => 2);
    assert.strictEqual(staleOCC.isValid, false);
    assert.deepStrictEqual(staleOCC.staleKeys, ["account/1"]);

    // Test Delta Rollback
    const stateMap = new Map<string, any>([["account/1", { balance: 50 }]]);
    tracker.rollbackDeltas(footprint, (k, val) => stateMap.set(k, val));
    assert.deepStrictEqual(stateMap.get("account/1"), { balance: 100 });
  });

  it("detects RAW, WAW, and WAR conflicts between two active in-flight operations", () => {
    const tracker = new StateFootprintTracker();
    const opA = "op-active-A";
    const opB = "op-active-B";
    const opDisjoint = "op-active-disjoint";

    tracker.beginOperation(opA);
    tracker.recordWrite(opA, "inventory/sku-100", { before: 10, after: 9 });

    tracker.beginOperation(opB);
    tracker.recordRead(opB, "inventory/sku-100", 1); // RAW hazard

    // Both are active operations in activeOperations map (Map/Set representations)
    assert.strictEqual(tracker.detectConflict(opA, opB), true);
    assert.strictEqual(tracker.detectConflict(opB, opA), true);

    tracker.beginOperation(opDisjoint);
    tracker.recordWrite(opDisjoint, "inventory/sku-200", { before: 5, after: 4 });
    assert.strictEqual(tracker.detectConflict(opA, opDisjoint), false);
    assert.strictEqual(tracker.detectConflict(opB, opDisjoint), false);

    // WAW hazard between active operations
    const opWAW = "op-active-waw";
    tracker.beginOperation(opWAW);
    tracker.recordWrite(opWAW, "inventory/sku-100", { before: 9, after: 8 });
    assert.strictEqual(tracker.detectConflict(opA, opWAW), true);

    // WAR hazard between active operations
    const opReader = "op-active-reader";
    const opWriter = "op-active-writer";
    tracker.beginOperation(opReader);
    tracker.recordRead(opReader, "user/session-1", 1);
    tracker.beginOperation(opWriter);
    tracker.recordWrite(opWriter, "user/session-1", { before: "old", after: "new" });
    assert.strictEqual(tracker.detectConflict(opReader, opWriter), true);
    assert.strictEqual(tracker.detectConflict(opWriter, opReader), true);
  });

  it("detects RAW, WAW, and WAR conflicts between an active and a committed operation", () => {
    const tracker = new StateFootprintTracker();
    const opCommitted = "op-committed-1";
    const opActiveConflicting = "op-active-2";
    const opActiveDisjoint = "op-active-3";

    tracker.beginOperation(opCommitted);
    tracker.recordWrite(opCommitted, "balances/acct-42", { before: 100, after: 75 });
    tracker.completeOperation(opCommitted); // Now in committedFootprints

    tracker.beginOperation(opActiveConflicting);
    tracker.recordRead(opActiveConflicting, "balances/acct-42", 1); // In activeOperations

    // Conflict between committed and active (both directions)
    assert.strictEqual(tracker.detectConflict(opCommitted, opActiveConflicting), true);
    assert.strictEqual(tracker.detectConflict(opActiveConflicting, opCommitted), true);

    tracker.beginOperation(opActiveDisjoint);
    tracker.recordRead(opActiveDisjoint, "balances/acct-99", 1);
    assert.strictEqual(tracker.detectConflict(opCommitted, opActiveDisjoint), false);
    assert.strictEqual(tracker.detectConflict(opActiveDisjoint, opCommitted), false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. WORLD MODEL SUBSYSTEM
// ─────────────────────────────────────────────────────────────────────────────
describe("Runtime Subsystems: World Model (src/lib/runtime/world-model.ts)", () => {
  it("registers resources and retrieves stock copies safely", () => {
    const wm = new WorldModel("company-corp");
    const res = wm.registerResource({
      id: "eur_cash",
      name: "Euro Treasury",
      type: "currency",
      unit: "EUR",
      totalCapacity: 50000,
      availableCapacity: 50000,
    });

    assert.strictEqual(res.id, "eur_cash");
    assert.strictEqual(res.reservedCapacity, 0);
    assert.strictEqual(res.companyId, "company-corp");

    const fetched = wm.getResource("eur_cash");
    assert.deepStrictEqual(fetched, res);

    // Modifying fetched copy does not mutate internal world model
    if (fetched) fetched.totalCapacity = 999999;
    assert.strictEqual(wm.getResource("eur_cash")?.totalCapacity, 50000);

    // Duplicate registration is rejected
    assert.throws(() =>
      wm.registerResource({
        id: "eur_cash",
        name: "Duplicate",
        type: "currency",
        unit: "EUR",
        totalCapacity: 100,
        availableCapacity: 100,
      })
    );
  });

  it("executes two-phase reservation lifecycle (reserve -> commit / release)", () => {
    const wm = new WorldModel("company-corp");
    wm.registerResource({
      id: "compute_units",
      name: "GPU Node Hours",
      type: "compute",
      unit: "HOURS",
      totalCapacity: 100,
      availableCapacity: 100,
    });

    // Phase 1: Reserve 30 units
    const reservation = wm.reserve("compute_units", 30, "op-101");
    assert.strictEqual(reservation.amount, 30);
    assert.strictEqual(reservation.status, "locked");

    const afterReserve = wm.getResource("compute_units")!;
    assert.strictEqual(afterReserve.availableCapacity, 70);
    assert.strictEqual(afterReserve.reservedCapacity, 30);
    assert.strictEqual(afterReserve.totalCapacity, 100);

    // Phase 2a: Commit reservation permanently
    wm.commitReservation(reservation.id);
    const afterCommit = wm.getResource("compute_units")!;
    assert.strictEqual(afterCommit.totalCapacity, 70);
    assert.strictEqual(afterCommit.reservedCapacity, 0);
    assert.strictEqual(afterCommit.availableCapacity, 70);

    // Phase 2b: Reserve 20 and release
    const res2 = wm.reserve("compute_units", 20, "op-102");
    assert.strictEqual(wm.getResource("compute_units")!.availableCapacity, 50);
    assert.strictEqual(wm.getResource("compute_units")!.reservedCapacity, 20);

    wm.releaseReservation(res2.id);
    const afterRelease = wm.getResource("compute_units")!;
    assert.strictEqual(afterRelease.availableCapacity, 70);
    assert.strictEqual(afterRelease.reservedCapacity, 0);
    assert.strictEqual(afterRelease.totalCapacity, 70);
  });

  it("rejects over-capacity reservations with ResourceExhaustedError", () => {
    const wm = new WorldModel("company-corp");
    wm.registerResource({
      id: "seats",
      name: "Team Licenses",
      type: "seats",
      unit: "SEATS",
      totalCapacity: 5,
      availableCapacity: 5,
    });

    assert.throws(
      () => wm.reserve("seats", 10, "op-exceed"),
      (err: any) =>
        err instanceof ResourceExhaustedError &&
        /Insufficient capacity on resource "Team Licenses"/.test(err.message)
    );
  });

  it("supports snapshots and transactional rollback on execution error", async () => {
    const wm = new WorldModel("company-corp");
    wm.registerResource({
      id: "fuel",
      name: "Fleet Fuel",
      type: "capacity",
      unit: "LITERS",
      totalCapacity: 1000,
      availableCapacity: 1000,
    });
    wm.setState("fleet_status", "ready");

    // Snapshot creation and restoration
    const snap = wm.createSnapshot();
    wm.setState("fleet_status", "dispatched");
    assert.strictEqual(wm.getState("fleet_status"), "dispatched");

    wm.restoreSnapshot(snap);
    assert.strictEqual(wm.getState("fleet_status"), "ready");

    // executeTransaction rollback on error
    await assert.rejects(async () => {
      await wm.executeTransaction("tx-fail", async (model) => {
        model.reserve("fuel", 200, "tx-fail");
        model.setState("fleet_status", "in_transit");
        throw new Error("Simulated failure during delivery run");
      });
    }, /Simulated failure during delivery run/);

    // State and stock are restored to pre-transaction state
    assert.strictEqual(wm.getResource("fuel")?.availableCapacity, 1000);
    assert.strictEqual(wm.getState("fleet_status"), "ready");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. CAPABILITY REGISTRY & CapBAC SUBSYSTEM
// ─────────────────────────────────────────────────────────────────────────────
describe("Runtime Subsystems: Capability Registry (src/lib/runtime/capability-registry.ts)", () => {
  it("registers 5W1H contracts, rejects duplicates, and validates schemas", () => {
    const registry = new CapabilityRegistry("company-alpha");

    const actionContract: CapabilityContract = {
      name: "dispatch_courier",
      version: "1.2.0",
      description: "Dispatches courier to destination",
      schema: z.object({
        destinationZip: z.string().min(5),
        priority: z.enum(["standard", "express"]),
      }),
      policy: {
        whoMayRequest: { requiredRoles: ["logistics_agent", "admin"] },
      },
      trustLevel: "medium",
      execute: async (input) => ({ dispatched: true, zip: input.destinationZip }),
    };

    registry.registerCapability(actionContract);

    // Duplicate action name rejected
    assert.throws(
      () => registry.registerAction(actionContract),
      /Action "dispatch_courier" is already registered/
    );

    // Valid schema parsing
    const validated = registry.validateInput("dispatch_courier", {
      destinationZip: "94105",
      priority: "express",
    });
    assert.deepStrictEqual(validated, {
      destinationZip: "94105",
      priority: "express",
    });

    // Invalid schema parsing throws BOCValidationError
    assert.throws(
      () =>
        registry.validateInput("dispatch_courier", {
          destinationZip: "123", // too short
          priority: "urgent", // invalid enum
        }),
      (err: any) =>
        err instanceof BOCValidationError &&
        /Input schema validation failed/.test(err.message)
    );
  });

  it("evaluates CapBAC roles, trust gradients, and schema reflection", () => {
    const registry = new CapabilityRegistry("company-alpha");
    registry.registerAction({
      name: "execute_trade",
      version: "2.0.0",
      description: "Executes stock trading order",
      schema: z.object({ ticker: z.string(), shares: z.number().positive() }),
      policy: {
        whoMayRequest: { requiredRoles: ["trader"] },
      },
      trustLevel: "high",
      execute: async () => ({ executed: true }),
    });

    const unauthorizedActor: Actor = {
      id: "actor-guest",
      name: "Guest",
      type: "agent",
      companyId: "company-alpha",
      roles: ["viewer"],
    };

    const capbac1 = registry.checkCapBAC("execute_trade", unauthorizedActor);
    assert.strictEqual(capbac1.allowed, false);
    assert.match(capbac1.reason || "", /lacks required role/);

    const authorizedLowTrustActor: Actor = {
      id: "actor-agent",
      name: "TradingBot",
      type: "agent",
      companyId: "company-alpha",
      roles: ["trader"],
      metadata: { trustLevel: "low" },
    };

    const capbac2 = registry.checkCapBAC("execute_trade", authorizedLowTrustActor);
    assert.strictEqual(capbac2.allowed, false);
    assert.strictEqual(capbac2.requiresSupervision, true);

    const authorizedHighTrustActor: Actor = {
      id: "actor-human",
      name: "Senior Trader",
      type: "human",
      companyId: "company-alpha",
      roles: ["trader"],
      metadata: { trustLevel: "high" },
    };

    const capbac3 = registry.checkCapBAC("execute_trade", authorizedHighTrustActor);
    assert.strictEqual(capbac3.allowed, true);

    // Schema Reflection
    const reflection = registry.reflectSchema("execute_trade");
    assert.ok(reflection);
    assert.strictEqual(reflection.name, "execute_trade");
    assert.strictEqual(reflection.version, "2.0.0");
    assert.deepStrictEqual(reflection.requiredRoles, ["trader"]);
    assert.strictEqual(reflection.minTrustLevel, "high");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. GOVERNANCE ENGINE SUBSYSTEM
// ─────────────────────────────────────────────────────────────────────────────
describe("Runtime Subsystems: Governance Engine (src/lib/runtime/governance.ts)", () => {
  const sampleContract: OperationContract = {
    name: "spend_budget",
    version: "1.0.0",
    description: "Spends marketing budget",
    schema: z.object({ amount: z.number() }),
    policy: {
      whoMayRequest: {
        requiredRoles: ["marketing_agent"],
        maxAutonomousAmount: 500.0,
      },
      whoMayApprove: {
        requiredRoles: ["finance_director", "founder"],
      },
    },
    execute: async (input) => input,
  };

  it("allows autonomous requests under limit and pauses over limit with exact boundary checks", () => {
    const gov = new GovernanceEngine("company-alpha");
    const actor: Actor = {
      id: "actor-mktg",
      name: "Marketing Bot",
      type: "agent",
      companyId: "company-alpha",
      roles: ["marketing_agent"],
    };

    // Boundary check: $500.00 is autonomous
    const decUnder = gov.evaluateRequest(sampleContract, { amount: 500.0 }, actor);
    assert.strictEqual(decUnder.allowed, true);
    assert.strictEqual(decUnder.requiresApproval, false);

    // Boundary check: $500.01 exceeds autonomous limit
    const decOver = gov.evaluateRequest(sampleContract, { amount: 500.01 }, actor);
    assert.strictEqual(decOver.allowed, true);
    assert.strictEqual(decOver.requiresApproval, true);
    assert.strictEqual(decOver.ruleTriggered, "spending_limit_exceeded");
  });

  it("enforces Separation of Duties (SoD) preventing requester self-approval", () => {
    const gov = new GovernanceEngine("company-alpha");
    const requester: Actor = {
      id: "actor-requester-1",
      name: "Alice Requester",
      type: "human",
      companyId: "company-alpha",
      roles: ["marketing_agent", "finance_director"], // Has approval role, but requested op!
    };

    gov.submitApproval({
      operationId: "op-sod-test",
      requester,
      actionName: sampleContract.name,
      input: { amount: 1500 },
    });

    // Attempting self-approval throws UnauthorizedError
    assert.throws(
      () => gov.validateAndApprove("op-sod-test", requester, sampleContract),
      (err: any) =>
        err instanceof UnauthorizedError &&
        /Separation of duties violation: Requester ".*" cannot approve their own operation/.test(
          err.message
        )
    );
  });

  it("enforces approver roles, records audit trails, and handles timeouts", () => {
    const gov = new GovernanceEngine("company-alpha");
    const requester: Actor = {
      id: "agent-1",
      name: "Agent One",
      type: "agent",
      companyId: "company-alpha",
      roles: ["marketing_agent"],
    };

    gov.submitApproval({
      operationId: "op-approval-flow",
      requester,
      actionName: sampleContract.name,
      input: { amount: 2000 },
      timeoutMs: -10, // Already expired for timeout testing
    });

    // Approver lacking required role is rejected
    const unauthorizedApprover: Actor = {
      id: "human-viewer",
      name: "Bob Viewer",
      type: "human",
      companyId: "company-alpha",
      roles: ["viewer"],
    };
    assert.throws(
      () => gov.validateAndApprove("op-approval-flow", unauthorizedApprover, sampleContract),
      (err: any) =>
        err instanceof UnauthorizedError &&
        err.code === "ERR_UNAUTHORIZED" &&
        /lacks required role for approval/.test(err.message)
    );

    // Timeout sweep marks expired requests
    const timedOut = gov.checkTimeouts();
    assert.strictEqual(timedOut.length, 1);
    assert.strictEqual(timedOut[0].status, "timed_out");
  });

  it("throws UnauthorizedError with ERR_UNAUTHORIZED code when approver lacks required roles", () => {
    const gov = new GovernanceEngine("company-alpha");
    const requester: Actor = {
      id: "agent-1",
      name: "Agent One",
      type: "agent",
      companyId: "company-alpha",
      roles: ["marketing_agent"],
    };

    gov.submitApproval({
      operationId: "op-gov-role-test",
      requester,
      actionName: sampleContract.name,
      input: { amount: 1000 },
    });

    const unauthorizedApprover: Actor = {
      id: "approver-wrong-role",
      name: "Wrong Role Approver",
      type: "human",
      companyId: "company-alpha",
      roles: ["guest", "viewer"],
    };

    assert.throws(
      () => gov.validateAndApprove("op-gov-role-test", unauthorizedApprover, sampleContract),
      (err: any) =>
        err instanceof UnauthorizedError &&
        err.code === "ERR_UNAUTHORIZED" &&
        err.actorId === "approver-wrong-role" &&
        Array.isArray(err.requiredRoles) &&
        err.requiredRoles.includes("finance_director") &&
        /Approver "Wrong Role Approver" lacks required role for approval/.test(err.message)
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. ACTION RUNTIME & 10-STATE FSM SUBSYSTEM
// ─────────────────────────────────────────────────────────────────────────────
describe("Runtime Subsystems: Action Runtime & 10-State FSM (src/lib/runtime/action-runtime.ts)", () => {
  it("executes full 10-state FSM happy path and logs tamper-evident ledger events", async () => {
    const runtime = new ManagedCompanyRuntime("company-genesis");

    runtime.registerResource({
      id: "ad_budget",
      name: "Monthly Ad Budget",
      type: "currency",
      unit: "USD",
      totalCapacity: 2000,
      availableCapacity: 2000,
    });

    let executionSideEffect = 0;
    runtime.registerAction({
      name: "launch_campaign",
      version: "1.0.0",
      description: "Launches marketing campaign",
      schema: z.object({ budget: z.number().positive(), name: z.string() }),
      reservation: (input) => ({ resourceId: "ad_budget", amount: input.budget }),
      policy: {
        whoMayRequest: { requiredRoles: ["growth_lead"], maxAutonomousAmount: 1000 },
      },
      execute: async (input, ctx) => {
        executionSideEffect += 1;
        ctx.recordEvent("campaign_pushed", { network: "google_ads" });
        ctx.attachEvidence({
          type: "ad_receipt",
          summary: `Receipt for ${input.name}`,
          hash: hashCanonical({ id: "receipt-101" }),
          payload: { receiptId: "receipt-101" },
          verifiedBy: "google_ads_api",
        });
        return { campaignId: "cmp_12345", spend: input.budget };
      },
      verify: async (output) => output.campaignId === "cmp_12345",
    });

    const actor: Actor = {
      id: "growth-1",
      name: "Growth Lead",
      type: "human",
      companyId: "company-genesis",
      roles: ["growth_lead"],
    };

    const record = await runtime.requestOperation({
      actionName: "launch_campaign",
      actor,
      input: { budget: 400, name: "Autumn Launch" },
    });

    // Terminal verified state
    assert.strictEqual(record.state, "verified");
    assert.strictEqual(executionSideEffect, 1);
    assert.strictEqual(record.evidence.length, 1);

    // Reservation committed permanently: total 1600, avail 1600, reserved 0
    const budgetRes = runtime.getResource("ad_budget")!;
    assert.strictEqual(budgetRes.totalCapacity, 1600);
    assert.strictEqual(budgetRes.availableCapacity, 1600);
    assert.strictEqual(budgetRes.reservedCapacity, 0);

    // Ledger audit integrity
    const ledgerIntegrity = runtime.ledger.verifyIntegrity();
    assert.strictEqual(ledgerIntegrity.isValid, true);
    const entries = runtime.ledger.getEntries();
    assert.ok(entries.some((e) => e.type === "OPERATION_PROPOSED"));
    assert.ok(entries.some((e) => e.type === "RESOURCE_RESERVED"));
    assert.ok(entries.some((e) => e.type === "OPERATION_SETTLED"));
  });

  it("handles Human Approval (HITL) pause, SoD approval, and settlement", async () => {
    const runtime = new ManagedCompanyRuntime("company-genesis");

    runtime.registerResource({
      id: "ad_budget",
      name: "Ad Budget",
      type: "currency",
      unit: "USD",
      totalCapacity: 5000,
      availableCapacity: 5000,
    });

    runtime.registerAction({
      name: "major_spend",
      version: "1.0.0",
      description: "Major advertising expense",
      schema: z.object({ amount: z.number() }),
      reservation: (input) => ({ resourceId: "ad_budget", amount: input.amount }),
      policy: {
        whoMayRequest: { requiredRoles: ["marketer"], maxAutonomousAmount: 500 },
        whoMayApprove: { requiredRoles: ["executive"] },
      },
      execute: async (input) => ({ billed: input.amount }),
    });

    const requester: Actor = {
      id: "agent-marketer",
      name: "Marketer Agent",
      type: "agent",
      companyId: "company-genesis",
      roles: ["marketer"],
    };

    // $1,200 > $500 threshold -> pauses in pending_approval
    const pendingOp = await runtime.requestOperation({
      actionName: "major_spend",
      actor: requester,
      input: { amount: 1200 },
    });

    assert.strictEqual(pendingOp.state, "pending_approval");

    // Executive approves
    const executive: Actor = {
      id: "exec-1",
      name: "CEO Executive",
      type: "human",
      companyId: "company-genesis",
      roles: ["executive"],
    };

    const settledOp = await runtime.approveOperation(pendingOp.id, executive);
    assert.strictEqual(settledOp.state, "verified");
    assert.strictEqual(settledOp.approvedBy?.id, "exec-1");
    assert.strictEqual(runtime.getResource("ad_budget")?.totalCapacity, 3800);
  });

  it("releases reservation and triggers backward compensation on execution failure", async () => {
    const runtime = new ManagedCompanyRuntime("company-genesis");

    runtime.registerResource({
      id: "inventory",
      name: "Stock Inventory",
      type: "inventory",
      unit: "UNITS",
      totalCapacity: 50,
      availableCapacity: 50,
    });

    let compensationRan = false;
    runtime.registerAction({
      name: "order_item",
      version: "1.0.0",
      description: "Orders item with compensation",
      schema: z.object({ count: z.number() }),
      reservation: (input) => ({ resourceId: "inventory", amount: input.count }),
      policy: { whoMayRequest: { requiredRoles: ["shopper"] } },
      execute: async () => {
        throw new Error("Payment gateway crashed");
      },
      compensate: async () => {
        compensationRan = true;
      },
    });

    const shopper: Actor = {
      id: "shop-1",
      name: "Shopper",
      type: "agent",
      companyId: "company-genesis",
      roles: ["shopper"],
    };

    const record = await runtime.requestOperation({
      actionName: "order_item",
      actor: shopper,
      input: { count: 10 },
    });

    assert.strictEqual(record.state, "compensated");
    assert.strictEqual(compensationRan, true);

    // Reservation was released back to inventory
    const res = runtime.getResource("inventory")!;
    assert.strictEqual(res.availableCapacity, 50);
    assert.strictEqual(res.reservedCapacity, 0);
  });

  it("enforces idempotency, single deduction, and synchronizes concurrent parallel calls", async () => {
    const runtime = new ManagedCompanyRuntime("company-genesis");

    runtime.registerResource({
      id: "slots",
      name: "Worker Slots",
      type: "seats",
      unit: "SLOTS",
      totalCapacity: 20,
      availableCapacity: 20,
    });

    let handlerCalls = 0;
    runtime.registerAction({
      name: "claim_slot",
      version: "1.0.0",
      description: "Claims worker slot",
      schema: z.object({ slotId: z.string() }),
      reservation: () => ({ resourceId: "slots", amount: 1 }),
      policy: { whoMayRequest: { requiredRoles: ["worker"] } },
      execute: async (input) => {
        handlerCalls += 1;
        await new Promise((r) => setTimeout(r, 20)); // Small async delay to test concurrency lock
        return { claimed: input.slotId };
      },
    });

    const worker: Actor = {
      id: "w-1",
      name: "Worker",
      type: "agent",
      companyId: "company-genesis",
      roles: ["worker"],
    };

    const idempotencyKey = "shared-ticket-999";

    // Launch 10 concurrent requests simultaneously with the same idempotency key
    const promises = Array.from({ length: 10 }, () =>
      runtime.requestOperation({
        actionName: "claim_slot",
        actor: worker,
        input: { slotId: "slot-A" },
        idempotencyKey,
      })
    );

    const results = await Promise.all(promises);

    // All 10 returned identical record
    const firstOpId = results[0].id;
    for (const r of results) {
      assert.strictEqual(r.id, firstOpId);
      assert.strictEqual(r.state, "verified");
    }

    // Side effect executed exactly once
    assert.strictEqual(handlerCalls, 1);

    // Capacity deducted exactly once (from 20 down to 19)
    assert.strictEqual(runtime.getResource("slots")?.totalCapacity, 19);
  });

  it("throws IdempotencyConflictError when duplicate idempotency key has conflicting payload or action", async () => {
    const runtime = new ManagedCompanyRuntime("company-genesis");

    runtime.registerAction({
      name: "action_alpha",
      version: "1.0.0",
      description: "Action Alpha",
      schema: z.object({ value: z.string(), count: z.number().optional() }),
      policy: { whoMayRequest: { requiredRoles: ["worker"] } },
      execute: async (input) => ({ echo: input }),
    });

    runtime.registerAction({
      name: "action_beta",
      version: "1.0.0",
      description: "Action Beta",
      schema: z.object({ value: z.string() }),
      policy: { whoMayRequest: { requiredRoles: ["worker"] } },
      execute: async (input) => ({ echo: input }),
    });

    const actor: Actor = {
      id: "w-idem",
      name: "Idem Worker",
      type: "agent",
      companyId: "company-genesis",
      roles: ["worker"],
    };

    const idempotencyKey = "test-idem-conflict-key";

    // 1. Initial successful operation
    const op1 = await runtime.requestOperation({
      actionName: "action_alpha",
      actor,
      input: { value: "first_payload" },
      idempotencyKey,
    });
    assert.strictEqual(op1.state, "verified");

    // 2. Exact same request succeeds and returns cached record
    const op1Repeat = await runtime.requestOperation({
      actionName: "action_alpha",
      actor,
      input: { value: "first_payload" },
      idempotencyKey,
    });
    assert.strictEqual(op1Repeat.id, op1.id);

    // 3. Same idempotency key with conflicting payload throws IdempotencyConflictError
    await assert.rejects(
      async () =>
        runtime.requestOperation({
          actionName: "action_alpha",
          actor,
          input: { value: "different_conflicting_payload" },
          idempotencyKey,
        }),
      (err: any) =>
        err instanceof IdempotencyConflictError &&
        err.code === "ERR_IDEMPOTENCY_CONFLICT" &&
        err.idempotencyKey === idempotencyKey &&
        err.existingOperationId === op1.id
    );

    // 4. Same idempotency key with conflicting actionName throws IdempotencyConflictError
    await assert.rejects(
      async () =>
        runtime.requestOperation({
          actionName: "action_beta",
          actor,
          input: { value: "first_payload" },
          idempotencyKey,
        }),
      (err: any) =>
        err instanceof IdempotencyConflictError &&
        err.code === "ERR_IDEMPOTENCY_CONFLICT" &&
        err.idempotencyKey === idempotencyKey &&
        err.existingOperationId === op1.id
    );
  });

  it("prevents illegal state skipping and enforces terminal state immutability", async () => {
    const runtime = new ManagedCompanyRuntime("company-genesis");

    runtime.registerAction({
      name: "instant_op",
      version: "1.0.0",
      description: "Instant op",
      schema: z.object({ val: z.string() }),
      policy: { whoMayRequest: { requiredRoles: ["admin"] } },
      execute: async (input) => input,
    });

    const admin: Actor = {
      id: "adm-1",
      name: "Admin",
      type: "human",
      companyId: "company-genesis",
      roles: ["admin"],
    };

    const record = await runtime.requestOperation({
      actionName: "instant_op",
      actor: admin,
      input: { val: "ok" },
    });

    assert.strictEqual(record.state, "verified");

    // Cannot approve an already verified operation
    await assert.rejects(
      async () => runtime.approveOperation(record.id, admin),
      /Operation is in state "verified", cannot be approved/
    );

    // Cannot reject an already verified operation
    assert.throws(
      () => runtime.rejectOperation(record.id, admin, "too late"),
      /Operation cannot be rejected in state "verified"/
    );

    // Transitioning from terminal state throws InvalidStateTransitionError
    assert.throws(
      () => runtime.transitionState(record, "executing"),
      (err: any) => err instanceof InvalidStateTransitionError
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 7. COMPANY GATEWAY SUBSYSTEM
// ─────────────────────────────────────────────────────────────────────────────
describe("Runtime Subsystems: Company Gateway (src/lib/runtime/gateway.ts)", () => {
  it("authenticates genuine Ed25519-signed inbound requests and signs responses", async () => {
    const kpA = generateKeyPair();
    const kpB = generateKeyPair();

    const gatewayB = new CompanyGateway("company-b", { keyPair: kpB });
    gatewayB.registerPeer("company-a", kpA.publicKey);

    gatewayB.registerHandler("echo", async (req) => ({
      received: req.payload,
      from: req.sourceCompanyId,
    }));

    const body = {
      id: randomUUID(),
      sourceCompanyId: "company-a",
      targetCompanyId: "company-b",
      action: "echo",
      payload: { message: "secure communication" },
      timestamp: new Date().toISOString(),
    };

    const signature = signPayload(body, kpA.privateKey);
    const response = await gatewayB.submitInbound({ ...body, signature });

    assert.strictEqual(response.success, true);
    assert.deepStrictEqual((response.data as any).received, {
      message: "secure communication",
    });
    assert.ok(response.signature);
  });

  it("rejects forged or tampered signatures with InvalidSignatureError", async () => {
    const kpA = generateKeyPair();
    const kpB = generateKeyPair();

    const gatewayB = new CompanyGateway("company-b", { keyPair: kpB });
    gatewayB.registerPeer("company-a", kpA.publicKey);

    const body = {
      id: randomUUID(),
      sourceCompanyId: "company-a",
      targetCompanyId: "company-b",
      action: "transfer",
      payload: { amount: 100 },
      timestamp: new Date().toISOString(),
    };

    // Forged signature
    await assert.rejects(
      async () =>
        gatewayB.submitInbound({
          ...body,
          signature: "00".repeat(64),
        }),
      InvalidSignatureError
    );

    // Tampered payload after valid signature
    const validSig = signPayload(body, kpA.privateKey);
    await assert.rejects(
      async () =>
        gatewayB.submitInbound({
          ...body,
          payload: { amount: 9999999 }, // Tampered
          signature: validSig,
        }),
      InvalidSignatureError
    );
  });

  it("enforces tenant isolation and rejects unknown company peers", async () => {
    const gateway = new CompanyGateway("company-target");

    // Target mismatch
    await assert.rejects(
      async () =>
        gateway.submitInbound({
          id: randomUUID(),
          sourceCompanyId: "company-a",
          targetCompanyId: "other-target",
          action: "ping",
          payload: {},
          timestamp: new Date().toISOString(),
          signature: "00".repeat(64),
        }),
      UnknownCompanyError
    );

    // Unregistered source peer
    await assert.rejects(
      async () =>
        gateway.submitInbound({
          id: randomUUID(),
          sourceCompanyId: "unregistered-intruder",
          targetCompanyId: "company-target",
          action: "ping",
          payload: {},
          timestamp: new Date().toISOString(),
          signature: "00".repeat(64),
        }),
      UnknownCompanyError
    );
  });

  it("returns signed error response for unregistered actions", async () => {
    const kpA = generateKeyPair();
    const gatewayB = new CompanyGateway("company-b");
    gatewayB.registerPeer("company-a", kpA.publicKey);

    const body = {
      id: randomUUID(),
      sourceCompanyId: "company-a",
      targetCompanyId: "company-b",
      action: "non_existent_action",
      payload: {},
      timestamp: new Date().toISOString(),
    };
    const signature = signPayload(body, kpA.privateKey);

    const response = await gatewayB.submitInbound({ ...body, signature });
    assert.strictEqual(response.success, false);
    assert.match(
      response.error || "",
      /No handler registered for action 'non_existent_action'/
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 8. INTEGRATED RUNTIME FLOW (INGRESS -> GOVERNANCE -> WORLD MODEL -> LEDGER)
// ─────────────────────────────────────────────────────────────────────────────
describe("Runtime Subsystems: Integrated End-to-End Runtime Pipeline", () => {
  it("orchestrates signed gateway ingress -> schema check -> governance gate -> world model reservation -> FSM execution -> cryptographic ledger verification", async () => {
    const kpExternal = generateKeyPair();
    const companyId = "company-nexus";

    const runtime = new ManagedCompanyRuntime(companyId);
    const gateway = new CompanyGateway(companyId);
    gateway.registerPeer("partner-corp", kpExternal.publicKey);

    // Setup Treasury Resource
    runtime.registerResource({
      id: "usdc_treasury",
      name: "USDC Liquidity",
      type: "currency",
      unit: "USDC",
      totalCapacity: 100000,
      availableCapacity: 100000,
    });

    // Register Autonomous Settlement BOC
    runtime.registerAction({
      name: "settle_intercompany_invoice",
      version: "1.0.0",
      description: "Settles bilateral supplier invoice",
      schema: z.object({
        invoiceId: z.string(),
        supplierCompany: z.string(),
        amount: z.number().positive(),
      }),
      reservation: (input) => ({
        resourceId: "usdc_treasury",
        amount: input.amount,
      }),
      policy: {
        whoMayRequest: {
          requiredRoles: ["intercompany_gateway"],
          maxAutonomousAmount: 25000,
        },
      },
      execute: async (input, ctx) => {
        ctx.recordEvent("disbursement_wire_sent", {
          to: input.supplierCompany,
          invoice: input.invoiceId,
        });
        ctx.attachEvidence({
          type: "wire_confirmation",
          summary: `Wire sent for ${input.invoiceId}`,
          hash: hashCanonical({ invoice: input.invoiceId, amount: input.amount }),
          payload: { txHash: "0xabc123fed456" },
          verifiedBy: "circle_usdc_gateway",
        });
        return { settled: true, txHash: "0xabc123fed456" };
      },
      verify: (out) => out.settled === true,
    });

    // Register Gateway Ingress Handler that feeds into Action Runtime
    gateway.registerHandler("settle_invoice", async (req) => {
      const actor: Actor = {
        id: `peer-${req.sourceCompanyId}`,
        name: `Gateway Peer (${req.sourceCompanyId})`,
        type: "external_company",
        companyId,
        roles: ["intercompany_gateway"],
      };

      const result = await runtime.requestOperation({
        actionName: "settle_intercompany_invoice",
        actor,
        input: req.payload,
        idempotencyKey: req.id,
      });

      return {
        operationId: result.id,
        state: result.state,
        output: result.output,
      };
    });

    // 1. Dispatch authentic signed request from external partner
    const reqBody = {
      id: randomUUID(),
      sourceCompanyId: "partner-corp",
      targetCompanyId: companyId,
      action: "settle_invoice",
      payload: {
        invoiceId: "INV-2026-9901",
        supplierCompany: "partner-corp",
        amount: 8500,
      },
      timestamp: new Date().toISOString(),
    };

    const signature = signPayload(reqBody, kpExternal.privateKey);
    const gatewayResponse = await gateway.submitInbound({
      ...reqBody,
      signature,
    });

    // Gateway responded successfully with digital signature
    assert.strictEqual(gatewayResponse.success, true);
    assert.strictEqual((gatewayResponse.data as any).state, "verified");
    assert.ok(gatewayResponse.signature);

    // World Model stock decreased permanently from 100,000 to 91,500
    const treasury = runtime.getResource("usdc_treasury")!;
    assert.strictEqual(treasury.totalCapacity, 91500);
    assert.strictEqual(treasury.availableCapacity, 91500);
    assert.strictEqual(treasury.reservedCapacity, 0);

    // Cryptographic ledger holds complete, tamper-evident hash chain
    const integrity = runtime.ledger.verifyIntegrity();
    assert.strictEqual(integrity.isValid, true);
  });
});
