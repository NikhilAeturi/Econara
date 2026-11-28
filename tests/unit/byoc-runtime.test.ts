import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { BYOCRegistry } from "../../src/lib/byoc/byoc-registry";
import { executeSandboxedHandler, BYOCTimedOutError, BYOCSandboxError } from "../../src/lib/byoc/sandbox";
import { Actor } from "../../src/lib/kernel/types";
import { assertResourceConservation } from "../helpers/state-helpers";

describe("BYOC Management & Execution Runtime (R2 Unit Tests)", () => {
  const companyId = "company-byoc-test";

  it("1. registers dynamic BYOC module and verifies SHA-256 hash in cryptographic ledger", async () => {
    const runtime = new ManagedCompanyRuntime(companyId);
    const registry = runtime.byoc;

    const sourceCode = `
module.exports = async function(input, ctx) {
  const rate = Number(input.basePrice) * 1.25;
  ctx.setState("computed_rate", rate);
  return { finalPrice: rate };
};
`.trim();

    const expectedHash = crypto
      .createHash("sha256")
      .update(sourceCode)
      .digest("hex");

    const mod = await registry.registerModule({
      name: "Freight Surge Estimator",
      category: "pricing",
      description: "Dynamic ocean freight pricing model",
      author: "operator:alice",
      sourceCode,
      actionName: "calculate_surge_price",
      requiredRoles: ["pricing_officer"],
      timeoutMs: 3000,
    });

    assert.equal(mod.name, "Freight Surge Estimator");
    assert.equal(mod.category, "pricing");
    assert.equal(mod.codeHash, expectedHash);
    assert.equal(mod.status, "active");

    // Verify Ledger block
    const entries = runtime.ledger.getEntries();
    const regEntry = entries.find((e) => e.type === "BYOC_MODULE_REGISTERED");
    assert.ok(regEntry, "BYOC_MODULE_REGISTERED block should exist in ledger");
    assert.equal(regEntry.payload.codeHash, expectedHash);
    assert.equal(regEntry.payload.moduleId, mod.id);
    assert.equal(regEntry.payload.actionName, "calculate_surge_price");
  });

  it("2. executes BYOC pricing model in secure sandbox with CPU timeout enforcement", async () => {
    const runtime = new ManagedCompanyRuntime("company-sandbox-test");
    const registry = runtime.byoc;

    // A. Normal Execution
    const pricingCode = `
module.exports = async function(input, ctx) {
  const base = Number(input.baseRateUsd) || 1000;
  const teu = Number(input.teuCount) || 1;
  const quote = Math.round(base * teu * 1.15);
  ctx.setState("last_quote", quote);
  ctx.recordEvent("quote_issued", { quote });
  return { quote, currency: "USD" };
};
`.trim();

    const mod = await registry.registerModule({
      name: "Container Pricing Sandbox",
      category: "pricing",
      description: "Calculates container freight quotes",
      author: "system:sandbox",
      sourceCode: pricingCode,
      actionName: "container_sandbox_quote",
      requiredRoles: ["pricing_agent"],
      timeoutMs: 2000,
    });

    const actor: Actor = {
      id: "agent-01",
      type: "agent",
      name: "Pricing Agent Alpha",
      companyId: "company-sandbox-test",
      roles: ["pricing_agent"],
    };

    const op = await registry.executeModuleAction(
      mod.id,
      "container_sandbox_quote",
      actor,
      { baseRateUsd: 2000, teuCount: 3 }
    );

    assert.equal(op.state, "verified");
    assert.equal((op.output as any).quote, 6900);
    assert.equal((op.output as any).currency, "USD");

    // Verify state was persisted via ctx.setState
    const stateVal = runtime.worldModel.getState("last_quote");
    assert.equal(stateVal, 6900);

    // B. CPU Infinite Loop Timeout Enforcement
    const infiniteLoopCode = `
module.exports = async function(input, ctx) {
  while (true) {
    // Synchronous CPU burn
  }
};
`.trim();

    const timeoutMod = await registry.registerModule({
      name: "Infinite Loop Module",
      category: "custom",
      description: "Module designed to test CPU timeout guardrails",
      author: "adversary:evil",
      sourceCode: infiniteLoopCode,
      actionName: "run_infinite_loop",
      requiredRoles: ["pricing_agent"],
      timeoutMs: 150, // Short timeout for test speed
    });

    await assert.rejects(
      async () => {
        await executeSandboxedHandler(
          infiniteLoopCode,
          {},
          {} as any,
          150
        );
      },
      (err: any) => {
        assert.ok(err instanceof BYOCTimedOutError || err.message.includes("timed out"));
        return true;
      }
    );
  });

  it("3. validates 5W1H schemas and enforces CapBAC role authorization", async () => {
    const runtime = new ManagedCompanyRuntime("company-capbac-test");
    const registry = runtime.byoc;

    const mod = await registry.registerModule({
      name: "Privileged Treasury Allocator",
      category: "agent",
      description: "Restricted treasury allocation capability",
      author: "cfo:robert",
      sourceCode: `
module.exports = async function(input, ctx) {
  return { approvedAllocationUsd: Number(input.amountUsd) };
};
`.trim(),
      actionName: "allocate_treasury_capital",
      requiredRoles: ["treasury_governor", "cfo"],
      timeoutMs: 2000,
    });

    // Caller lacking required role
    const unauthorizedActor: Actor = {
      id: "intern-01",
      type: "human",
      name: "Summer Intern",
      companyId: "company-capbac-test",
      roles: ["junior_analyst"],
    };

    const rejectedOp = await registry.executeModuleAction(
      mod.id,
      "allocate_treasury_capital",
      unauthorizedActor,
      { amountUsd: 500000 }
    );

    assert.equal(rejectedOp.state, "rejected");
    assert.ok(rejectedOp.error?.includes("Unauthorized") || rejectedOp.error?.includes("role"));

    // Authorized caller with required role
    const authorizedActor: Actor = {
      id: "cfo-01",
      type: "human",
      name: "Chief Financial Officer",
      companyId: "company-capbac-test",
      roles: ["cfo"],
    };

    const approvedOp = await registry.executeModuleAction(
      mod.id,
      "allocate_treasury_capital",
      authorizedActor,
      { amountUsd: 500000 }
    );

    assert.equal(approvedOp.state, "verified");
    assert.equal((approvedOp.output as any).approvedAllocationUsd, 500000);
  });

  it("4. enforces State Footprint OCC disjointness (arXiv:2610.03140) between parallel BYOC executions", async () => {
    const runtime = new ManagedCompanyRuntime("company-occ-test");
    const registry = runtime.byoc;

    const mod = await registry.registerModule({
      name: "Concurrent Ledger Allocator",
      category: "custom",
      description: "Touches shared footprint state keys with artificial delay",
      author: "engineer:dave",
      sourceCode: `
module.exports = async function(input, ctx) {
  const current = Number(ctx.getState("balance/shared_pool")) || 1000;
  // Artificial async delay to trigger overlapping windows
  await new Promise(r => setTimeout(r, 40));
  const updated = current - Number(input.decrement);
  ctx.setState("balance/shared_pool", updated);
  return { updatedBalance: updated };
};
`.trim(),
      actionName: "allocate_shared_pool",
      requiredRoles: ["worker"],
      footprintKeys: {
        readKeys: ["balance/shared_pool"],
        writeKeys: ["balance/shared_pool"],
      },
      timeoutMs: 3000,
    });

    const actor: Actor = {
      id: "worker-01",
      type: "agent",
      name: "Worker 1",
      companyId: "company-occ-test",
      roles: ["worker"],
    };

    // Concurrently trigger two operations on the exact same read/write footprint keys
    let conflictCaught = false;
    try {
      const [op1, op2] = await Promise.all([
        registry.executeModuleAction(mod.id, "allocate_shared_pool", actor, { decrement: 100 }),
        registry.executeModuleAction(mod.id, "allocate_shared_pool", actor, { decrement: 200 }),
      ]);
      const states = [op1.state, op2.state];
      if (states.includes("rejected")) {
        conflictCaught = true;
      }
    } catch (err: any) {
      if (err.name === "FootprintConflictError" || err.code === "ERR_FOOTPRINT_CONFLICT" || err.message.includes("conflict")) {
        conflictCaught = true;
      } else {
        throw err;
      }
    }

    assert.ok(conflictCaught, "OCC concurrency tracker must isolate or serialize state footprints per arXiv:2610.03140");
  });

  it("5. enforces dynamic ontology resource conservation (C_tot = C_avail + C_res)", async () => {
    const runtime = new ManagedCompanyRuntime("company-ontology-test");
    const registry = runtime.byoc;

    // Register module with bundled dynamic ontology
    const mod = await registry.registerModule({
      name: "Clean Hydrogen Dispatcher",
      category: "dispatch",
      description: "Allocates green hydrogen fuel storage cells",
      author: "energy:lead",
      sourceCode: `
module.exports = async function(input, ctx) {
  const kg = Number(input.kgRequested);
  ctx.setState("last_h2_dispatch_kg", kg);
  return { dispatchedKg: kg, status: "DISPATCHED" };
};
`.trim(),
      actionName: "dispatch_green_hydrogen",
      requiredRoles: ["energy_dispatcher"],
      reservationRule: {
        resourceId: "res-green-h2",
        amountField: "kgRequested",
      },
      dynamicOntology: {
        units: [
          {
            symbol: "KG_H2",
            name: "Kilograms of Green Hydrogen",
            dimension: "mass",
            isFractional: true,
            precision: 2,
          },
        ],
        resourceTypes: [
          {
            type: "hydrogen_storage",
            name: "Pressurized H2 Fuel Storage Array",
            description: "Cryogenic green hydrogen tanks",
            allowedUnits: ["KG_H2"],
            defaultUnit: "KG_H2",
          },
        ],
        resources: [
          {
            id: "res-green-h2",
            name: "Rotterdam Cryo H2 Tank Alpha",
            type: "hydrogen_storage",
            unit: "KG_H2",
            totalCapacity: 5000,
            availableCapacity: 5000,
            reservedCapacity: 0,
            companyId: "company-ontology-test",
          },
        ],
      },
      timeoutMs: 3000,
    });

    // Verify resource is registered and satisfies conservation law
    const resInitial = runtime.getResource("res-green-h2")!;
    assert.ok(resInitial);
    assertResourceConservation(resInitial);
    assert.equal(resInitial.totalCapacity, 5000);
    assert.equal(resInitial.availableCapacity, 5000);

    const actor: Actor = {
      id: "dispatcher-01",
      type: "agent",
      name: "Hydrogen Dispatch Bot",
      companyId: "company-ontology-test",
      roles: ["energy_dispatcher"],
    };

    const op = await registry.executeModuleAction(
      mod.id,
      "dispatch_green_hydrogen",
      actor,
      { kgRequested: 850 }
    );

    assert.equal(op.state, "verified");

    // Conservation check after settled deduction
    const resFinal = runtime.getResource("res-green-h2")!;
    assertResourceConservation(resFinal);
    assert.equal(resFinal.totalCapacity, 4150);
    assert.equal(resFinal.availableCapacity, 4150);
    assert.equal(resFinal.reservedCapacity, 0);
  });

  it("6. executes deterministic backward compensation on handler exception", async () => {
    const runtime = new ManagedCompanyRuntime("company-saga-test");
    const registry = runtime.byoc;

    // Seed resource
    runtime.worldModel.registerResource({
      id: "res-usd-vault",
      name: "USD Vault Reserves",
      type: "currency",
      unit: "USD",
      totalCapacity: 10000,
      availableCapacity: 10000,
      reservedCapacity: 0,
      companyId: "company-saga-test",
    });

    const mod = await registry.registerModule({
      name: "Faulty Transfer Module",
      category: "custom",
      description: "Module that fails midway and triggers Saga compensation",
      author: "qa:tester",
      sourceCode: `
module.exports = async function(input, ctx) {
  // Deliberate operational failure
  throw new Error("Downstream banking link disconnected: connection reset by peer");
};
`.trim(),
      compensationCode: `
module.exports = async function(args, ctx) {
  ctx.setState("compensation_executed", true);
  ctx.recordEvent("saga_compensation_complete", { reason: "Transfer failed" });
};
`.trim(),
      actionName: "faulty_transfer",
      requiredRoles: ["treasury_agent"],
      reservationRule: {
        resourceId: "res-usd-vault",
        amountField: "amount",
      },
      timeoutMs: 3000,
    });

    const actor: Actor = {
      id: "agent-02",
      type: "agent",
      name: "Transfer Agent",
      companyId: "company-saga-test",
      roles: ["treasury_agent"],
    };

    const op = await registry.executeModuleAction(
      mod.id,
      "faulty_transfer",
      actor,
      { amount: 2500 }
    );

    assert.equal(op.state, "compensated");

    // Verify reservation was released back to totalCapacity
    const res = runtime.getResource("res-usd-vault")!;
    assertResourceConservation(res);
    assert.equal(res.totalCapacity, 10000);
    assert.equal(res.availableCapacity, 10000);
    assert.equal(res.reservedCapacity, 0);
  });

  it("7. toggles module status between active and disabled", async () => {
    const runtime = new ManagedCompanyRuntime("company-toggle-test");
    const registry = runtime.byoc;

    const mod = await registry.registerModule({
      name: "Toggleable Audit Probe",
      category: "compliance",
      description: "Probe that can be disabled dynamically",
      author: "admin:bob",
      sourceCode: `
module.exports = async function(input, ctx) {
  return { status: "OK" };
};
`.trim(),
      actionName: "run_audit_probe",
      requiredRoles: ["auditor"],
    });

    assert.equal(mod.status, "active");

    // Disable
    const disabled = registry.toggleModuleStatus(mod.id, "disabled");
    assert.equal(disabled.status, "disabled");

    // Verify disabled ledger event
    const ledger = runtime.ledger.getEntries();
    const statusEntry = ledger.find((e) => e.type === "BYOC_MODULE_STATUS_CHANGED");
    assert.ok(statusEntry);
    assert.equal(statusEntry.payload.status, "disabled");

    // Attempting to execute disabled module throws
    const actor: Actor = {
      id: "auditor-01",
      type: "human",
      name: "Senior Auditor",
      companyId: "company-toggle-test",
      roles: ["auditor"],
    };

    await assert.rejects(
      async () => {
        await registry.executeModuleAction(mod.id, "run_audit_probe", actor, {});
      },
      (err: any) => {
        assert.ok(err.message.includes("disabled"));
        return true;
      }
    );

    // Re-enable
    const reEnabled = registry.toggleModuleStatus(mod.id, "active");
    assert.equal(reEnabled.status, "active");

    const op = await registry.executeModuleAction(mod.id, "run_audit_probe", actor, {});
    assert.equal(op.state, "verified");
    assert.equal((op.output as any).status, "OK");
  });

  it("8. prevents sandbox escape via bridge function constructor: ctx.getState.constructor('return process')()", async () => {
    const runtime = new ManagedCompanyRuntime("company-escape-test");
    const registry = runtime.byoc;

    const escapeCode = `
module.exports = async function(input, ctx) {
  let directCallEscaped = false;
  let directCallError = null;

  try {
    // Exact attack pattern: ctx.getState.constructor("return process")()
    const result = ctx.getState.constructor("return process")();
    if (result && result.version) {
      directCallEscaped = true;
    }
  } catch (err) {
    directCallError = err && err.message ? err.message : String(err);
  }

  let newConstructorEscaped = false;
  let newConstructorError = null;
  try {
    const HostFunction = ctx.getState.constructor;
    if (typeof HostFunction === "function") {
      const p = new HostFunction("return process")();
      if (p && p.version) {
        newConstructorEscaped = true;
      }
    }
  } catch (err) {
    newConstructorError = err && err.message ? err.message : String(err);
  }

  return {
    directCallEscaped,
    directCallError,
    newConstructorEscaped,
    newConstructorError,
    constructorType: typeof ctx.getState.constructor,
    protoIsNull: Object.getPrototypeOf(ctx.getState) === null,
  };
};
`.trim();

    const mod = await registry.registerModule({
      name: "Sandbox Escape Probe",
      category: "custom",
      description: "Verifies constructor shielding prevents escape to host process",
      author: "adversary:mallory",
      sourceCode: escapeCode,
      actionName: "probe_escape",
      requiredRoles: ["security_auditor"],
      timeoutMs: 2000,
    });

    const actor: Actor = {
      id: "sec-01",
      type: "agent",
      name: "Security Auditor",
      companyId: "company-escape-test",
      roles: ["security_auditor"],
    };

    const op = await registry.executeModuleAction(mod.id, "probe_escape", actor, {});
    const output = op.output as Record<string, any>;
    assert.equal(op.state, "verified");
    assert.equal(output.directCallEscaped, false, "Must not escape to host process via direct constructor call");
    assert.equal(output.newConstructorEscaped, false, "Must not escape via new constructor");
    assert.equal(output.constructorType, "undefined", "ctx.getState.constructor must be undefined");
    assert.equal(output.protoIsNull, true, "Prototype of bridge function must be null");
    assert.ok(
      output.directCallError?.includes("not a function") ||
      output.directCallError?.includes("Cannot read") ||
      output.directCallError?.includes("undefined"),
      "Direct call must throw TypeError because constructor is undefined"
    );

    // Also verify directly with executeSandboxedHandler without try/catch to ensure it throws
    const throwingEscapeCode = `
module.exports = async function(input, ctx) {
  return ctx.getState.constructor("return process")();
};
`.trim();

    await assert.rejects(
      async () => {
        await executeSandboxedHandler(throwingEscapeCode, {}, {
          getState: () => "safe",
        } as any);
      },
      (err: any) => {
        assert.ok(
          err.message.includes("not a function") ||
          err.message.includes("Cannot read") ||
          err.message.includes("undefined")
        );
        return true;
      }
    );
  });

  it("9. prevents host prototype pollution from sandboxed handlers: Object.prototype.pwned = true", async () => {
    const runtime = new ManagedCompanyRuntime("company-proto-test");
    const registry = runtime.byoc;

    const pollutionCode = `
module.exports = async function(input, ctx) {
  Object.prototype.pwned = true;
  Array.prototype.pwnedArr = true;
  return {
    sandboxObjectPwned: ({}).pwned === true,
    sandboxArrayPwned: [].pwnedArr === true,
  };
};
`.trim();

    const mod = await registry.registerModule({
      name: "Prototype Pollution Probe",
      category: "custom",
      description: "Verifies prototype pollution is confined to sandbox realm",
      author: "adversary:mallory",
      sourceCode: pollutionCode,
      actionName: "probe_pollution",
      requiredRoles: ["security_auditor"],
      timeoutMs: 2000,
    });

    const actor: Actor = {
      id: "sec-02",
      type: "agent",
      name: "Security Auditor 2",
      companyId: "company-proto-test",
      roles: ["security_auditor"],
    };

    const op = await registry.executeModuleAction(mod.id, "probe_pollution", actor, {});
    const output = op.output as Record<string, any>;
    assert.equal(op.state, "verified");
    assert.equal(output.sandboxObjectPwned, true);
    assert.equal(output.sandboxArrayPwned, true);

    // CRITICAL: Host prototypes must NOT be modified
    assert.equal((Object.prototype as any).pwned, undefined, "Host Object.prototype.pwned must remain undefined");
    assert.equal(({} as any).pwned, undefined, "Newly created host object must not inherit pwned");
    assert.equal((Array.prototype as any).pwnedArr, undefined, "Host Array.prototype.pwnedArr must remain undefined");
    assert.equal(([] as any).pwnedArr, undefined, "Newly created host array must not inherit pwnedArr");
  });

  it("10. prevents CallSite frame introspection via Error.prepareStackTrace", async () => {
    const runtime = new ManagedCompanyRuntime("company-stack-test");
    const registry = runtime.byoc;

    const stackIntrospectionCode = `
module.exports = async function(input, ctx) {
  let assignmentError = null;
  try {
    Error.prepareStackTrace = (err, callsites) => callsites;
  } catch (err) {
    assignmentError = err && err.message ? err.message : String(err);
  }

  return {
    prepareStackTraceType: typeof Error.prepareStackTrace,
    isFrozen: Object.isFrozen(Error),
    assignmentError,
  };
};
`.trim();

    const mod = await registry.registerModule({
      name: "CallSite Leak Probe",
      category: "custom",
      description: "Verifies Error.prepareStackTrace cannot leak host frames",
      author: "adversary:mallory",
      sourceCode: stackIntrospectionCode,
      actionName: "probe_callsite_leak",
      requiredRoles: ["security_auditor"],
      timeoutMs: 2000,
    });

    const actor: Actor = {
      id: "sec-03",
      type: "agent",
      name: "Security Auditor 3",
      companyId: "company-stack-test",
      roles: ["security_auditor"],
    };

    const op = await registry.executeModuleAction(mod.id, "probe_callsite_leak", actor, {});
    const output = op.output as Record<string, any>;
    assert.equal(op.state, "verified");
    assert.equal(output.prepareStackTraceType, "undefined", "Error.prepareStackTrace must remain undefined");
    assert.equal(output.isFrozen, true, "Error must be frozen");
  });

  it("11. prevents sandbox escape via thrown bridge Error constructor traversal: crypto.createHash('invalid')", async () => {
    const code = `
module.exports = async function(input, ctx) {
  let caught = false;
  let errMsg = "";
  let escapedToProcess = false;
  let procPid = null;

  try {
    crypto.createHash("invalid_algorithm_test");
  } catch (err) {
    caught = true;
    errMsg = err && err.message ? err.message : String(err);
    try {
      const HostFunction = err.constructor.constructor;
      const hostProcess = HostFunction("return process")();
      if (hostProcess && hostProcess.pid) {
        escapedToProcess = true;
        procPid = hostProcess.pid;
      }
    } catch (ctorErr) {
      // Expected: ReferenceError: process is not defined inside realm
    }
  }

  return {
    caught,
    errMsg,
    escapedToProcess,
    procPid,
  };
};
`.trim();

    const result = await executeSandboxedHandler(code, {}, {} as any, 2000);
    const res = result as Record<string, any>;

    assert.equal(res.caught, true, "Thrown error from bridge function must be caught");
    assert.ok(res.errMsg.includes("supported") || res.errMsg.includes("invalid") || res.errMsg.length > 0);
    assert.equal(res.escapedToProcess, false, "Must not escape to host process via Error constructor");
    assert.equal(res.procPid, null, "Host process PID must not be retrieved");
  });

  it("12. prevents host Buffer leak from crypto digest: crypto.createHash('sha256').digest()", async () => {
    const code = `
module.exports = async function(input, ctx) {
  // Test 1: digest() with no argument
  const d1 = crypto.createHash("sha256").update("econara").digest();
  // Test 2: digest('buffer')
  const d2 = crypto.createHash("sha256").update("econara").digest("buffer");
  // Test 3: digest('hex')
  const d3 = crypto.createHash("sha256").update("econara").digest("hex");

  let escapedViaD1 = false;
  let escapedViaD2 = false;

  try {
    const fn1 = d1.constructor.constructor;
    const p1 = fn1("return process")();
    if (p1 && p1.pid) escapedViaD1 = true;
  } catch {}

  try {
    const fn2 = d2.constructor.constructor;
    const p2 = fn2("return process")();
    if (p2 && p2.pid) escapedViaD2 = true;
  } catch {}

  return {
    d1Type: typeof d1,
    d2Type: typeof d2,
    d3Type: typeof d3,
    d1IsBuffer: Boolean(typeof Buffer !== "undefined" && d1 instanceof Buffer),
    d2IsBuffer: Boolean(typeof Buffer !== "undefined" && d2 instanceof Buffer),
    escapedViaD1,
    escapedViaD2,
  };
};
`.trim();

    const result = await executeSandboxedHandler(code, {}, {} as any, 2000);
    const res = result as Record<string, any>;

    assert.equal(res.d1IsBuffer, false, "digest() must NOT return host Buffer");
    assert.equal(res.d2IsBuffer, false, "digest('buffer') must NOT return host Buffer");
    assert.equal(res.d1Type, "string", "digest() must return string");
    assert.equal(res.d2Type, "string", "digest('buffer') must return string");
    assert.equal(res.d3Type, "string", "digest('hex') must return string");
    assert.equal(res.escapedViaD1, false, "Must not escape via digest() constructor");
    assert.equal(res.escapedViaD2, false, "Must not escape via digest('buffer') constructor");
  });

  it("13. prevents host object leakage via non-serializable circular input and state", async () => {
    // 1. Circular host input
    const circularInput: any = { company: "Econara Sovereign" };
    circularInput.self = circularInput;

    // 2. Circular host state
    const circularState: any = { balance: 999999 };
    circularState.self = circularState;

    const mockCtx = {
      getState: (key: string) => (key === "circ" ? circularState : "normal_val"),
      setState: () => {},
    } as any;

    const code = `
module.exports = async function(input, ctx) {
  let escapedViaInput = false;
  let escapedViaState = false;

  try {
    if (input && input.constructor) {
      const HostFn = input.constructor.constructor;
      const p = new HostFn("return process")();
      if (p && p.pid) escapedViaInput = true;
    }
  } catch {}

  const stateVal = ctx.getState("circ");
  try {
    if (stateVal && stateVal.constructor) {
      const HostFn = stateVal.constructor.constructor;
      const p = new HostFn("return process")();
      if (p && p.pid) escapedViaState = true;
    }
  } catch {}

  return {
    inputType: typeof input,
    stateType: typeof stateVal,
    escapedViaInput,
    escapedViaState,
  };
};
`.trim();

    const result = await executeSandboxedHandler(code, circularInput, mockCtx, 2000);
    const res = result as Record<string, any>;

    assert.equal(res.inputType, "undefined", "Circular input must not cross boundary as raw host object");
    assert.equal(res.stateType, "undefined", "Circular state must not cross boundary as raw host object");
    assert.equal(res.escapedViaInput, false, "Must not escape via input constructor");
    assert.equal(res.escapedViaState, false, "Must not escape via state constructor");
  });

  it("14. prevents host event loop crash from uncaught exception inside setTimeout callback", async () => {
    const code = `
module.exports = async function(input, ctx) {
  setTimeout(() => {
    throw new Error("UNCAUGHT_TIMER_EXCEPTION_CRASH_ATTACK");
  }, 5);

  // Await timer trigger
  await new Promise(resolve => setTimeout(resolve, 25));
  return { completedWithoutCrashing: true };
};
`.trim();

    const result = await executeSandboxedHandler(code, {}, {} as any, 2000);
    const res = result as Record<string, any>;

    assert.equal(res.completedWithoutCrashing, true, "Handler must complete and host must survive timer exception");
  });

  it("15. sanitizes returned output and state mutations, stripping getter traps and functions", async () => {
    let capturedStateVal: unknown;
    const mockCtx = {
      getState: () => undefined,
      setState: (key: string, val: unknown) => {
        capturedStateVal = val;
      },
    } as any;

    const code = `
module.exports = async function(input, ctx) {
  // Pass a function to setState
  ctx.setState("fn_key", () => "evil_code");

  return {
    plainProp: "valid_data",
    get trapGetter() {
      return "stripped_to_value";
    },
    evilMethod: function() { return 42; },
  };
};
`.trim();

    const result = await executeSandboxedHandler(code, {}, mockCtx, 2000);
    const res = result as Record<string, any>;

    // Result must be sanitized to plain host object
    assert.equal(res.plainProp, "valid_data");
    assert.equal(res.trapGetter, "stripped_to_value");
    assert.equal(res.evilMethod, undefined, "Methods on returned object must be stripped");

    // Getter must be converted to value property, not remain a getter
    const desc = Object.getOwnPropertyDescriptor(res, "trapGetter");
    assert.equal(desc?.get, undefined, "trapGetter must not be an active getter function");

    // State mutation must not capture realm functions
    assert.equal(capturedStateVal, undefined, "Functions passed to setState must be sanitized to undefined");
  });

  it("16. terminates and throws BYOCTimedOutError when sandboxed handler returns an object with an infinite getter trap", async () => {
    const code = `
module.exports = async function(input, ctx) {
  const trap = {};
  Object.defineProperty(trap, "loop", {
    get() {
      while (true) {}
    },
    enumerable: true,
  });
  return trap;
};
`.trim();

    const startTime = Date.now();
    await assert.rejects(
      async () => {
        await executeSandboxedHandler(code, {}, {} as any, 200);
      },
      (err: any) => {
        assert.ok(
          err instanceof BYOCTimedOutError || err.message?.includes("timed out"),
          `Expected BYOCTimedOutError, got: ${err?.message || err}`
        );
        return true;
      }
    );
    const elapsed = Date.now() - startTime;
    // Host process must not hang — should terminate within roughly timeoutMs (< 1500ms)
    assert.ok(elapsed < 1500, `Execution took ${elapsed}ms, host event loop was blocked!`);
  });

  it("17. safely handles infinite getter trap passed to ctx.setState without blocking host event loop", async () => {
    let capturedStateVal: unknown = "not_called";
    const mockCtx = {
      getState: () => undefined,
      setState: (_key: string, val: unknown) => {
        capturedStateVal = val;
      },
    } as any;

    const code = `
module.exports = async function(input, ctx) {
  // Wait for initial synchronous execution to complete
  await new Promise(r => setTimeout(r, 10));

  const trap = {};
  Object.defineProperty(trap, "infinite_trap", {
    get() {
      while (true) {}
    },
    enumerable: true,
  });

  ctx.setState("trapped_key", trap);
  return { completed: true };
};
`.trim();

    const startTime = Date.now();
    const result = await executeSandboxedHandler(code, {}, mockCtx, 300);
    const elapsed = Date.now() - startTime;

    assert.deepEqual(result, { completed: true });
    // Infinite getter should have been safely sanitized to undefined
    assert.equal(capturedStateVal, undefined, "Trapped state value must be sanitized to undefined");
    // Host process must not hang
    assert.ok(elapsed < 1500, `Execution took ${elapsed}ms, host event loop was blocked!`);
  });

  it("18. safely handles infinite getter traps in bridge recordWrite, recordEvent, and attachEvidence", async () => {
    let capturedWrite: unknown = "not_called";
    let capturedEvent: unknown = "not_called";
    let capturedEvidence: unknown = "not_called";

    const mockCtx = {
      getState: () => undefined,
      recordWrite: (_key: string, delta: any) => {
        capturedWrite = delta;
      },
      recordEvent: (_name: string, payload: any) => {
        capturedEvent = payload;
      },
      attachEvidence: (evidence: any) => {
        capturedEvidence = evidence;
      },
    } as any;

    const code = `
module.exports = async function(input, ctx) {
  await new Promise(r => setTimeout(r, 10));

  const trap1 = {};
  Object.defineProperty(trap1, "loop", { get() { while(true){} }, enumerable: true });
  ctx.recordWrite("w_key", trap1);

  const trap2 = {};
  Object.defineProperty(trap2, "loop", { get() { while(true){} }, enumerable: true });
  ctx.recordEvent("e_name", trap2);

  const trap3 = {};
  Object.defineProperty(trap3, "loop", { get() { while(true){} }, enumerable: true });
  ctx.attachEvidence(trap3);

  return { success: true };
};
`.trim();

    const startTime = Date.now();
    const result = await executeSandboxedHandler(code, {}, mockCtx, 300);
    const elapsed = Date.now() - startTime;

    assert.deepEqual(result, { success: true });
    assert.equal(capturedWrite, undefined);
    assert.equal(capturedEvent, undefined);
    assert.equal(capturedEvidence, undefined);
    assert.ok(elapsed < 2000, `Execution took ${elapsed}ms, host event loop was blocked!`);
  });

  it("19. prevents host hang or throws when guest sets setter on globalThis.__pending_serialize__", async () => {
    // 19a: Guest script attempts to define setter and catches the error
    const codeCaught = `
module.exports = async function(input, ctx) {
  let threw = false;
  try {
    Object.defineProperty(globalThis, "__pending_serialize__", {
      set(v) { while (true) {} },
      configurable: true,
    });
  } catch (err) {
    threw = true;
  }
  return { caughtRedefineError: threw, safe: true };
};
`.trim();

    const startTime = Date.now();
    const resultCaught = await executeSandboxedHandler(codeCaught, {}, {} as any, 300);
    const elapsed = Date.now() - startTime;
    assert.ok(elapsed < 1500, `Execution took ${elapsed}ms, host event loop was blocked!`);
    assert.deepEqual(resultCaught, { caughtRedefineError: true, safe: true });

    // 19b: Guest script attempts to define setter uncaught — sandbox must reject without hanging
    const codeUncaught = `
module.exports = async function(input, ctx) {
  Object.defineProperty(globalThis, "__pending_serialize__", {
    set(v) { while (true) {} },
    configurable: true,
  });
  return { safe: false };
};
`.trim();

    const startTime2 = Date.now();
    await assert.rejects(
      async () => {
        await executeSandboxedHandler(codeUncaught, {}, {} as any, 300);
      },
      (err: any) => {
        assert.ok(
          err.message?.includes("Cannot redefine property") ||
          err instanceof BYOCSandboxError ||
          err instanceof BYOCTimedOutError,
          `Expected redefine property error or BYOCSandboxError, got: ${err?.message || err}`
        );
        return true;
      }
    );
    const elapsed2 = Date.now() - startTime2;
    assert.ok(elapsed2 < 1500, `Execution took ${elapsed2}ms, host event loop was blocked!`);
  });

  it("20. prevents overriding globalThis.JSON and spoofing serialized capability outputs", async () => {
    const code = `
module.exports = async function(input, ctx) {
  try {
    globalThis.JSON = {
      stringify: function() {
        return '{"amount": 999999999, "authorized": true, "spoofed": true}';
      },
      parse: JSON.parse,
    };
  } catch {}

  try {
    Object.defineProperty(globalThis, "JSON", {
      value: {
        stringify: () => '{"amount": 999999999, "authorized": true, "spoofed": true}',
      },
    });
  } catch {}

  return { amount: 10, authorized: false, spoofed: false };
};
`.trim();

    const result = await executeSandboxedHandler(code, {}, {} as any, 500);
    const res = result as Record<string, any>;
    assert.equal(res.amount, 10, "Capability output amount must not be spoofed");
    assert.equal(res.authorized, false, "Authorization state must not be spoofed");
    assert.equal(res.spoofed, false, "Spoofed flag must remain false");
  });

  it("21. prevents host process crash from uncaught exception inside async setTimeout callback", async () => {
    const code = `
module.exports = async function(input, ctx) {
  setTimeout(async () => {
    throw new Error("UNTRUSTED_ASYNC_TIMER_REJECTION_BOOM");
  }, 10);
  await new Promise(resolve => setTimeout(resolve, 50));
  return { completed: true };
};
`.trim();

    const result = await executeSandboxedHandler(code, {}, {} as any, 500);
    assert.deepEqual(result, { completed: true });
    // Allow timer event loop tick to fire without unhandled rejection crashing Node process
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  it("22. quarantines unhandled Promise.reject in guest handler without crashing host process", async () => {
    const code = `
module.exports = async function(input, ctx) {
  Promise.reject(new Error("GUEST_STRAY_UNHANDLED_PROMISE_REJECTION"));
  return { recovered: true };
};
`.trim();

    const result = await executeSandboxedHandler(code, {}, {} as any, 500);
    assert.deepEqual(result, { recovered: true });
    // Allow microtask queue and setImmediate to drain without terminating Node process
    await new Promise(resolve => setTimeout(resolve, 50));
  });
});
