import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { FileWALStorageAdapter } from "../../src/lib/runtime/storage";

test("a second writer is rejected, and a completed task is reconciled after a process crash", async () => {
  const directory = await mkdtemp(join(tmpdir(), "econara-recovery-"));
  const effectPath = join(directory, "fulfilled.txt");
  const companyId = "recovery-test-company";
  const child = spawn(process.execPath, ["--import", "tsx", "-e", `
    const { ManagedCompanyRuntime } = require("./src/lib/runtime/action-runtime.ts");
    const { writeFile } = require("node:fs/promises");
    process.on("message", () => {});
    const [storageDir, companyId, effectPath] = process.argv.slice(1);
    const runtime = new ManagedCompanyRuntime(companyId, { storageDir });
    runtime.workflows.registerWorkflow({
      name: "fulfilled-order", version: "1", description: "Recover an acknowledged delivery",
      failureStrategy: "hold_for_manual_intervention",
      tasks: [
        { name: "deliver", dependencies: [], execute: async (_, context) => {
          await writeFile(effectPath, context.idempotencyKey, { flag: "wx" });
          process.send({ id: context.workflowId, key: context.idempotencyKey });
          await new Promise(() => {});
        } },
        { name: "confirm", dependencies: ["deliver"], execute: async () => "confirmed" },
      ],
    });
    runtime.workflows.executeWorkflow("fulfilled-order", {}).catch((error) => {
      process.send({ error: String(error) });
      process.exitCode = 1;
      process.disconnect();
    });
  `, directory, companyId, effectPath], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exit = once(child, "exit");
    child.kill("SIGKILL");
    await exit;
  };
  const competingWriter = new FileWALStorageAdapter({ storageDir: directory });
  let runtime: ManagedCompanyRuntime | undefined;
  try {
    const [message]: [{ id: string; key: string; error?: string }] =
      await once(child, "message", { signal: AbortSignal.timeout(10_000) }) as [{ id: string; key: string; error?: string }];
    assert.equal(message.error, undefined);
    await assert.rejects(competingWriter.init(), { code: "ECONARA_STORAGE_BUSY" });
    await stop();

    runtime = new ManagedCompanyRuntime(companyId, { storageDir: directory });
    await runtime.rehydrateFromStorage();
    assert.equal(runtime.workflows.getExecution(message.id)?.state, "paused");
    let replayed = false;
    runtime.workflows.registerWorkflow({
      name: "fulfilled-order", version: "1", description: "Recover an acknowledged delivery",
      failureStrategy: "hold_for_manual_intervention",
      tasks: [
        {
          name: "deliver", dependencies: [],
          execute: async () => { replayed = true; return "unexpected repeat"; },
          reconcile: async (_, context) => {
            assert.equal(context.idempotencyKey, message.key);
            return (await readFile(effectPath, "utf8")) === context.idempotencyKey
              ? { status: "completed", output: "delivered" }
              : { status: "pending", reason: "Delivery outcome unavailable." };
          },
        },
        {
          name: "confirm", dependencies: ["deliver"],
          execute: async (_, context) => {
            assert.equal(context.dependencyOutputs.deliver, "delivered");
            return "confirmed";
          },
        },
      ],
    });
    const [recovered, duplicate] = await Promise.allSettled([
      runtime.workflows.resumeWorkflow(message.id), runtime.workflows.resumeWorkflow(message.id),
    ]);
    assert.equal(duplicate.status, "rejected");
    assert.ok(recovered.status === "fulfilled");
    assert.equal(recovered.value.state, "completed");
    assert.deepEqual(recovered.value.completedTasks, ["deliver", "confirm"]);
    assert.equal(replayed, false);

    await runtime.close();
    runtime = new ManagedCompanyRuntime(companyId, { storageDir: directory });
    await runtime.rehydrateFromStorage();
    assert.equal(runtime.workflows.getExecution(message.id)?.state, "completed");
    assert.equal(runtime.ledger.verifyIntegrity().isValid, true);
  } finally {
    await stop();
    await competingWriter.close();
    await runtime?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("recovery preserves fully framed corruption for diagnosis", async () => {
  const directory = await mkdtemp(join(tmpdir(), "econara-wal-integrity-"));
  let runtime: ManagedCompanyRuntime | undefined;
  const reader = new FileWALStorageAdapter({ storageDir: directory });
  try {
    runtime = new ManagedCompanyRuntime("integrity-test-company", { storageDir: directory });
    await runtime.ledger.appendDurable("COMMITTED", { value: 10 });
    await runtime.close();
    const path = join(directory, "ledger.wal");
    const corrupted = await readFile(path);
    corrupted[corrupted.length - 2] ^= 1;
    await writeFile(path, corrupted);
    await assert.rejects(reader.readBlocks(), /checksum/);
    assert.deepEqual(await readFile(path), corrupted);
  } finally {
    await reader.close();
    await runtime?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("an interrupted compensation resumes from an observed reversal", async () => {
  const directory = await mkdtemp(join(tmpdir(), "econara-compensation-"));
  const companyId = "compensation-test-company";
  const restoredPath = join(directory, "restored.txt");
  const child = spawn(process.execPath, ["--import", "tsx", "-e", `
    const { ManagedCompanyRuntime } = require("./src/lib/runtime/action-runtime.ts");
    const { rename, writeFile } = require("node:fs/promises");
    const { join } = require("node:path");
    process.on("message", () => {});
    const [storageDir, companyId] = process.argv.slice(1);
    const runtime = new ManagedCompanyRuntime(companyId, { storageDir });
    const heldPath = join(storageDir, "held.txt");
    runtime.workflows.registerWorkflow({
      name: "staged-reservation", version: "1", description: "Release a reservation after a rejected confirmation",
      failureStrategy: "compensate_all",
      tasks: [
        { name: "reserve", dependencies: [], execute: async () => { await writeFile(heldPath, "held"); return "reserved"; },
          compensate: async (_, __, context) => {
            await rename(heldPath, join(storageDir, "restored.txt"));
            process.send({ id: context.workflowId, key: context.idempotencyKey });
            await new Promise(() => {});
          } },
        { name: "confirm", dependencies: ["reserve"], execute: async () => { throw new Error("Confirmation rejected"); } },
      ],
    });
    runtime.workflows.executeWorkflow("staged-reservation", {}).catch((error) => {
      process.send({ error: String(error) });
      process.exitCode = 1;
      process.disconnect();
    });
  `, directory, companyId], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exit = once(child, "exit");
    child.kill("SIGKILL");
    await exit;
  };

  let runtime: ManagedCompanyRuntime | undefined;
  try {
    const [message] = await once(child, "message", { signal: AbortSignal.timeout(10_000) }) as [{ id: string; key: string; error?: string }];
    assert.equal(message.error, undefined);
    await stop();
    runtime = new ManagedCompanyRuntime(companyId, { storageDir: directory });
    await runtime.rehydrateFromStorage();
    assert.equal(runtime.workflows.getExecution(message.id)?.interruptedDuring, "compensation");
    runtime.workflows.registerWorkflow({
      name: "staged-reservation", version: "1", description: "Release a reservation after a rejected confirmation",
      failureStrategy: "compensate_all",
      tasks: [
        {
          name: "reserve", dependencies: [],
          execute: async () => { throw new Error("Reservation replayed"); },
          compensate: async () => { throw new Error("Reversal replayed"); },
          reconcileCompensation: async (_, outcome, context) => {
            assert.equal(context.idempotencyKey, message.key);
            assert.equal(outcome, "reserved");
            return (await readFile(restoredPath, "utf8")) === "held"
              ? { status: "completed", output: undefined }
              : { status: "pending", reason: "Reversal outcome unavailable." };
          },
        },
        { name: "confirm", dependencies: ["reserve"], execute: async () => { throw new Error("Confirmation rejected"); } },
      ],
    });
    const recovered = await runtime.workflows.resumeWorkflow(message.id);
    assert.equal(recovered.state, "compensated");
    assert.deepEqual(recovered.compensatedTasks, ["reserve"]);
    assert.equal(recovered.tasks.reserve.status, "compensated");
    await runtime.close();
    runtime = new ManagedCompanyRuntime(companyId, { storageDir: directory });
    await runtime.rehydrateFromStorage();
    assert.equal(runtime.workflows.getExecution(message.id)?.state, "compensated");
  } finally {
    await stop();
    await runtime?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
