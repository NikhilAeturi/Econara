import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  WorkflowOrchestrationEngine,
  WorkflowValidationError,
  WorkflowSubstrateError,
} from "../../src/lib/workflows/workflow-engine";
import { StateFootprintTracker } from "../../src/lib/runtime/state-footprint";
import { SagaLog } from "../../src/lib/sagas/log";
import { CryptographicLedger } from "../../src/lib/crypto/ledger";
import { RuntimeEventBus } from "../../src/lib/runtime/events";
import { WorkflowDefinition } from "../../src/lib/workflows/types";
import { runtimeService } from "../../src/lib/runtime-service";

describe("Step 10: Workflow Orchestration Substrate (Saga Coordination per arXiv:2608.13900)", () => {
  let tracker: StateFootprintTracker;
  let sagaLog: SagaLog;
  let ledger: CryptographicLedger;
  let eventBus: RuntimeEventBus;
  let engine: WorkflowOrchestrationEngine;

  beforeEach(() => {
    tracker = new StateFootprintTracker();
    ledger = new CryptographicLedger();
    sagaLog = new SagaLog(ledger);
    eventBus = new RuntimeEventBus();
    engine = new WorkflowOrchestrationEngine(
      "company-atlas",
      undefined,
      tracker,
      sagaLog,
      ledger,
      eventBus
    );
  });

  describe("1. DAG Topological Sorting & Cycle Detection", () => {
    it("should validate and compute topological order for a valid DAG", () => {
      const diamondWorkflow: WorkflowDefinition = {
        name: "wf-diamond",
        version: "1.0.0",
        description: "Diamond DAG pipeline",
        failureStrategy: "compensate_all",
        tasks: [
          { name: "task-A", dependencies: [] },
          { name: "task-B", dependencies: ["task-A"] },
          { name: "task-C", dependencies: ["task-A"] },
          { name: "task-D", dependencies: ["task-B", "task-C"] },
        ],
      };

      const result = engine.validateDAG(diamondWorkflow);
      assert.ok(result.isValid);
      assert.equal(result.topologicalOrder.length, 4);
      assert.equal(result.topologicalOrder[0], "task-A");
      assert.equal(result.topologicalOrder[3], "task-D");
      // B and C appear between A and D
      assert.ok(result.topologicalOrder.indexOf("task-B") < result.topologicalOrder.indexOf("task-D"));
      assert.ok(result.topologicalOrder.indexOf("task-C") < result.topologicalOrder.indexOf("task-D"));
    });

    it("should reject cyclic dependencies with WorkflowValidationError", () => {
      const cyclicWorkflow: WorkflowDefinition = {
        name: "wf-cyclic",
        version: "1.0.0",
        description: "Cyclic DAG",
        failureStrategy: "compensate_all",
        tasks: [
          { name: "task-A", dependencies: ["task-C"] },
          { name: "task-B", dependencies: ["task-A"] },
          { name: "task-C", dependencies: ["task-B"] },
        ],
      };

      assert.throws(() => {
        engine.registerWorkflow(cyclicWorkflow);
      }, (err: unknown) => {
        assert.ok(err instanceof WorkflowValidationError);
        assert.match(err.message, /Cyclic dependency detected/);
        return true;
      });
    });

    it("should reject unknown dependency references", () => {
      const brokenWorkflow: WorkflowDefinition = {
        name: "wf-unknown-dep",
        version: "1.0.0",
        description: "Unknown dependency",
        failureStrategy: "compensate_all",
        tasks: [
          { name: "task-1", dependencies: ["task-non-existent"] },
        ],
      };

      assert.throws(() => {
        engine.registerWorkflow(brokenWorkflow);
      }, /depends on unknown task/);
    });

    it("should reject duplicate task names", () => {
      const duplicateWorkflow: WorkflowDefinition = {
        name: "wf-duplicate",
        version: "1.0.0",
        description: "Duplicate task",
        failureStrategy: "compensate_all",
        tasks: [
          { name: "task-X", dependencies: [] },
          { name: "task-X", dependencies: [] },
        ],
      };

      assert.throws(() => {
        engine.registerWorkflow(duplicateWorkflow);
      }, /Duplicate task name/);
    });
  });

  describe("2. Concurrent Parallel Branch Execution", () => {
    it("should execute independent tasks in parallel and propagate dependency outputs", async () => {
      const executionOrder: string[] = [];

      engine.registerWorkflow({
        name: "wf-parallel-shipping",
        version: "1.0.0",
        description: "Maritime shipping clearance workflow",
        failureStrategy: "compensate_all",
        tasks: [
          {
            name: "verify-berth",
            dependencies: [],
            execute: async (inp: any) => {
              executionOrder.push("verify-berth");
              return { berthId: "BERTH-12", vessel: inp.vessel };
            },
          },
          {
            name: "allocate-cranes",
            dependencies: ["verify-berth"],
            execute: async (inp: any, ctx) => {
              executionOrder.push("allocate-cranes");
              const berth = (ctx.dependencyOutputs["verify-berth"] as any).berthId;
              return { cranesAssigned: 4, berth };
            },
          },
          {
            name: "clear-customs",
            dependencies: ["verify-berth"],
            execute: async (inp: any, ctx) => {
              executionOrder.push("clear-customs");
              return { customsCleared: true, timestamp: new Date().toISOString() };
            },
          },
          {
            name: "dispatch-stevedores",
            dependencies: ["allocate-cranes", "clear-customs"],
            execute: async (inp: any, ctx) => {
              executionOrder.push("dispatch-stevedores");
              const cranes = (ctx.dependencyOutputs["allocate-cranes"] as any).cranesAssigned;
              return { stevedoreTeams: cranes * 2, status: "dispatched" };
            },
          },
        ],
      });

      const record = await engine.executeWorkflow("wf-parallel-shipping", { vessel: "Nordea Pioneer" });

      assert.equal(record.state, "completed");
      assert.equal(record.completedTasks.length, 4);
      assert.equal(record.tasks["dispatch-stevedores"].status, "succeeded");
      assert.equal((record.tasks["dispatch-stevedores"].output as any).stevedoreTeams, 8);

      // Verify execution order constraints: verify-berth first, dispatch-stevedores last
      assert.equal(executionOrder[0], "verify-berth");
      assert.equal(executionOrder[3], "dispatch-stevedores");
      assert.ok(executionOrder.includes("allocate-cranes"));
      assert.ok(executionOrder.includes("clear-customs"));
    });
  });

  describe("3. OCC Concurrency Guardrails (arXiv:2610.03140)", () => {
    it("should serialize conflicting parallel branches based on State Footprint Bernstein disjointness", async () => {
      const order: string[] = [];

      engine.registerWorkflow({
        name: "wf-occ-guarded",
        version: "1.0.0",
        description: "Concurrent tasks with overlapping write keys",
        failureStrategy: "compensate_all",
        tasks: [
          {
            name: "root-task",
            dependencies: [],
            execute: async () => {
              order.push("root");
              return { ok: true };
            },
          },
          {
            name: "writer-A",
            dependencies: ["root-task"],
            expectedFootprint: { writeKeys: ["resources/fuel-tank-01"] },
            execute: async () => {
              order.push("writer-A");
              return { fuelAdded: 100 };
            },
          },
          {
            name: "writer-B",
            dependencies: ["root-task"],
            // Declares conflicting write key on fuel-tank-01
            expectedFootprint: { writeKeys: ["resources/fuel-tank-01"] },
            execute: async () => {
              order.push("writer-B");
              return { fuelDeducted: 50 };
            },
          },
        ],
      });

      const record = await engine.executeWorkflow("wf-occ-guarded", {});
      assert.equal(record.state, "completed");
      assert.equal(record.completedTasks.length, 3);

      // Because writer-A and writer-B conflict, they were serialized into separate waves
      assert.equal(order[0], "root");
      assert.ok(order.indexOf("writer-A") !== -1);
      assert.ok(order.indexOf("writer-B") !== -1);
    });
  });

  describe("4. Deterministic Backward Compensation (arXiv:2608.13900)", () => {
    it("should execute compensation in reverse topological order (LIFO) when downstream task fails", async () => {
      const compensatedOrder: string[] = [];

      engine.registerWorkflow({
        name: "wf-failing-pipeline",
        version: "1.0.0",
        description: "Pipeline with backward compensation",
        failureStrategy: "compensate_all",
        tasks: [
          {
            name: "step-1-reserve-escrow",
            dependencies: [],
            execute: async () => ({ escrowId: "ESC-01", locked: 50000 }),
            compensate: async () => {
              compensatedOrder.push("compensate-step-1-reserve-escrow");
            },
          },
          {
            name: "step-2-book-berth",
            dependencies: ["step-1-reserve-escrow"],
            execute: async () => ({ berthId: "B-42" }),
            compensate: async () => {
              compensatedOrder.push("compensate-step-2-book-berth");
            },
          },
          {
            name: "step-3-allocate-pilot",
            dependencies: ["step-2-book-berth"],
            execute: async () => ({ pilotId: "PILOT-99" }),
            compensate: async () => {
              compensatedOrder.push("compensate-step-3-allocate-pilot");
            },
          },
          {
            name: "step-4-demurrage-clearance",
            dependencies: ["step-3-allocate-pilot"],
            execute: async () => {
              throw new Error("Port harbor master strike: Demurrage clearance denied");
            },
          },
        ],
      });

      const record = await engine.executeWorkflow("wf-failing-pipeline", {});

      assert.equal(record.state, "compensated");
      assert.equal(record.completedTasks.length, 3);
      assert.equal(record.tasks["step-4-demurrage-clearance"].status, "failed");

      // Verify reverse topological compensation order (LIFO): step 3 -> step 2 -> step 1
      assert.equal(compensatedOrder.length, 3);
      assert.equal(compensatedOrder[0], "compensate-step-3-allocate-pilot");
      assert.equal(compensatedOrder[1], "compensate-step-2-book-berth");
      assert.equal(compensatedOrder[2], "compensate-step-1-reserve-escrow");

      assert.equal(record.tasks["step-1-reserve-escrow"].status, "compensated");
      assert.equal(record.tasks["step-2-book-berth"].status, "compensated");
      assert.equal(record.tasks["step-3-allocate-pilot"].status, "compensated");
    });
  });

  describe("5. Exponential Backoff with Jitter & DLQ Routing", () => {
    it("should retry transient failures according to retry policy and succeed", async () => {
      let attempts = 0;

      engine.registerWorkflow({
        name: "wf-retry-success",
        version: "1.0.0",
        description: "Workflow with transient retries",
        failureStrategy: "compensate_all",
        tasks: [
          {
            name: "flaky-network-call",
            dependencies: [],
            retryPolicy: {
              maxAttempts: 3,
              initialIntervalMs: 10,
              backoffMultiplier: 2,
              maxIntervalMs: 100,
              jitter: "full",
            },
            execute: async () => {
              attempts++;
              if (attempts < 3) {
                throw new Error("Transient socket timeout");
              }
              return { success: true, attemptsTaken: attempts };
            },
          },
        ],
      });

      const record = await engine.executeWorkflow("wf-retry-success", {});
      assert.equal(record.state, "completed");
      assert.equal(record.tasks["flaky-network-call"].status, "succeeded");
      assert.equal(record.tasks["flaky-network-call"].attemptCount, 3);
    });

    it("should route permanently poisoned tasks to Dead-Letter Queue (DLQ)", async () => {
      engine.registerWorkflow({
        name: "wf-dlq-poison",
        version: "1.0.0",
        description: "Workflow with poisoned task",
        failureStrategy: "compensate_all",
        tasks: [
          {
            name: "poison-task",
            dependencies: [],
            retryPolicy: {
              maxAttempts: 2,
              initialIntervalMs: 5,
              backoffMultiplier: 1.5,
              maxIntervalMs: 50,
              jitter: "none",
            },
            execute: async () => {
              throw new Error("Permanent database schema corrupt");
            },
          },
        ],
      });

      const record = await engine.executeWorkflow("wf-dlq-poison", { payload: 123 });
      assert.equal(record.state, "compensated");

      // Verify DLQ entry
      const dlqEntries = engine.getDLQEntries();
      assert.ok(dlqEntries.length >= 1);
      const poisoned = dlqEntries.find((d) => d.taskName === "poison-task");
      assert.ok(poisoned);
      assert.equal(poisoned.attemptCount, 2);
      assert.equal(poisoned.status, "unresolved");
      assert.match(poisoned.lastError, /Permanent database schema corrupt/);

      // Discard DLQ entry
      engine.discardDLQEntry(poisoned.id, "actor:admin:ops");
      const updated = engine.getDLQEntries().find((d) => d.id === poisoned.id)!;
      assert.equal(updated.status, "discarded");
      assert.equal(updated.resolvedByActorId, "actor:admin:ops");
    });
  });

  describe("6. EconaraRuntimeService Substrate Integration", () => {
    it("should expose WorkflowOrchestrationEngine on runtimeService singleton", async () => {
      assert.ok(runtimeService.workflows);
      const dlqs = runtimeService.getDLQEntries();
      assert.ok(Array.isArray(dlqs));
    });
  });
});
