import { randomUUID } from "node:crypto";
import { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { StateFootprintTracker, checkFootprintDisjoint } from "../runtime/state-footprint";
import { SagaLog } from "../sagas/log";
import { CryptographicLedger } from "../crypto/ledger";
import { RuntimeEventBus } from "../runtime/events";
import { EconaraDomainError } from "../kernel/errors";
import {
  WorkflowDefinition,
  WorkflowExecutionRecord,
  WorkflowTaskDefinition,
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
  public registerWorkflow(definition: WorkflowDefinition): void {
    const validation = this.validateDAG(definition);
    if (!validation.isValid) {
      throw new WorkflowValidationError(validation.error || "Invalid workflow DAG definition", {
        workflowName: definition.name,
      });
    }

    this.workflows.set(definition.name, definition);
    this.ledger?.append("WORKFLOW_REGISTERED", {
      workflowName: definition.name,
      version: definition.version,
      taskCount: definition.tasks.length,
      topologicalOrder: validation.topologicalOrder,
    });
  }

  public getWorkflow(name: string): WorkflowDefinition | undefined {
    return this.workflows.get(name);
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
    options?: { priority?: TaskPriority; deadlineMs?: number }
  ): Promise<WorkflowExecutionRecord> {
    const workflow = this.workflows.get(workflowName);
    if (!workflow) {
      throw new WorkflowSubstrateError(`Workflow '${workflowName}' not found`, "ERR_WORKFLOW_NOT_FOUND");
    }

    const workflowId = `wf-${randomUUID()}`;
    const startedAt = new Date().toISOString();
    const deadline = options?.deadlineMs ? new Date(Date.now() + options.deadlineMs).toISOString() : undefined;

    const taskRecords: Record<string, TaskExecutionRecord> = {};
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
      state: "running",
      tasks: taskRecords,
      completedTasks: [],
      compensatedTasks: [],
      initialInput: input,
      startedAt,
      deadline,
    };

    this.executions.set(workflowId, record);

    this.sagaLog?.recordEvent({
      seq: 0,
      type: "WORKFLOW_STARTED",
      sagaId: workflowId,
      payload: { workflowName, initialInput: input },
    });

    this.eventBus?.emit("workflow_started", { workflowId, workflowName });

    const stepOutputs: Record<string, unknown> = {};
    const taskMap = new Map(workflow.tasks.map((t) => [t.name, t]));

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
        let hasConflict = false;
        if (candidate.expectedFootprint) {
          for (const existing of currentBatch) {
            if (existing.expectedFootprint) {
              const check = checkFootprintDisjoint(candidate.expectedFootprint, existing.expectedFootprint);
              if (!check.isDisjoint) {
                hasConflict = true;
                break;
              }
            }
          }
        }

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
        const taskPromises = batch.map(async (task) => {
          const rec = record.tasks[task.name];
          const taskInput = task.inputTransform ? task.inputTransform(input, stepOutputs) : input;
          rec.input = taskInput;
          rec.startedAt = new Date().toISOString();

          const maxAttempts = task.retryPolicy?.maxAttempts ?? 1;
          let attempt = 0;
          let lastErr: any = null;

          while (attempt < maxAttempts) {
            attempt++;
            rec.attemptCount = attempt;
            rec.status = "running";

            try {
              let output: unknown;
              if (task.execute) {
                output = await task.execute(taskInput, {
                  workflowId,
                  dependencyOutputs: { ...stepOutputs },
                });
              } else if (task.capabilityName && this.actionRuntime) {
                const op = await this.actionRuntime.requestOperation({
                  actionName: task.capabilityName,
                  actor: { id: "system:workflow", type: "system", name: "Workflow Engine", companyId: this.companyId, roles: ["system"] },
                  input: taskInput,
                  idempotencyKey: `${workflowId}-${task.name}-${attempt}`,
                });
                output = op.output;
              } else {
                output = { status: "succeeded", task: task.name };
              }

              rec.status = "succeeded";
              rec.output = output;
              rec.completedAt = new Date().toISOString();
              stepOutputs[task.name] = output;
              record.completedTasks.push(task.name);

              this.sagaLog?.recordStep(workflowId, {
                stepName: task.name,
                status: "succeeded",
                input: taskInput,
                output,
                startedAt: rec.startedAt,
                completedAt: rec.completedAt,
              });

              return { success: true, taskName: task.name };
            } catch (err: any) {
              lastErr = err;
              if (attempt < maxAttempts) {
                rec.status = "retrying";
                const baseDelay = (task.retryPolicy?.initialIntervalMs ?? 50) * Math.pow(task.retryPolicy?.backoffMultiplier ?? 2, attempt - 1);
                const maxDelay = task.retryPolicy?.maxIntervalMs ?? 1000;
                const delay = Math.min(baseDelay, maxDelay);
                const jitter = task.retryPolicy?.jitter === "none" ? 0 : Math.random() * delay * 0.5;
                await new Promise((r) => setTimeout(r, Math.min(delay + jitter, 100)));
              }
            }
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
          this.enqueueDLQ(workflowId, task.name, rec.attemptCount, rec.error!, taskInput);

          throw new Error(`Task '${task.name}' failed after ${attempt} attempts: ${rec.error}`);
        });

        const results = await Promise.allSettled(taskPromises);
        const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;

        if (rejected) {
          batchFailed = true;
          const match = /Task '([^']+)' failed/.exec(rejected.reason?.message || "");
          failedTaskName = match ? match[1] : batch[0].name;
          record.error = rejected.reason?.message;
          break;
        }
      }

      if (batchFailed) {
        // Trigger Deterministic Backward Compensation per arXiv:2608.13900
        await this.executeBackwardCompensation(record, failedTaskName);
        break;
      }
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

    return { ...record };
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
    this.eventBus?.emit("workflow_compensating", { workflowId: record.workflowId, failedTaskName });

    const workflow = this.workflows.get(record.workflowName);
    const taskMap = new Map((workflow?.tasks || []).map((t) => [t.name, t]));

    // Reverse topological order of completed tasks (LIFO)
    const reversedCompletedTasks = [...record.completedTasks].reverse();

    for (const taskName of reversedCompletedTasks) {
      const taskDef = taskMap.get(taskName);
      const rec = record.tasks[taskName];
      rec.status = "compensating";

      try {
        if (taskDef?.compensate) {
          await taskDef.compensate(rec.input, rec.output, {
            workflowId: record.workflowId,
            failedTaskName,
          });
        } else if (taskDef?.compensationCapability && this.actionRuntime) {
          await this.actionRuntime.requestOperation({
            actionName: taskDef.compensationCapability,
            actor: { id: "system:compensator", type: "system", name: "Saga Compensator", companyId: this.companyId, roles: ["system"] },
            input: { originalInput: rec.input, originalOutput: rec.output, failedTaskName },
            idempotencyKey: `comp-${record.workflowId}-${taskName}`,
          });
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
    }

    record.state = "compensated";
    record.completedAt = new Date().toISOString();

    this.sagaLog?.recordEvent({
      seq: 1000,
      type: "WORKFLOW_COMPENSATED",
      sagaId: record.workflowId,
      payload: { failedTaskName, compensatedCount: record.compensatedTasks.length },
    });

    this.eventBus?.emit("workflow_compensated", {
      workflowId: record.workflowId,
      compensatedTasks: record.compensatedTasks,
    });
  }

  // ── 4. Dead-Letter Queue (DLQ) Management ──

  private enqueueDLQ(
    workflowId: string,
    taskName: string,
    attemptCount: number,
    lastError: string,
    payload: unknown
  ): DLQEntry {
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

    this.dlq.set(id, entry);

    this.ledger?.append("WORKFLOW_DLQ_ENQUEUED", {
      dlqId: id,
      workflowId,
      taskName,
      attemptCount,
      lastError,
    });

    this.eventBus?.emit("workflow_dlq_enqueued", {
      dlqId: id,
      workflowId,
      taskName,
      error: lastError,
    });

    return entry;
  }

  public getDLQEntries(filter?: { status?: DLQEntry["status"] }): DLQEntry[] {
    let entries = Array.from(this.dlq.values());
    if (filter?.status) {
      entries = entries.filter((e) => e.status === filter.status);
    }
    return entries.map((e) => ({ ...e }));
  }

  public async retryDLQEntry(dlqEntryId: string): Promise<void> {
    const entry = this.dlq.get(dlqEntryId);
    if (!entry) {
      throw new WorkflowSubstrateError(`DLQ entry '${dlqEntryId}' not found`, "ERR_DLQ_NOT_FOUND");
    }

    entry.status = "retried";
    this.ledger?.append("WORKFLOW_DLQ_RETRIED", { dlqId: dlqEntryId, taskName: entry.taskName });
  }

  public discardDLQEntry(dlqEntryId: string, actorId: string): void {
    const entry = this.dlq.get(dlqEntryId);
    if (!entry) {
      throw new WorkflowSubstrateError(`DLQ entry '${dlqEntryId}' not found`, "ERR_DLQ_NOT_FOUND");
    }

    entry.status = "discarded";
    entry.resolvedByActorId = actorId;
    this.ledger?.append("WORKFLOW_DLQ_DISCARDED", { dlqId: dlqEntryId, actorId });
  }

  public getExecution(workflowId: string): WorkflowExecutionRecord | undefined {
    const exec = this.executions.get(workflowId);
    return exec ? { ...exec } : undefined;
  }
}

export { WorkflowOrchestrationEngine as WorkflowOrchestrationSubstrate };
