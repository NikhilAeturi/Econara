import assert from "node:assert/strict";
import { test } from "node:test";
import { WorkflowOrchestrationEngine, WorkflowSubstrateError } from "../../src/lib/workflows/workflow-engine";

test("a timed-out task cannot execute twice while its original attempt is still running", async () => {
  const engine = new WorkflowOrchestrationEngine("company");
  let done!: (value: string) => void;
  let calls = 0;
  let signal: AbortSignal | undefined;
  engine.registerWorkflow({ name: "reconcile", version: "1", description: "Inspect completion", failureStrategy: "compensate_all",
    tasks: [{ name: "step", dependencies: [], timeoutMs: 10,
      execute: async (_input, context) => { calls++; signal = context.signal; return new Promise<string>(resolve => { done = resolve; }); },
      reconcile: async () => ({ status: "completed", output: "written" }) }] });
  const run = await engine.executeWorkflow("reconcile", {});
  assert.equal(signal?.aborted, true); assert.equal(run.waitingReason, "task_timeout");
  await assert.rejects(engine.resumeWorkflow(run.workflowId), /still settling/);
  done("written"); await new Promise(resolve => setImmediate(resolve));
  const restored = await engine.resumeWorkflow(run.workflowId);
  assert.equal(restored.state, "completed"); assert.equal(calls, 1);
});

test("task retries use the configured transient error codes", async () => {
  for (const [code, expected] of [["PERMANENT", 1], ["TRANSIENT", 3]] as const) {
    const engine = new WorkflowOrchestrationEngine("company"); let calls = 0;
    engine.registerWorkflow({ name: "classify", version: "1", description: "Classify failure", failureStrategy: "fail_fast", tasks: [{
      name: "task", dependencies: [], retryPolicy: { maxAttempts: 3, initialIntervalMs: 0, maxIntervalMs: 0, jitter: "none", backoffMultiplier: 1, retryableErrorCodes: ["TRANSIENT"] },
      execute: async () => { calls++; throw new WorkflowSubstrateError("upstream", code); },
    }] });
    const run = await engine.executeWorkflow("classify", {});
    assert.equal(run.state, "failed"); assert.equal(calls, expected); assert.equal(engine.getDLQEntries()[0].attemptCount, expected);
  }
});
