import { workflowCheck, evaluateCheck } from "./workflow-checks";
import { z } from "zod";
import { hashCanonical } from "../crypto/hasher";
import { buildStatePath } from "../hierarchy/state-paths";
import type { LedgerEntry } from "../crypto/ledger";
import { can, CoreError, requirePermission, validateCapacityAmount, type Principal } from "./authority";
import type { ResourceOperation, ResourceOperationEvent } from "./resource-types";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import type { LedgerBlockEvent } from "../runtime/events";
import { WorkflowSubstrateError, WorkflowTaskCancel, WorkflowTaskWait } from "../workflows/workflow-engine";
import type { WorkflowExecutionRecord, WorkflowTaskContext } from "../workflows/types";

export const resourceWorkflowDefinition = {
  name: "resource-fulfillment",
  version: "1",
  displayName: "Resource fulfillment",
  description: "Request capacity, wait for an independent human review, and fulfill the approved request.",
  actionName: "resource-request",
  tasks: [
    { name: "submit-request", label: "Submit capacity request" },
    { name: "await-approval", label: "Wait for human review" },
    { name: "fulfill-request", label: "Fulfill capacity request" },
  ],
} as const;

export const resourceWorkflowAction = {
  name: resourceWorkflowDefinition.actionName,
  version: resourceWorkflowDefinition.version,
  displayName: "Request capacity",
  description: "Submit a scoped capacity request for independent review.",
} as const;

const publicationFields = {
  slug: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), version: z.number().int().min(1).max(1000000),
  displayName: z.string().trim().min(1).max(100), description: z.string().trim().min(1).max(500),
  checks: z.array(workflowCheck).max(12).optional(),
};
export const workflowPublication = z.discriminatedUnion("finish", [
  z.strictObject({ ...publicationFields, finish: z.literal("inspect"), checks: z.array(workflowCheck).min(1).max(12) }),
  z.strictObject({ ...publicationFields, finish: z.enum(["reserve", "fulfill"]), resourceId: z.string().min(1).max(160),
  maximumAmount: z.number().positive().max(Number.MAX_SAFE_INTEGER) }),
]);
type Publication = z.infer<typeof workflowPublication>;
type Published = Publication & { scope: HierarchyScope; name: string };

const [submitRequest, awaitApproval, fulfillRequest] = resourceWorkflowDefinition.tasks.map(({ name }) => name);

interface CapacityRequest {
  resourceId: string;
  amount: number;
  reason: string;
}

interface RequestOutput {
  operationId: string;
  status: ResourceOperation["status"];
}

function outcome(operation: ResourceOperation): RequestOutput {
  return { operationId: operation.id, status: operation.status };
}

function requireActiveScope(runtime: ManagedCompanyRuntime, scope: HierarchyScope) {
  if ((scope.workspaceId && runtime.hierarchy.getWorkspace(scope.workspaceId)?.status !== "active") ||
      (scope.projectId && runtime.hierarchy.getProject(scope.projectId)?.status !== "active")) {
    throw new CoreError("Only active scopes can fulfill capacity requests.", 409);
  }
}

export function resourceWorkflowOperationId(record: WorkflowExecutionRecord): string | undefined {
  return (record.tasks[submitRequest]?.output as RequestOutput | undefined)?.operationId;
}

export class ResourceWorkflow {
  private readonly publications = new Map<string, Published>();
  private readonly advancing = new Map<string, Promise<void>>();

  constructor(private readonly runtime: ManagedCompanyRuntime) {
    this.install();
    runtime.on<LedgerBlockEvent>("ledger_block", ({ companyId, block }) => {
      if (companyId !== runtime.companyId || block.type !== "CORE_RESOURCE_OPERATION") return;
      const event = block.payload.event as ResourceOperationEvent;
      if (event.transition !== "request" && event.operation.workflowId) this.scheduleAdvance(event.operation.workflowId);
    });
    runtime.eventBus.on("workflow_waiting", ({ workflowId }: { workflowId: string }) => this.scheduleAdvance(workflowId));
  }

  private install(publication?: Published) {
    const { runtime } = this;
    const name = publication?.name ?? resourceWorkflowDefinition.name;
    const version = String(publication?.version ?? resourceWorkflowDefinition.version);
    const description = publication?.description ?? resourceWorkflowDefinition.description;
    runtime.workflows.registerWorkflow({
      name, version, description, failureStrategy: "hold_for_manual_intervention",
      tasks: [...(publication?.checks ?? []).map(check => ({
        name: check.name, dependencies: check.dependencies, timeoutMs: check.timeoutMs,
        retryPolicy: check.retry && { maxAttempts: check.retry.attempts, initialIntervalMs: 250, maxIntervalMs: 2000,
          backoffMultiplier: 2, jitter: "full" as const, retryableErrorCodes: check.retry.codes },
        expectedFootprint: { readKeys: [check.type + ":" + check.targetId] },
        execute: async (_input: unknown, context: WorkflowTaskContext) => {
          const { actor, scope } = this.requireLauncher(context.workflowId);
          return evaluateCheck(runtime, actor, scope, check, context.signal);
        },
        reconcile: async () => ({ status: "retry" as const }),
      })), ...([
        {
          name: submitRequest, dependencies: publication?.checks?.map(check => check.name) ?? [],
          execute: (input: CapacityRequest, context) => this.submit(input, context),
          reconcile: async (_input, context) => {
            const record = this.requireExecution(context.workflowId);
            const operation = runtime.resourceOperations.getByCommand(record.launchedBy.id, context.idempotencyKey);
            return operation ? { status: "completed", output: outcome(operation) } : { status: "retry" };
          },
        },
        {
          name: awaitApproval, dependencies: [submitRequest],
          execute: async (_input, context) => {
            const operation = this.requireOperation(context);
            if (operation.status === "requested") throw new WorkflowTaskWait("approval");
            if (operation.status !== "reserved" && operation.status !== "fulfilled") {
              throw new WorkflowTaskCancel(outcome(operation));
            }
            return outcome(operation);
          },
          reconcile: async () => ({ status: "retry" }),
        },
        {
          name: fulfillRequest, dependencies: [awaitApproval],
          execute: (_input, context) => this.fulfill(context),
          reconcile: async (_input, context) => {
            const operation = this.requireOperation(context);
            return operation.status === "fulfilled" ? { status: "completed", output: outcome(operation) } : { status: "retry" };
          },
        },
      ] satisfies import("../workflows/types").WorkflowTaskDefinition[]).filter(task => publication?.finish !== "inspect" &&
        (publication?.finish !== "reserve" || task.name !== fulfillRequest))],
    }, { builtIn: true });
  }

  public published(name: string) { return this.publications.get(name); }

  public definitions(scope: HierarchyScope) {
    return [resourceWorkflowDefinition, ...[...this.publications.values()].filter(item =>
      buildStatePath(item.scope) === buildStatePath(scope)).map(item => ({
        ...item, version: String(item.version), tasks: [...(item.checks ?? []).map(check => ({ name: check.name, label: check.name })),
          ...resourceWorkflowDefinition.tasks.filter(task => item.finish !== "inspect" && (item.finish !== "reserve" || task.name !== fulfillRequest))],
      }))];
  }

  public restore(entry: LedgerEntry) {
    if (entry.type !== "CORE_WORKFLOW_PUBLISHED") return;
    const publication = entry.payload.publication as Published;
    this.publications.set(publication.name, publication);
    this.install(publication);
  }

  public clearPublications() { this.publications.clear(); }

  public publish(actor: Principal, scope: HierarchyScope, input: Publication) {
    return this.runtime.resourceOperations.transact(async () => {
      requirePermission(this.runtime, actor, "core:manage", scope);
      if (actor.category !== "human") throw new CoreError("A human manager is required to publish workflows.", 403);
      requireActiveScope(this.runtime, scope);
      const checks = input.checks ?? [];
      const validated = this.runtime.workflows.validateDAG({ name: input.slug, version: String(input.version), description: input.description,
        tasks: checks.map(check => ({ name: check.name, dependencies: check.dependencies })), failureStrategy: "hold_for_manual_intervention" });
      if (!validated.isValid) throw new CoreError(validated.error ?? "Invalid workflow dependencies.", 400);
      if (input.finish !== "inspect") {
        const pool = this.runtime.hierarchy.getScopedResource(scope, input.resourceId);
        if (!pool) throw new CoreError("Choose a resource in this scope.", 404);
        validateCapacityAmount(input.maximumAmount, this.runtime.ontology.getUnit(pool.unit));
      }
      const name = `scoped-${hashCanonical([buildStatePath(scope), input.slug, input.version])}`;
      const publication = { ...input, scope, name };
      const existing = this.publications.get(name);
      if (existing) {
        if (hashCanonical(existing) !== hashCanonical(publication)) throw new CoreError("Publish changes as a new version.", 409);
        return name;
      }
      const entry = await this.runtime.ledger.appendDurable("CORE_WORKFLOW_PUBLISHED", { scope, actorId: actor.actorId, publication });
      this.restore(entry);
      return name;
    });
  }

  public launch(actor: Principal, scope: HierarchyScope, input: CapacityRequest | Record<string, never>, key: string, name: string = resourceWorkflowDefinition.name, version = "1"): Promise<WorkflowExecutionRecord> {
    requirePermission(this.runtime, actor, "core:request", scope);
    const publication = this.publications.get(name);
    if (publication ? buildStatePath(publication.scope) !== buildStatePath(scope) || String(publication.version) !== version :
        name !== resourceWorkflowDefinition.name || version !== resourceWorkflowDefinition.version)
      throw new CoreError("Workflow version is unavailable in this scope.", 404);
    return this.runtime.workflows.executeWorkflow(name, input, {
      launch: {
        scope, actor: { id: actor.actorId, name: actor.name }, key,
        validate: () => {
          requireActiveScope(this.runtime, scope);
          if (publication?.finish === "inspect") {
            if (Object.keys(input).length) throw new CoreError("Inspection workflows take no capacity input.", 400);
            return;
          }
          if (!input.resourceId) throw new CoreError("Resource input is required.", 400);
          if (publication && (input.resourceId !== publication.resourceId || input.amount > publication.maximumAmount))
            throw new CoreError("The request exceeds the resource limits of this workflow version.", 400);
          const allocation = this.runtime.hierarchy.getScopedResource(scope, input.resourceId);
          if (!allocation) throw new CoreError("This resource is unavailable in the selected scope.", 404);
          validateCapacityAmount(input.amount, this.runtime.ontology.getUnit(allocation.unit));
          if (input.amount > allocation.totalCapacity) throw new CoreError("Enter an amount within this scope’s total capacity.", 409);
        },
      },
    });
  }

  public async recoverAfterRestart(): Promise<void> {
    for (const { workflowId } of this.runtime.workflows.listExecutions((record) =>
      (record.workflowName === resourceWorkflowDefinition.name || this.publications.has(record.workflowName)) && record.state === "paused" &&
      (Boolean(record.interruptedDuring) || record.waitingReason === "approval"))) {
      try {
        await this.advance(workflowId, true);
      } catch (error) {
        if (!(error instanceof WorkflowSubstrateError) || error.code !== "ERR_WORKFLOW_RECOVERY_CONFLICT") throw error;
        console.error("A resource workflow needs manual recovery.", { workflowId, error });
      }
    }
  }

  public canAdvance(record: WorkflowExecutionRecord): boolean {
    if (record.state !== "paused") return false;
    if (record.waitingReason !== "approval") return true;
    const operationId = resourceWorkflowOperationId(record);
    const operation = operationId && this.runtime.resourceOperations.get(operationId);
    return Boolean(operation && operation.status !== "requested");
  }

  public async drain(): Promise<void> {
    await Promise.allSettled(this.advancing.values());
  }

  private requireExecution(workflowId: string) {
    const record = this.runtime.workflows.getExecution(workflowId);
    if (!record?.scope || !record.launchedBy) throw new CoreError("Scoped workflow context is unavailable.", 409);
    return { scope: record.scope, launchedBy: record.launchedBy };
  }

  private requireLauncher(workflowId: string) {
    const { scope, launchedBy } = this.requireExecution(workflowId);
    const identity = this.runtime.identity.getActor(launchedBy.id);
    if (!identity) throw new CoreError("The workflow requester no longer has access.", 403);
    const actor: Principal = {
      actorId: identity.actorId, name: identity.name, category: identity.category,
      companyId: scope.companyId, roles: [...this.runtime.identity.resolveEffectiveRoles(identity.actorId)], operator: false,
    };
    if (!can(this.runtime, actor, "core:request", scope)) {
      throw new CoreError("The workflow requester no longer has permission in this scope.", 403);
    }
    requireActiveScope(this.runtime, scope);
    return { actor, scope };
  }

  private requireOperation(context: WorkflowTaskContext) {
    const submission = context.dependencyOutputs[submitRequest] as RequestOutput | undefined;
    const operation = submission && this.runtime.resourceOperations.get(submission.operationId);
    if (!operation || operation.workflowId !== context.workflowId) throw new CoreError("The linked capacity request is unavailable.", 409);
    return operation;
  }

  private async submit(input: CapacityRequest, { workflowId, idempotencyKey }: WorkflowTaskContext): Promise<RequestOutput> {
    return this.runtime.resourceOperations.transact(async () => {
      const { actor, scope } = this.requireLauncher(workflowId);
      const operation = await this.runtime.resourceOperations.request({ ...input, actor, scope, workflowId, idempotencyKey });
      return outcome(operation);
    });
  }

  private async fulfill(context: WorkflowTaskContext): Promise<RequestOutput> {
    return this.runtime.resourceOperations.transact(async () => {
      const operation = this.requireOperation(context);
      if (operation.status === "fulfilled") return outcome(operation);
      if (operation.status !== "reserved") throw new WorkflowTaskCancel(outcome(operation));
      const { actor } = this.requireLauncher(context.workflowId);
      return outcome(await this.runtime.resourceOperations.decide({
        actor, operationId: operation.id, transition: "fulfill", idempotencyKey: context.idempotencyKey,
        triggeredByWorkflow: context.workflowId,
      }));
    });
  }

  private scheduleAdvance(workflowId: string): void {
    void this.advance(workflowId, false).catch((error) => {
      console.error("Unable to continue a resource workflow.", { workflowId, error });
    });
  }

  private advance(workflowId: string, recoverInterrupted: boolean): Promise<void> {
    const existing = this.advancing.get(workflowId);
    if (existing) return existing;
    const pending = (async () => {
      await this.runtime.resourceOperations.whenIdle();
      const record = this.runtime.workflows.getExecution(workflowId);
      if (!record?.scope || !record.launchedBy || (record.workflowName !== resourceWorkflowDefinition.name && !this.publications.has(record.workflowName)) || record.state !== "paused") return;
      const approvalDecided = record.waitingReason === "approval" && this.canAdvance(record);
      if (approvalDecided || (recoverInterrupted && record.interruptedDuring)) {
        await this.runtime.workflows.resumeWorkflow(workflowId, undefined, recoverInterrupted ? "restart" : undefined);
      }
    })().finally(() => this.advancing.delete(workflowId));
    this.advancing.set(workflowId, pending);
    return pending;
  }
}
