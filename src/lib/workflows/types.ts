import type { HierarchyScope } from "../hierarchy/types";

export type WorkflowState =
  | "pending"
  | "running"
  | "completed"
  | "cancelled"
  | "compensating"
  | "compensated"
  | "failed"
  | "paused";

export type TaskStatus =
  | "pending"
  | "scheduled"
  | "running"
  | "succeeded"
  | "failed"
  | "retrying"
  | "waiting"
  | "compensating"
  | "compensated"
  | "compensation_failed"
  | "skipped";

export type TaskPriority = "critical" | "high" | "normal" | "low";

/**
 * Exponential Backoff Retry Policy
 */
export interface RetryPolicy {
  maxAttempts: number;               // e.g. 3
  initialIntervalMs: number;          // e.g. 50
  backoffMultiplier: number;          // e.g. 2.0
  maxIntervalMs: number;              // e.g. 1000
  jitter: "full" | "equal" | "none";
  retryableErrorCodes?: string[];     // Transient error codes; empty = retry all except validation
}

/**
 * DAG Task Node Definition
 */
export interface WorkflowTaskContext {
  signal?: AbortSignal;
  workflowId: string;
  dependencyOutputs: Record<string, unknown>;
  idempotencyKey: string;
}

export type WorkflowTaskRecovery<TOutput> =
  | { status: "completed"; output: TOutput }
  | { status: "retry" }
  | { status: "pending"; reason: string };

export interface WorkflowTaskDefinition<TInput = any, TOutput = any> {
  name: string;
  capabilityName?: string;            // Action registered in CapabilityRegistry (optional if execute provided)
  dependencies: string[];             // Names of prerequisite tasks
  priority?: TaskPriority;
  timeoutMs?: number;
  retryPolicy?: RetryPolicy;
  expectedFootprint?: { readKeys?: string[]; writeKeys?: string[] };
  inputTransform?: (workflowInput: unknown, dependencyOutputs: Record<string, unknown>) => TInput;
  execute?: (input: TInput, context: WorkflowTaskContext) => Promise<TOutput>;
  /** Query the authoritative task outcome before replaying an interrupted attempt. */
  reconcile?: (input: TInput, context: WorkflowTaskContext) => Promise<WorkflowTaskRecovery<TOutput>>;
  compensationCapability?: string;    // Action invoked during backward compensation
  compensate?: (input: TInput, output: TOutput | null, context: Record<string, unknown>) => Promise<void>;
  reconcileCompensation?: (input: TInput, output: TOutput | null, context: WorkflowTaskContext) => Promise<WorkflowTaskRecovery<undefined>>;
}

/**
 * Declarative Workflow Specification
 */
export interface WorkflowDefinition {
  name: string;
  version: string;
  description: string;
  tasks: WorkflowTaskDefinition[];
  defaultTimeoutMs?: number;
  failureStrategy: "compensate_all" | "fail_fast" | "hold_for_manual_intervention";
}

/**
 * Runtime Execution Record for a Task
 */
export interface TaskExecutionRecord {
  taskName: string;
  status: TaskStatus;
  attemptCount: number;
  attemptKey?: string;
  startedAt?: string;
  completedAt?: string;
  input: unknown;
  output?: unknown;
  error?: string;
  stateFootprint?: Record<string, unknown>;
}

/**
 * Full Workflow DAG Execution State
 */
export interface WorkflowExecutionRecord {
  workflowId: string;
  workflowName: string;
  workflowVersion?: string;
  definitionDigest?: string;
  scope?: HierarchyScope;
  launchedBy?: { id: string; name: string };
  launchCommand?: { key: string; digest: string };
  waitingReason?: string;
  lastRecovery?: { actorId: string; requestedAt: string; trigger?: "manual" | "restart" };
  interruptedDuring?: "execution" | "compensation";
  failedTaskName?: string;
  state: WorkflowState;
  tasks: Record<string, TaskExecutionRecord>;
  completedTasks: string[];
  compensatedTasks: string[];
  initialInput: unknown;
  finalOutput?: unknown;
  error?: string;
  startedAt: string;
  completedAt?: string;
  deadline?: string;
}

/**
 * Dead-Letter Queue (DLQ) Entry
 */
export interface DLQEntry {
  id: string;
  workflowId: string;
  taskName: string;
  attemptCount: number;
  lastError: string;
  payload: unknown;
  enqueuedAt: string;
  status: "unresolved" | "retried" | "discarded";
  resolvedByActorId?: string;
}
