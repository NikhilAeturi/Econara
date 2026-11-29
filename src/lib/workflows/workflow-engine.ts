import { randomUUID } from "node:crypto";
import { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { StateFootprintTracker, checkFootprintDisjoint } from "../runtime/state-footprint";
import { SagaLog } from "../sagas/log";
import { CryptographicLedger, type LedgerEntry } from "../crypto/ledger";
import { hashCanonical } from "../crypto/hasher";
import { RuntimeEventBus } from "../runtime/events";
import { EconaraDomainError } from "../kernel/errors";
import {
  WorkflowDefinition,
  WorkflowExecutionRecord,
  WorkflowTaskDefinition,
  WorkflowTaskContext,
  TaskExecutionRecord,
  TaskPriority,
  DLQEntry,
} from "./types";

export class WorkflowValidationError extends EconaraDomainError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_WORKFLOW_VALIDATION", details);
    this.name = "WorkflowValidationError";
  }
}

export class WorkflowSubstrateError extends EconaraDomainError {
  constructor(message: string, code = "ERR_WORKFLOW_SUBSTRATE", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "WorkflowSubstrateError";
  }
}

export class WorkflowTaskWait extends Error {
  constructor(public readonly reason: string) { super(reason); }
}

export class WorkflowTaskCancel extends Error {
  constructor(public readonly output: unknown) { super("Workflow cancelled."); }
}

/**
 * Workflow Orchestration Substrate (arXiv:2608.13900 & arXiv:2610.03140)
 * 
 * Orchestrates multi-task Directed Acyclic Graphs (DAGs) with:
 * - Cycle detection and topological sorting (Kahn's algorithm)
 * - OCC State Footprint concurrency guardrails for parallel branches
 * - Deterministic backward compensation in reverse topological order
 * - Exponential backoff with full jitter
 * - Dead-Letter Queue (DLQ) for poisoned tasks
 */
export class WorkflowOrchestrationEngine {
  public readonly companyId: string;
  protected readonly actionRuntime?: ManagedCompanyRuntime;
  protected readonly footprintTracker?: StateFootprintTracker;
  protected readonly sagaLog?: SagaLog;
  protected readonly ledger?: CryptographicLedger;
  protected readonly eventBus?: RuntimeEventBus;

  private readonly workflows = new Map<string, WorkflowDefinition>();
  private readonly executions = new Map<string, WorkflowExecutionRecord>();
  private readonly dlq = new Map<string, DLQEntry>();
  private readonly registeredInProcess = new Set<string>();
  private readonly resuming = new Set<string>();
  private readonly unfinishedAttempts = new Set<string>();
  private readonly launches = new Map<string, string>();

  constructor(
    companyId: string,
    actionRuntime?: ManagedCompanyRuntime,
    footprintTracker?: StateFootprintTracker,
    sagaLog?: SagaLog,
    ledger?: CryptographicLedger,
    eventBus?: RuntimeEventBus
  ) {
    this.companyId = companyId;
    this.actionRuntime = actionRuntime;
    this.footprintTracker = footprintTracker;
    this.sagaLog = sagaLog;
    this.ledger = ledger;
    this.eventBus = eventBus;
  }

  // ── 1. Workflow Registration & DAG Validation ──

  /**
   * Validates DAG structure: checks task uniqueness, dependency resolution,
   * and acyclicity using Kahn's topological sorting algorithm.
   */
  public validateDAG(definition: WorkflowDefinition): {
    isValid: boolean;
    topologicalOrder: string[];
    error?: string;
  } {
    const tasks = definition.tasks || [];
    const taskNames = new Set<string>();

    for (const t of tasks) {
      const timeout = t.timeoutMs ?? definition.defaultTimeoutMs;
      if (timeout !== undefined && (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647)) {
        return { isValid: false, topologicalOrder: [], error: "Task timeout is outside the supported range." };
      }
      if (t.retryPolicy && (!Number.isSafeInteger(t.retryPolicy.maxAttempts) || t.retryPolicy.maxAttempts < 1 ||
          !Number.isFinite(t.retryPolicy.initialIntervalMs) || t.retryPolicy.initialIntervalMs < 0 ||
          !Number.isFinite(t.retryPolicy.maxIntervalMs) || t.retryPolicy.maxIntervalMs < 0 ||
          !Number.isFinite(t.retryPolicy.backoffMultiplier) || t.retryPolicy.backoffMultiplier < 1)) {
        return { isValid: false, topologicalOrder: [], error: "Invalid task retry policy." };
      }
      if (taskNames.has(t.name)) {
        return {
          isValid: false,
          topologicalOrder: [],
          error: `Duplicate task name '${t.name}' in workflow '${definition.name}'`,
        };
      }
      taskNames.add(t.name);
    }

    // Verify all dependencies exist
    for (const t of tasks) {
      for (const dep of t.dependencies) {
        if (!taskNames.has(dep)) {
          return {
            isValid: false,
            topologicalOrder: [],
            error: `Task '${t.name}' depends on unknown task '${dep}'`,
          };
        }
      }
    }

    // Kahn's Algorithm
    const inDegree = new Map<string, number>();
    const dependents = new Map<string, string[]>();

    for (const t of tasks) {
      inDegree.set(t.name, t.dependencies.length);
      dependents.set(t.name, []);
    }

    for (const t of tasks) {
      for (const dep of t.dependencies) {
        dependents.get(dep)!.push(t.name);
      }
    }

    const queue: string[] = [];
    for (const [name, deg] of inDegree.entries()) {
      if (deg === 0) queue.push(name);
    }

    const topologicalOrder: string[] = [];
    while (queue.length > 0) {
      const current = queue.shift()!;
      topologicalOrder.push(current);

      for (const next of dependents.get(current)!) {
        const newDeg = inDegree.get(next)! - 1;
        inDegree.set(next, newDeg);
        if (newDeg === 0) {
          queue.push(next);
        }
      }
    }

    if (topologicalOrder.length !== tasks.length) {
      return {
        isValid: false,
        topologicalOrder: [],
        error: `Cyclic dependency detected in workflow DAG '${definition.name}'`,
      };
    }

    return { isValid: true, topologicalOrder };
  }

  /**
   * Registers a workflow definition after strict DAG validation.
   */
  public registerWorkflow(definition: WorkflowDefinition, options?: { builtIn: boolean }): void {
    const validation = this.validateDAG(definition);
    if (!validation.isValid) {
      throw new WorkflowValidationError(validation.error || "Invalid workflow DAG definition", {
        workflowName: definition.name,
      });
    }

    this.workflows.set(definition.name, definition);
    this.registeredInProcess.add(definition.name);
    if (!options?.builtIn) this.ledger?.append("WORKFLOW_REGISTERED", {
      workflowName: definition.name,
      version: definition.version,
      taskCount: definition.tasks.length,
      topologicalOrder: validation.topologicalOrder,
      definition: definition.tasks.every((task) =>
        !task.execute && !task.inputTransform && !task.compensate && !task.reconcile && !task.reconcileCompensation)
        ? definition : undefined,
    });
  }

  public listWorkflowSummaries() {
    return Array.from(this.workflows.values(), ({ name, version, description, tasks, failureStrategy }) => ({
      name, version, description, failureStrategy, tasks: tasks.map(({ name, capabilityName, dependencies }) => ({
        name, capabilityName, dependencies: [...dependencies],
      })),
    }));
  }

  public listRecentExecutions(limit = 20) {
    return Array.from(this.executions.values()).slice(-limit).reverse().map(({
      workflowId, workflowName, state, startedAt, completedAt, completedTasks,
    }) => ({ workflowId, workflowName, state, startedAt, completedAt, completedCount: completedTasks.length }));
  }

  public listExecutions(filter: (record: Readonly<WorkflowExecutionRecord>) => boolean): WorkflowExecutionRecord[] {
    return Array.from(this.executions.values()).reverse().filter(filter).map((record) => structuredClone(record));
  }

  public getWorkflow(name: string): WorkflowDefinition | undefined {
    return this.workflows.get(name);
  }

  public clearRestoredState() {
    this.executions.clear();
    this.dlq.clear();
    this.launches.clear();
    for (const name of this.workflows.keys()) {
      if (!this.registeredInProcess.has(name)) this.workflows.delete(name);
    }
  }

  public restoreFromLedger(entry: LedgerEntry) {
    const payload = entry.payload;
    if (entry.type === "WORKFLOW_REGISTERED" && payload.definition) {
      const definition = payload.definition as WorkflowDefinition;
      if (!this.registeredInProcess.has(definition.name) && this.validateDAG(definition).isValid) {
        this.workflows.set(definition.name, structuredClone(definition));
      }
    } else if (entry.type === "WORKFLOW_CHECKPOINT" && payload.record) {
      const record = structuredClone(payload.record) as WorkflowExecutionRecord;
      if (record.state === "running" || record.state === "compensating") {
        record.interruptedDuring = record.state === "compensating" ? "compensation" : "execution";
        record.state = "paused";
        record.error = "Execution stopped before a durable completion record.";
      }
      this.indexExecution(record);
    } else if (entry.type === "WORKFLOW_DLQ_ENQUEUED" && payload.entry) {
      const record = payload.entry as DLQEntry;
      this.dlq.set(record.id, structuredClone(record));
    } else if (entry.type === "WORKFLOW_DLQ_DISCARDED" || entry.type === "WORKFLOW_DLQ_RETRIED") {
      const record = this.dlq.get(String(payload.dlqId));
      if (record) {
        record.status = entry.type === "WORKFLOW_DLQ_DISCARDED" ? "discarded" : "retried";
        if (typeof payload.actorId === "string") record.resolvedByActorId = payload.actorId;
      }
    }
  }

  private async checkpoint(record: WorkflowExecutionRecord) {
    await this.ledger?.appendDurable("WORKFLOW_CHECKPOINT", {
      ...record.scope, companyId: this.companyId, workflowId: record.workflowId, state: record.state, record,
    });
  }

  private launchIndex(actorId: string, commandKey: string) {
    return JSON.stringify([actorId, commandKey]);
  }

  private indexExecution(record: WorkflowExecutionRecord) {
    this.executions.set(record.workflowId, record);
    if (record.launchedBy && record.launchCommand) {
      this.launches.set(this.launchIndex(record.launchedBy.id, record.launchCommand.key), record.workflowId);
    }
  }

  // ── 2. Execution Engine with arXiv:2610.03140 OCC Guardrails ──

  /**
   * Executes a workflow DAG:
   * - Parallel execution of independent tasks
   * - Bernstein disjointness verification of concurrent State Footprints
   * - Exponential backoff retries with full jitter
   * - Deterministic backward compensation on failure
   */
  public async executeWorkflow(
    workflowName: string,
    input: unknown,
    options?: { priority?: TaskPriority; deadlineMs?: number; launch?: {
      scope: NonNullable<WorkflowExecutionRecord["scope"]>;
      actor: NonNullable<WorkflowExecutionRecord["launchedBy"]>;
      key: string;
      validate?: () => void;
    } }
  ): Promise<WorkflowExecutionRecord> {
    const workflow = this.workflows.get(workflowName);
    if (!workflow) {
      throw new WorkflowSubstrateError(`Workflow '${workflowName}' not found`, "ERR_WORKFLOW_NOT_FOUND");
    }
    const launch = options?.launch;
    const launchCommand = launch && { key: launch.key, digest: hashCanonical({ workflowName, version: workflow.version, input, scope: launch.scope }) };
    if (launch && launchCommand) {
      const existingId = this.launches.get(this.launchIndex(launch.actor.id, launch.key));
      const existing = existingId && this.executions.get(existingId);
      if (existing) {
        if (existing.launchCommand?.digest !== launchCommand.digest) {
          throw new WorkflowSubstrateError("This request key was already used for another workflow launch.", "ERR_WORKFLOW_STATE_CONFLICT");
        }
        await this.ledger?.whenDurable();
        return this.getExecution(existing.workflowId)!;
      }
    }
    launch?.validate?.();

    const workflowId = `wf-${randomUUID()}`;
    const startedAt = new Date().toISOString();
    const deadline = options?.deadlineMs ? new Date(Date.now() + options.deadlineMs).toISOString() : undefined;

    const taskRecords: Record<string, TaskExecutionRecord> = Object.create(null);
    for (const t of workflow.tasks) {
      taskRecords[t.name] = {
        taskName: t.name,
        status: "pending",
        attemptCount: 0,
        input: null,
      };
    }

    const record: WorkflowExecutionRecord = {
      workflowId,
      workflowName,
      workflowVersion: workflow.version,
      definitionDigest: hashCanonical(workflow),
      ...(launch ? { scope: launch.scope, launchedBy: launch.actor, launchCommand } : {}),
      state: "running",
      tasks: taskRecords,
      completedTasks: [],
      compensatedTasks: [],
      initialInput: input,
      startedAt,
      deadline,
    };

    this.indexExecution(record);
    await this.checkpoint(record);

    this.sagaLog?.recordEvent({
      seq: 0,
      type: "WORKFLOW_STARTED",
      sagaId: workflowId,
      payload: { workflowName, initialInput: input },
    });

    this.eventBus?.emit("workflow_started", { workflowId, workflowName });

    return this.runForward(workflow, record);
  }

  private taskContext(
    record: WorkflowExecutionRecord, taskName: string, outputs: Record<string, unknown>,
  ): WorkflowTaskContext {
    return {
      workflowId: record.workflowId,
      dependencyOutputs: { ...outputs },
      idempotencyKey: `${record.workflowId}:${taskName}`,
    };
  }

  private async runForward(workflow: WorkflowDefinition, record: WorkflowExecutionRecord): Promise<WorkflowExecutionRecord> {
    const { workflowId, workflowName, initialInput, deadline } = record;
    const stepOutputs = Object.fromEntries(record.completedTasks.map((name) => [name, record.tasks[name].output]));

    // Dynamic execution loop over DAG tasks
    while (record.completedTasks.length < workflow.tasks.length) {
      // 1. Identify ready tasks (all dependencies completed and status pending)
      const readyTasks = workflow.tasks.filter((t) => {
        const rec = record.tasks[t.name];
        if (rec.status !== "pending") return false;
        return t.dependencies.every((dep) => record.completedTasks.includes(dep));
      });

      if (readyTasks.length === 0) {
        // No ready tasks left: either all done or deadlocked
        if (record.completedTasks.length === workflow.tasks.length) break;
        record.state = "failed";
        record.error = "Workflow execution stalled: unresolved dependencies";
        break;
      }

      // 2. OCC Concurrency Guardrail (arXiv:2610.03140)
      // Check pairwise disjointness for tasks ready to execute concurrently
      const concurrentBatches: WorkflowTaskDefinition[][] = [];
      let currentBatch: WorkflowTaskDefinition[] = [];

      for (const candidate of readyTasks) {
        const hasConflict = currentBatch.some((existing) =>
          !candidate.expectedFootprint || !existing.expectedFootprint ||
          !checkFootprintDisjoint(candidate.expectedFootprint, existing.expectedFootprint).isDisjoint
        );

        if (hasConflict) {
          // Push current batch and start new serialized wave
          if (currentBatch.length > 0) concurrentBatches.push(currentBatch);
          currentBatch = [candidate];
        } else {
          currentBatch.push(candidate);
        }
      }
      if (currentBatch.length > 0) concurrentBatches.push(currentBatch);

      // 3. Execute each non-conflicting batch
      let batchFailed = false;
      let failedTaskName = "";

      for (const batch of concurrentBatches) {
        for (const task of batch) record.tasks[task.name].status = "scheduled";
        await this.checkpoint(record);
        const taskPromises = batch.map(async (task): Promise<"failed" | WorkflowTaskWait | WorkflowTaskCancel | undefined> => {
          const rec = record.tasks[task.name];
          let taskInput: unknown;
          rec.startedAt ??= new Date().toISOString();
          const context = this.taskContext(record, task.name, stepOutputs);

          const maxAttempts = task.retryPolicy?.maxAttempts ?? 1;
          let attempt = 0;
          let lastErr: any = null;

          while (attempt < maxAttempts) {
            attempt++;
            rec.attemptCount++;
            rec.status = "scheduled";
            rec.attemptKey = `${workflowId}-${task.name}-${rec.attemptCount}`;
            let output: unknown;

            try {
              if (deadline && Date.now() >= Date.parse(deadline)) throw new Error("Workflow deadline elapsed.");
              taskInput = rec.attemptCount === 1
                ? task.inputTransform ? task.inputTransform(initialInput, context.dependencyOutputs) : initialInput
                : rec.input;
              rec.input = taskInput;
            } catch (error) {
              lastErr = error;
              break;
            }
            rec.status = "running";
            await this.checkpoint(record);

            try {
              const controller = new AbortController();
              const execute = async () => {
                if (task.execute) return task.execute(taskInput, { ...context, signal: controller.signal });
                if (!task.capabilityName || !this.actionRuntime) throw new WorkflowValidationError(`Task "${task.name}" has no executable handler.`);
                const op = await this.actionRuntime.requestOperation({
                  actionName: task.capabilityName,
                  actor: { id: "system:workflow", type: "system", name: "Workflow Engine", companyId: this.companyId, roles: ["system"] },
                  input: taskInput, idempotencyKey: rec.attemptKey,
                });
                if (op.state !== "verified") throw new WorkflowSubstrateError(`Capability ended in state "${op.state}".`, `ERR_CAPABILITY_${op.state.toUpperCase()}`);
                return op.output;
              };
              let budget = task.timeoutMs ?? workflow.defaultTimeoutMs;
              if (deadline) budget = Math.min(budget ?? 2147483647, Math.max(1, Date.parse(deadline) - Date.now()));
              if (budget === undefined) output = await execute();
              else {
                const key = rec.attemptKey;
                const expires = Date.now() + budget;
                let timer: ReturnType<typeof setTimeout> | undefined;
                const timeout = new WorkflowTaskWait("task_timeout");
                this.unfinishedAttempts.add(key);
                const operation = execute().finally(() => this.unfinishedAttempts.delete(key));
                try {
                  output = await Promise.race([operation, new Promise<never>((_, reject) => {
                    timer = setTimeout(() => { reject(timeout); controller.abort(timeout); }, budget);
                  })]);
                  if (Date.now() >= expires) throw timeout;
                } finally { clearTimeout(timer); }
              }
            } catch (err) {
              if (err instanceof WorkflowTaskWait || err instanceof WorkflowTaskCancel) {
                rec.status = err instanceof WorkflowTaskWait ? "waiting" : "skipped";
                if (err instanceof WorkflowTaskCancel) rec.completedAt = new Date().toISOString();
                return err;
              }
              lastErr = err;
              const allowed = task.retryPolicy?.retryableErrorCodes;
              const code = err && typeof err === "object" && "code" in err ? String(err.code) : undefined;
              if (err instanceof WorkflowValidationError || (allowed?.length && (!code || !allowed.includes(code)))) break;
              if (attempt < maxAttempts) {
                rec.status = "retrying";
                const baseDelay = (task.retryPolicy?.initialIntervalMs ?? 50) * Math.pow(task.retryPolicy?.backoffMultiplier ?? 2, attempt - 1);
                const maxDelay = task.retryPolicy?.maxIntervalMs ?? 1000;
                const delay = Math.min(baseDelay, maxDelay);
                const jitter = task.retryPolicy?.jitter ?? "full";
                const wait = jitter === "none" ? delay : jitter === "equal" ? delay / 2 + Math.random() * delay / 2 : Math.random() * delay;
                await new Promise((resolve) => setTimeout(resolve, wait));
              }
              continue;
            }

            rec.status = "succeeded";
            rec.error = undefined;
            rec.output = output;
            rec.completedAt = new Date().toISOString();
            stepOutputs[task.name] = output;
            record.completedTasks.push(task.name);
            await this.checkpoint(record);
            this.sagaLog?.recordStep(workflowId, {
              stepName: task.name, status: "succeeded", input: taskInput, output,
              startedAt: rec.startedAt, completedAt: rec.completedAt,
            });
            return undefined;
          }

          // Exhausted all retries
          rec.status = "failed";
          rec.error = lastErr?.message || String(lastErr);
          rec.completedAt = new Date().toISOString();

          this.sagaLog?.recordStep(workflowId, {
            stepName: task.name,
            status: "failed",
            input: taskInput,
            error: rec.error,
            startedAt: rec.startedAt,
            completedAt: rec.completedAt,
          });

          // Route to Dead-Letter Queue
          await this.enqueueDLQ(workflowId, task.name, rec.attemptCount, rec.error!, taskInput);

          await this.checkpoint(record);
          return "failed";
        });

        const results = await Promise.allSettled(taskPromises);
        const rejected = results.find((result) => result.status === "rejected");
        if (rejected?.status === "rejected") throw rejected.reason;
        if (results.some(result => result.status === "fulfilled" && result.value instanceof WorkflowTaskWait && result.value.reason === "task_timeout")) {
          record.state = "paused";
          record.waitingReason = "task_timeout";
          record.error = "A task exceeded its time limit. Reconcile the attempt before resuming.";
          break;
        }
        const failed = results.findIndex((result) => result.status === "fulfilled" && result.value === "failed");
        if (failed >= 0) {
          batchFailed = true;
          failedTaskName = batch[failed].name;
          record.error = record.tasks[failedTaskName].error;
          break;
        }
        const cancelled = results.find((result) => result.status === "fulfilled" && result.value instanceof WorkflowTaskCancel);
        if (cancelled?.status === "fulfilled" && cancelled.value instanceof WorkflowTaskCancel) {
          record.state = "cancelled";
          record.finalOutput = cancelled.value.output;
          record.completedAt = new Date().toISOString();
          for (const task of Object.values(record.tasks)) if (["pending", "waiting"].includes(task.status)) task.status = "skipped";
          break;
        }
        const waiting = results.find((result) => result.status === "fulfilled" && result.value instanceof WorkflowTaskWait);
        if (waiting?.status === "fulfilled" && waiting.value instanceof WorkflowTaskWait) {
          record.state = "paused";
          record.waitingReason = waiting.value.reason;
          break;
        }
      }

      if (batchFailed) {
        // Trigger Deterministic Backward Compensation per arXiv:2608.13900
        if (workflow.failureStrategy === "compensate_all") {
          await this.executeBackwardCompensation(record, failedTaskName);
        } else {
          record.state = workflow.failureStrategy === "fail_fast" ? "failed" : "paused";
          if (record.state === "failed") record.completedAt = new Date().toISOString();
        }
        break;
      }
      if (record.state !== "running") break;
    }

    if (record.state === "running") {
      record.state = "completed";
      record.completedAt = new Date().toISOString();
      record.finalOutput = stepOutputs;

      this.sagaLog?.recordEvent({
        seq: record.completedTasks.length + 1,
        type: "WORKFLOW_COMPLETED",
        sagaId: workflowId,
        payload: { finalOutput: stepOutputs },
      });

      this.eventBus?.emit("workflow_completed", { workflowId, workflowName });
    }

    await this.checkpoint(record);
    if (record.state === "paused" && record.waitingReason) this.eventBus?.emit("workflow_waiting", { workflowId });
    return structuredClone(record);
  }

  public async resumeWorkflow(workflowId: string, actorId?: string, trigger?: "restart"): Promise<WorkflowExecutionRecord> {
    const record = this.executions.get(workflowId);
    if (!record) throw new WorkflowSubstrateError("Workflow execution not found.", "ERR_WORKFLOW_NOT_FOUND");
    if (record.state !== "paused" || this.resuming.has(workflowId)) {
      throw new WorkflowSubstrateError("This workflow is not paused.", "ERR_WORKFLOW_STATE_CONFLICT");
    }
    const workflow = this.workflows.get(record.workflowName);
    const compensating = record.interruptedDuring === "compensation";
    if (!workflow || workflow.version !== record.workflowVersion ||
        (record.definitionDigest && record.definitionDigest !== hashCanonical(workflow)) ||
        (compensating && !record.failedTaskName)) {
      throw new WorkflowSubstrateError("Recovery requires the original workflow definition and its execution checkpoint.", "ERR_WORKFLOW_RECOVERY_CONFLICT");
    }

    this.resuming.add(workflowId);
    try {
      const reconciled = structuredClone(record);
      const outputs = Object.fromEntries(record.completedTasks.map((name) => [name, record.tasks[name].output]));
      for (const task of workflow.tasks) {
        const previous = reconciled.tasks[task.name];
        if (!previous) throw new WorkflowSubstrateError("The registered task list has changed.", "ERR_WORKFLOW_RECOVERY_CONFLICT");
        if (compensating) {
          if (previous.status !== "compensating") continue;
          const idempotencyKey = `comp-${record.workflowId}-${task.name}`;
          const outcome = await task.reconcileCompensation?.(previous.input, previous.output, {
            ...this.taskContext(record, task.name, outputs), idempotencyKey,
          });
          const operation = !task.compensate && task.compensationCapability
            ? this.actionRuntime?.getOperationByRequestKey(idempotencyKey) : undefined;
          if (outcome?.status === "completed" || operation?.state === "verified") {
            previous.status = "compensated";
            reconciled.compensatedTasks.push(task.name);
          } else if (outcome?.status === "retry") {
            previous.status = "succeeded";
          } else {
            throw new WorkflowSubstrateError(
              outcome?.status === "pending" ? outcome.reason : `Reconcile compensation of '${task.name}' before resuming.`,
              "ERR_WORKFLOW_RECOVERY_CONFLICT",
            );
          }
          continue;
        }
        if (previous.status === "pending" || previous.status === "succeeded") continue;
        if (previous.status === "scheduled") {
          previous.status = "pending";
          continue;
        }

        if (previous.attemptKey && this.unfinishedAttempts.has(previous.attemptKey))
          throw new WorkflowSubstrateError("The timed-out attempt is still settling.", "ERR_WORKFLOW_RECOVERY_CONFLICT");
        const outcome = task.reconcile
          ? await task.reconcile(previous.input, this.taskContext(record, task.name, outputs))
          : undefined;
        const operation = !task.execute && previous.attemptKey
          ? this.actionRuntime?.getOperationByRequestKey(previous.attemptKey) : undefined;
        if (outcome?.status === "completed" || operation?.state === "verified") {
          previous.output = outcome?.status === "completed" ? outcome.output : operation?.output;
          outputs[task.name] = previous.output;
          previous.status = "succeeded";
          previous.error = undefined;
          previous.completedAt = new Date().toISOString();
          reconciled.completedTasks.push(task.name);
        } else if (outcome?.status === "retry") {
          previous.status = "pending";
        } else {
          throw new WorkflowSubstrateError(
            outcome?.status === "pending" ? outcome.reason : `Reconcile the outcome of task '${task.name}' before resuming.`,
            "ERR_WORKFLOW_RECOVERY_CONFLICT",
          );
        }
      }

      reconciled.state = compensating ? "compensating" : "running";
      if (!compensating) reconciled.error = undefined;
      reconciled.interruptedDuring = undefined;
      reconciled.waitingReason = undefined;
      if (actorId || trigger) {
        reconciled.lastRecovery = {
          actorId: actorId ?? "system:workflow", requestedAt: new Date().toISOString(), trigger: trigger ?? "manual",
        };
      }
      await this.checkpoint(reconciled);
      this.executions.set(workflowId, reconciled);
      if (compensating) {
        await this.executeBackwardCompensation(reconciled, reconciled.failedTaskName!);
        return structuredClone(reconciled);
      }
      return await this.runForward(workflow, reconciled);
    } finally {
      this.resuming.delete(workflowId);
    }
  }

  // ── 3. Deterministic Backward Compensation Planner (arXiv:2608.13900) ──

  /**
   * Executes backward compensation strictly in reverse topological order (LIFO)
   * over the completed task subgraph.
   */
  public async executeBackwardCompensation(
    record: WorkflowExecutionRecord,
    failedTaskName: string
  ): Promise<void> {
    record.state = "compensating";
    record.failedTaskName = failedTaskName;
    await this.checkpoint(record);
    this.eventBus?.emit("workflow_compensating", { workflowId: record.workflowId, failedTaskName });

    const workflow = this.workflows.get(record.workflowName);
    const taskMap = new Map((workflow?.tasks || []).map((t) => [t.name, t]));

    // Reverse topological order of completed tasks (LIFO)
    const order = workflow ? this.validateDAG(workflow).topologicalOrder : record.completedTasks;
    const completed = new Set(record.completedTasks);
    const reversedCompletedTasks = [...order].reverse().filter((name) => completed.has(name));

    for (const taskName of reversedCompletedTasks) {
      const taskDef = taskMap.get(taskName);
      const rec = record.tasks[taskName];
      if (rec.status === "compensated" || rec.status === "compensation_failed") continue;
      rec.status = "compensating";
      await this.checkpoint(record);
      const idempotencyKey = `comp-${record.workflowId}-${taskName}`;

      try {
        if (taskDef?.compensate) {
          await taskDef.compensate(rec.input, rec.output, {
            workflowId: record.workflowId,
            failedTaskName,
            idempotencyKey,
          });
        } else if (taskDef?.compensationCapability && this.actionRuntime) {
          const operation = await this.actionRuntime.requestOperation({
            actionName: taskDef.compensationCapability,
            actor: { id: "system:compensator", type: "system", name: "Saga Compensator", companyId: this.companyId, roles: ["system"] },
            input: { originalInput: rec.input, originalOutput: rec.output, failedTaskName },
            idempotencyKey,
          });
          if (operation.state !== "verified") throw new Error(`Compensation ended in state "${operation.state}".`);
        } else {
          throw new Error("No compensation handler was registered for this task.");
        }

        rec.status = "compensated";
        record.compensatedTasks.push(taskName);

        this.sagaLog?.recordEvent({
          seq: 999,
          type: "TASK_COMPENSATED",
          sagaId: record.workflowId,
          step: taskName,
        });
      } catch (err: any) {
        rec.status = "compensation_failed";
        rec.error = `Compensation failed: ${err.message || String(err)}`;
      }
      await this.checkpoint(record);
    }

    const compensationFailed = Object.values(record.tasks).some((task) => task.status === "compensation_failed");
    record.state = compensationFailed ? "failed" : "compensated";
    record.completedAt = new Date().toISOString();

    this.sagaLog?.recordEvent({
      seq: 1000,
      type: compensationFailed ? "SAGA_FAILED" : "WORKFLOW_COMPENSATED",
      sagaId: record.workflowId,
      payload: { failedTaskName, compensatedCount: record.compensatedTasks.length },
    });

    this.eventBus?.emit(compensationFailed ? "workflow_failed" : "workflow_compensated", {
      workflowId: record.workflowId,
      compensatedTasks: record.compensatedTasks,
    });
    await this.checkpoint(record);
  }

  // ── 4. Dead-Letter Queue (DLQ) Management ──

  private async enqueueDLQ(
    workflowId: string,
    taskName: string,
    attemptCount: number,
    lastError: string,
    payload: unknown
  ): Promise<DLQEntry> {
    const id = `dlq-${randomUUID()}`;
    const entry: DLQEntry = {
      id,
      workflowId,
      taskName,
      attemptCount,
      lastError,
      payload,
      enqueuedAt: new Date().toISOString(),
      status: "unresolved",
    };

    await this.ledger?.appendDurable("WORKFLOW_DLQ_ENQUEUED", {
      dlqId: id,
      workflowId,
      taskName,
      attemptCount,
      lastError,
      entry,
    });
    this.dlq.set(id, entry);

    this.eventBus?.emit("workflow_dlq_enqueued", {
      dlqId: id,
      workflowId,
      taskName,
      error: lastError,
    });

    return entry;
  }

  public getDLQEntries(filter?: { status?: DLQEntry["status"]; workflowId?: string }): DLQEntry[] {
    return Array.from(this.dlq.values()).filter((entry) =>
      (!filter?.status || entry.status === filter.status) && (!filter?.workflowId || entry.workflowId === filter.workflowId),
    ).map((entry) => structuredClone(entry));
  }

  public async retryDLQEntry(dlqEntryId: string, actorId?: string): Promise<void> {
    const entry = this.dlq.get(dlqEntryId);
    if (!entry) {
      throw new WorkflowSubstrateError(`DLQ entry '${dlqEntryId}' not found`, "ERR_DLQ_NOT_FOUND");
    }

    if (entry.status !== "unresolved") {
      throw new WorkflowSubstrateError("This task failure has already been addressed.", "ERR_WORKFLOW_STATE_CONFLICT");
    }
    const execution = await this.resumeWorkflow(entry.workflowId, actorId);
    const task = execution.tasks[entry.taskName];
    if (task.status === "succeeded" || task.attemptCount > entry.attemptCount) {
      await this.ledger?.appendDurable("WORKFLOW_DLQ_RETRIED", { dlqId: dlqEntryId, workflowId: entry.workflowId, taskName: entry.taskName, actorId });
      entry.status = "retried";
      entry.resolvedByActorId = actorId;
    }
  }

  public discardDLQEntry(dlqEntryId: string, actorId: string): void {
    const entry = this.dlq.get(dlqEntryId);
    if (!entry) {
      throw new WorkflowSubstrateError(`DLQ entry '${dlqEntryId}' not found`, "ERR_DLQ_NOT_FOUND");
    }

    if (entry.status !== "unresolved" || this.resuming.has(entry.workflowId)) {
      throw new WorkflowSubstrateError("This task failure is no longer available to discard.", "ERR_WORKFLOW_STATE_CONFLICT");
    }
    entry.status = "discarded";
    entry.resolvedByActorId = actorId;
    this.ledger?.append("WORKFLOW_DLQ_DISCARDED", { dlqId: dlqEntryId, workflowId: entry.workflowId, taskName: entry.taskName, actorId });
  }

  public getExecution(workflowId: string): WorkflowExecutionRecord | undefined {
    const exec = this.executions.get(workflowId);
    return exec ? structuredClone(exec) : undefined;
  }
}

export { WorkflowOrchestrationEngine as WorkflowOrchestrationSubstrate };
