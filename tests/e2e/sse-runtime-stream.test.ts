import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { verifySignature } from "../../src/lib/crypto/keys";
import { Actor } from "../../src/lib/kernel/types";
import { randomUUID } from "node:crypto";
import { z } from "zod";

/**
 * Helper to read SSE events from a Web Stream Response until a condition is met
 */
async function readSSEStream(
  response: Response,
  options: {
    maxEvents?: number;
    timeoutMs?: number;
    stopPredicate?: (event: { event: string; data: any; id?: string }) => boolean;
  } = {}
): Promise<Array<{ event: string; data: any; id?: string }>> {
  if (!response.body) {
    throw new Error("Response body is null");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events: Array<{ event: string; data: any; id?: string }> = [];
  let buffer = "";

  const timeoutMs = options.timeoutMs ?? 5000;
  const deadline = Date.now() + timeoutMs;

  try {
    while (Date.now() < deadline) {
      const remaining = Math.max(10, deadline - Date.now());
      let deadlineTimer: ReturnType<typeof setTimeout>;
      const timeout = new Promise<{ done: true; value: undefined }>((resolve) => {
        deadlineTimer = setTimeout(() => resolve({ done: true, value: undefined }), remaining);
      });
      const res = await Promise.race([reader.read(), timeout]).finally(() => clearTimeout(deadlineTimer));
      if (res.done && !res.value) {
        break;
      }

      if (res.value) {
        buffer += decoder.decode(res.value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";

        for (const part of parts) {
          if (!part.trim()) continue;
          let currentEvent = "message";
          let currentData = "";
          let currentId: string | undefined = undefined;

          for (const line of part.split("\n")) {
            if (line.startsWith("event: ")) {
              currentEvent = line.slice(7).trim();
            } else if (line.startsWith("data: ")) {
              currentData += line.slice(6);
            } else if (line.startsWith("id: ")) {
              currentId = line.slice(4).trim();
            }
          }

          if (currentData) {
            try {
              const parsed = JSON.parse(currentData);
              const item = { event: currentEvent, data: parsed, id: currentId };
              events.push(item);

              if (options.stopPredicate && options.stopPredicate(item)) {
                return events;
              }
              if (options.maxEvents && events.length >= options.maxEvents) {
                return events;
              }
            } catch {
              // Ignore unparseable
            }
          }
        }
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel error
    }
  }

  return events;
}

describe("E2E: Real-Time SSE Runtime Stream & Event Bus Hub", () => {
  let GET: typeof import("../../src/app/api/runtime/stream/route")["GET"];
  let runtimeService: typeof import("../../src/lib/runtime-service")["runtimeService"];
  before(async () => {
    const previousSecret = process.env.ECONARA_MARITIME_WEBHOOK_SECRET;
    process.env.ECONARA_MARITIME_WEBHOOK_SECRET = randomUUID();
    try {
      ({ GET } = await import("../../src/app/api/runtime/stream/route"));
      ({ runtimeService } = await import("../../src/lib/runtime-service"));
    } finally {
      if (previousSecret === undefined) delete process.env.ECONARA_MARITIME_WEBHOOK_SECRET;
      else process.env.ECONARA_MARITIME_WEBHOOK_SECRET = previousSecret;
    }
    const runtime = await runtimeService.ready();
    runtime.registerResource({
      id: "telematics-bandwidth", name: "Telemetry bandwidth", type: "capacity", unit: "kbps",
      totalCapacity: 4096, availableCapacity: 4096,
    });
    await runtime.ledger.whenDurable();
  });
  it("establishes SSE stream returning standard RFC 8895 headers and handshake event", async () => {
    const ac = new AbortController();
    const req = new Request("http://localhost:3000/api/runtime/stream", {
      signal: ac.signal,
    });

    const res = await GET(req);

    assert.equal(res.status, 200);
    assert.ok(res.headers.get("content-type")?.includes("text/event-stream"));
    assert.ok(res.headers.get("cache-control")?.includes("no-cache"));
    assert.equal(res.headers.get("connection"), "keep-alive");

    const events = await readSSEStream(res, {
      maxEvents: 1,
      timeoutMs: 2000,
      stopPredicate: (e) => e.event === "connected",
    });

    ac.abort();

    assert.ok(events.length >= 1);
    const connectedEvt = events.find((e) => e.event === "connected");
    assert.ok(connectedEvt, "Must receive connected event");
    assert.equal(connectedEvt.data.status, "connected");
    assert.equal(connectedEvt.data.companyId, runtimeService.companyId);
    assert.ok(connectedEvt.data.timestamp);
  });

  it("emits live typed fsm_transition events across 10-state FSM pipeline", async () => {
    const ac = new AbortController();
    const req = new Request("http://localhost:3000/api/runtime/stream", {
      signal: ac.signal,
    });
    const res = await GET(req);

    const testSensorId = `SNS-TEST-${randomUUID().slice(0, 8)}`;
    const operatorActor: Actor = {
      id: "agent-telemetry-test",
      type: "system",
      name: "IoT Telematics Test Worker",
      companyId: runtimeService.companyId,
      roles: ["telematics_daemon"],
    };

    // Begin reading stream in background
    const readPromise = readSSEStream(res, {
      timeoutMs: 4000,
      stopPredicate: (e) =>
        e.event === "fsm_transition" &&
        e.data.toState === "verified",
    });

    // Execute genuine operation pipeline with complete schema inputs
    const opRecord = await runtimeService.invokeCapability(
      "carbon_emissions_ingest",
      operatorActor,
      {
        sensorId: testSensorId,
        vesselId: "IMO-9821433",
        fuelBurnKg: 420.5,
        co2EmittedTons: 1.33,
        coordinates: { lat: 51.95, lon: 4.14 },
      }
    );

    const events = await readPromise;
    ac.abort();

    assert.equal(opRecord.state, "verified");

    const fsmEvents = events.filter(
      (e) => e.event === "fsm_transition" && e.data.operationId === opRecord.id
    );

    assert.ok(fsmEvents.length >= 2, "Must emit multiple FSM transitions");
    const states = fsmEvents.map((e) => e.data.toState);
    assert.ok(states.includes("authorized") || states.includes("proposed"));
    assert.ok(states.includes("executing"));
    assert.ok(states.includes("verified"));
  });

  it("emits signed cryptographic ledger blocks with sequence numbers and SHA-256 hashes", async () => {
    const ac = new AbortController();
    const req = new Request("http://localhost:3000/api/runtime/stream", {
      signal: ac.signal,
    });
    const res = await GET(req);

    const readPromise = readSSEStream(res, {
      timeoutMs: 4000,
      stopPredicate: (e) => e.event === "ledger_block",
    });

    // Append genuine entry
    const entry = runtimeService.runtime.ledger.append("AUDIT_COMPLIANCE_BEACON", {
      beaconId: `beacon-${randomUUID().slice(0, 6)}`,
      verifiedAt: new Date().toISOString(),
    });

    const events = await readPromise;
    ac.abort();

    const ledgerEvents = events.filter(
      (e) => e.event === "ledger_block" && e.data.hash === entry.hash
    );

    assert.ok(ledgerEvents.length >= 1, "Must stream newly appended ledger block");
    const blockEvt = ledgerEvents[0];
    assert.equal(blockEvt.data.sequence, entry.sequence);
    assert.equal(blockEvt.data.hash, entry.hash);
    assert.equal(blockEvt.data.previousHash, entry.previousHash);
    assert.equal(blockEvt.data.payloadType, "AUDIT_COMPLIANCE_BEACON");
    assert.ok(blockEvt.data.signerPublicKey, "Must include signer public key");
    assert.ok(blockEvt.data.signature, "Must include Ed25519 signature");

    // Cryptographically verify signature
    const isValid = verifySignature(
      blockEvt.data.hash,
      blockEvt.data.signature,
      blockEvt.data.signerPublicKey
    );
    assert.equal(isValid, true, "Ed25519 signature over block hash must be authentic and valid");
  });

  it("emits governance approval queue updates and handles live human approval execution", async () => {
    const ac = new AbortController();
    const req = new Request("http://localhost:3000/api/runtime/stream", {
      signal: ac.signal,
    });
    const res = await GET(req);

    const settlementAgent: Actor = {
      id: "agent-settlement-bot-test",
      type: "agent",
      name: "Settlement Bot Test",
      companyId: runtimeService.companyId,
      roles: ["settlement_agent"],
    };

    const approverActor: Actor = {
      id: "human-officer-999",
      type: "human",
      name: "Elena Rostova (Compliance Director)",
      companyId: runtimeService.companyId,
      roles: ["finance_director", "compliance_officer"],
    };

    const actionName = "test-capacity-approval";
    runtimeService.runtime.registerAction({
      name: actionName, version: "1", description: "Allocate capacity with human approval",
      schema: z.object({ amount: z.number().positive() }),
      policy: {
        whoMayRequest: { requiredRoles: ["settlement_agent"], maxAutonomousAmount: 10 },
        whoMayApprove: { requiredRoles: ["compliance_officer"] },
      },
      execute: async ({ amount }) => ({ allocated: amount }),
    });

    const readEventsPromise = readSSEStream(res, {
      timeoutMs: 5000,
      stopPredicate: (e) => e.event === "governance_update" && e.data.status === "approved",
    });
    const pendingOp = await runtimeService.runtime.requestOperation({
      actionName, actor: settlementAgent, input: { amount: 20 },
      idempotencyKey: `idem-gov-${randomUUID()}`,
    });
    assert.equal(pendingOp.state, "pending_approval");

    // Wait briefly for pending event to stream
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Retrieve pending approval from governance queue
    const pendingList = runtimeService.runtime.governance.listPending();
    const approvalReq = pendingList.find((r) => r.operationId === pendingOp.id);
    assert.ok(approvalReq, "Approval request must be in governance queue");

    // Approve the operation
    const approvalResult = await runtimeService.approveOperation(
      approvalReq.id,
      approverActor
    );
    assert.ok(
      "success" in approvalResult
        ? approvalResult.success
        : (approvalResult as any).status === "approved"
    );

    const events = await readEventsPromise;
    ac.abort();

    const govPending = events.find(
      (e) =>
        e.event === "governance_update" &&
        e.data.operationId === pendingOp.id &&
        e.data.status === "pending"
    );
    assert.ok(govPending, "Must emit governance_update with status pending");
    assert.equal(govPending.data.actionName, actionName);

    const govApproved = events.find(
      (e) =>
        e.event === "governance_update" &&
        e.data.operationId === pendingOp.id &&
        e.data.status === "approved"
    );
    assert.ok(govApproved, "Must emit governance_update with status approved");
    assert.equal(govApproved.data.approver.name, approverActor.name);
  });

  it("emits resource capacity updates and strictly verifies C_tot = C_avail + C_res invariant", async () => {
    const ac = new AbortController();
    const req = new Request("http://localhost:3000/api/runtime/stream", {
      signal: ac.signal,
    });
    const res = await GET(req);

    const readPromise = readSSEStream(res, {
      timeoutMs: 4000,
      stopPredicate: (e) =>
        e.event === "capacity_update" && e.data.resourceId === "gpu-h100-hours",
    });

    runtimeService.runtime.registerResource({
      id: "gpu-h100-hours", name: "Compute hours", type: "compute", unit: "hours",
      totalCapacity: 40, availableCapacity: 40,
    });

    const events = await readPromise;
    ac.abort();

    const capacityEvents = events.filter(
      (e) => e.event === "capacity_update" && e.data.resourceId === "gpu-h100-hours"
    );

    assert.ok(capacityEvents.length >= 1, "Must stream capacity update event");
    for (const capEvt of capacityEvents) {
      assert.equal(capEvt.data.invariantVerified, true);
      const total = capEvt.data.totalCapacity;
      const avail = capEvt.data.availableCapacity;
      const resv = capEvt.data.reservedCapacity;
      const delta = Math.abs(total - (avail + resv));
      assert.ok(
        delta < 1e-9,
        `Conservation law C_tot = C_avail + C_res must hold within 1e-9 (delta: ${delta})`
      );
    }
  });

  it("cleans up event listeners without memory leaks when client aborts connection", async () => {
    const targetBus = runtimeService.eventBus;
    const initialListenerCount = targetBus.listenerCount("fsm_transition");

    const ac = new AbortController();
    const req = new Request("http://localhost:3000/api/runtime/stream", {
      signal: ac.signal,
    });
    const res = await GET(req);

    assert.equal(res.status, 200);
    // Listener was attached
    assert.equal(
      targetBus.listenerCount("fsm_transition"),
      initialListenerCount + 1
    );

    // Client disconnects
    ac.abort();

    // Small delay for microtask event propagation
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Listener count must return cleanly to baseline
    assert.equal(
      targetBus.listenerCount("fsm_transition"),
      initialListenerCount,
      "Aborted connection must clean up all registered event listeners"
    );
  });

  it("supports concurrent multi-client broadcast without crosstalk", async () => {
    const ac1 = new AbortController();
    const ac2 = new AbortController();

    const res1 = await GET(
      new Request("http://localhost:3000/api/runtime/stream", { signal: ac1.signal })
    );
    const res2 = await GET(
      new Request("http://localhost:3000/api/runtime/stream", { signal: ac2.signal })
    );

    const testMarker = `BROADCAST-${randomUUID().slice(0, 8)}`;

    const p1 = readSSEStream(res1, {
      timeoutMs: 4000,
      stopPredicate: (e) =>
        e.event === "ledger_block" && e.data.block?.payload?.marker === testMarker,
    });
    const p2 = readSSEStream(res2, {
      timeoutMs: 4000,
      stopPredicate: (e) =>
        e.event === "ledger_block" && e.data.block?.payload?.marker === testMarker,
    });

    runtimeService.runtime.ledger.append("MULTI_CLIENT_BROADCAST_TEST", {
      marker: testMarker,
      timestamp: new Date().toISOString(),
    });

    const [events1, events2] = await Promise.all([p1, p2]);
    ac1.abort();
    ac2.abort();

    const e1 = events1.find(
      (e) => e.event === "ledger_block" && e.data.block?.payload?.marker === testMarker
    );
    const e2 = events2.find(
      (e) => e.event === "ledger_block" && e.data.block?.payload?.marker === testMarker
    );

    assert.ok(e1, "Client 1 must receive the broadcast event");
    assert.ok(e2, "Client 2 must receive the broadcast event");
    assert.equal(e1.data.hash, e2.data.hash, "Both clients must receive identical hash");
  });

  it("replays historical ledger blocks when Last-Event-ID header is provided", async () => {
    // Append a block to ledger
    const marker = `REPLAY-${randomUUID().slice(0, 6)}`;
    const appended = runtimeService.runtime.ledger.append("REPLAY_TEST_ENTRY", {
      marker,
      timestamp: new Date().toISOString(),
    });

    // Connect with Last-Event-ID set to sequence - 1
    const ac = new AbortController();
    const req = new Request("http://localhost:3000/api/runtime/stream", {
      headers: { "Last-Event-ID": String(appended.sequence - 1) },
      signal: ac.signal,
    });

    const res = await GET(req);

    const events = await readSSEStream(res, {
      timeoutMs: 3000,
      stopPredicate: (e) =>
        e.event === "ledger_block" && e.data.sequence === appended.sequence,
    });

    ac.abort();

    const replayed = events.find(
      (e) => e.event === "ledger_block" && e.data.sequence === appended.sequence
    );
    assert.ok(replayed, "Must replay historical block with sequence > Last-Event-ID");
    assert.equal(replayed.data.hash, appended.hash);
  });

  it("emits heartbeat ping events across active stream", async () => {
    const ac = new AbortController();
    const req = new Request("http://localhost:3000/api/runtime/stream", {
      signal: ac.signal,
    });
    const res = await GET(req);

    const readPromise = readSSEStream(res, {
      timeoutMs: 3000,
      stopPredicate: (e) => e.event === "heartbeat",
    });

    // Manually emit heartbeat on event bus
    runtimeService.eventBus.emitHeartbeat({
      timestamp: new Date().toISOString(),
      uptimeSeconds: 120,
    });

    const events = await readPromise;
    ac.abort();

    const heartbeatEvt = events.find((e) => e.event === "heartbeat");
    assert.ok(heartbeatEvt, "Must deliver heartbeat event");
    assert.ok(heartbeatEvt.data.timestamp);
  });

  it("leaves 0 lingering listeners on runtime event bus when request is pre-aborted or cancelled", async () => {
    const targetBus = runtimeService.eventBus;
    const initialFsm = targetBus.listenerCount("fsm_transition");
    const initialLedger = targetBus.listenerCount("ledger_block");
    const initialGov = targetBus.listenerCount("governance_update");
    const initialCap = targetBus.listenerCount("capacity_update");
    const initialHeartbeat = targetBus.listenerCount("heartbeat");

    // 1. Pre-aborted request
    const ac = new AbortController();
    ac.abort();
    const req = new Request("http://localhost:3000/api/runtime/stream", { signal: ac.signal });

    await GET(req);
    await new Promise((r) => setTimeout(r, 50));

    assert.equal(targetBus.listenerCount("fsm_transition"), initialFsm, "fsm_transition listeners must not leak");
    assert.equal(targetBus.listenerCount("ledger_block"), initialLedger, "ledger_block listeners must not leak");
    assert.equal(targetBus.listenerCount("governance_update"), initialGov, "governance_update listeners must not leak");
    assert.equal(targetBus.listenerCount("capacity_update"), initialCap, "capacity_update listeners must not leak");
    assert.equal(targetBus.listenerCount("heartbeat"), initialHeartbeat, "heartbeat listeners must not leak");

    // 2. Abort during active stream
    const acActive = new AbortController();
    const reqActive = new Request("http://localhost:3000/api/runtime/stream", { signal: acActive.signal });
    const resActive = await GET(reqActive);
    assert.ok(resActive.body);

    // Verify listeners attached
    assert.equal(targetBus.listenerCount("fsm_transition"), initialFsm + 1);

    // Abort connection
    acActive.abort();
    await new Promise((r) => setTimeout(r, 50));

    // Verify listeners cleaned up
    assert.equal(targetBus.listenerCount("fsm_transition"), initialFsm, "Active stream abort must clean up listeners");
  });

  it("executes multiple reserve/release and reserve/commit cycles with cent amounts without invariant crash", async () => {
    const testResourceId = `usd-cent-${randomUUID().slice(0, 8)}`;
    runtimeService.runtime.worldModel.registerResource({
      id: testResourceId,
      name: "USD Cent Test",
      type: "currency",
      unit: "USD",
      totalCapacity: 1000,
      availableCapacity: 1000,
    });

    // Cycle 1: Reserve 0.01 and 0.02, then release both (triggering IEEE-754 subtraction residue)
    const r1 = runtimeService.runtime.worldModel.reserve(testResourceId, 0.01, "op-cent-1");
    const r2 = runtimeService.runtime.worldModel.reserve(testResourceId, 0.02, "op-cent-2");
    runtimeService.runtime.worldModel.releaseReservation(r1.id);
    runtimeService.runtime.worldModel.releaseReservation(r2.id);

    const resAfterRelease = runtimeService.runtime.worldModel.getResource(testResourceId);
    assert.ok(resAfterRelease);
    assert.equal(resAfterRelease.reservedCapacity, 0);
    assert.equal(resAfterRelease.availableCapacity, 1000);
    assert.equal(resAfterRelease.totalCapacity, 1000);

    // Cycle 2: Reserve 0.01 and 0.02, then commit both
    const r3 = runtimeService.runtime.worldModel.reserve(testResourceId, 0.01, "op-cent-3");
    const r4 = runtimeService.runtime.worldModel.reserve(testResourceId, 0.02, "op-cent-4");
    runtimeService.runtime.worldModel.commitReservation(r3.id);
    runtimeService.runtime.worldModel.commitReservation(r4.id);

    const resAfterCommit = runtimeService.runtime.worldModel.getResource(testResourceId);
    assert.ok(resAfterCommit);
    assert.equal(resAfterCommit.reservedCapacity, 0);
    assert.equal(resAfterCommit.availableCapacity, 999.97);
    assert.equal(resAfterCommit.totalCapacity, 999.97);
  });

  it("emits capacity_update with operationType register when dynamic resource is registered via worldModel", async () => {
    const ac = new AbortController();
    const req = new Request("http://localhost:3000/api/runtime/stream", {
      signal: ac.signal,
    });
    const res = await GET(req);

    const newResId = `dynamic-res-${randomUUID().slice(0, 8)}`;

    const readPromise = readSSEStream(res, {
      timeoutMs: 4000,
      stopPredicate: (e) =>
        e.event === "capacity_update" &&
        e.data.resourceId === newResId &&
        e.data.operationType === "register",
    });

    // Dynamically register a new resource in the runtime's world model
    runtimeService.runtime.worldModel.registerResource({
      id: newResId,
      name: "Dynamic Cloud Compute Unit",
      type: "compute",
      unit: "vCPU-hours",
      totalCapacity: 5000,
      availableCapacity: 5000,
    });

    const events = await readPromise;
    ac.abort();

    const regEvent = events.find(
      (e) =>
        e.event === "capacity_update" &&
        e.data.resourceId === newResId &&
        e.data.operationType === "register"
    );

    assert.ok(regEvent, "Must receive capacity_update event with operationType register");
    assert.equal(regEvent.data.resourceId, newResId);
    assert.equal(regEvent.data.resourceName, "Dynamic Cloud Compute Unit");
    assert.equal(regEvent.data.totalCapacity, 5000);
    assert.equal(regEvent.data.availableCapacity, 5000);
    assert.equal(regEvent.data.reservedCapacity, 0);
    assert.equal(regEvent.data.invariantVerified, true);
  });

  it("enforces scale-aware invariant conservation on large capacity resources (>= 100M units)", () => {
    const largeResId = `large-treasury-${randomUUID().slice(0, 8)}`;
    runtimeService.runtime.worldModel.registerResource({
      id: largeResId,
      name: "Large Treasury Stock",
      type: "currency",
      unit: "USD",
      totalCapacity: 100_000_000,
      availableCapacity: 100_000_000,
    });

    for (let i = 0; i < 20; i++) {
      const r = runtimeService.runtime.worldModel.reserve(largeResId, 123.456, `large-op-${i}`);
      runtimeService.runtime.worldModel.commitReservation(r.id);
    }

    const state = runtimeService.runtime.worldModel.getResource(largeResId);
    assert.ok(state);
    assert.equal(state.reservedCapacity, 0);
    assert.ok(state.availableCapacity > 0);
    assert.equal(state.totalCapacity, state.availableCapacity);
  });
});
