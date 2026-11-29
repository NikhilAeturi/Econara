import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { can, CoreError, isCompanyAdmin, requirePermission, resolveScope, type Principal } from "@/lib/core/authority";
import { workflowPublication, resourceWorkflowAction, resourceWorkflowDefinition, resourceWorkflowOperationId } from "@/lib/core/resource-workflow";
import { canManageWorkflow, canRecoverWorkflow } from "@/lib/core/workflow-access";
import { buildStatePath, isPathInScope } from "@/lib/hierarchy/state-paths";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import type { ManagedCompanyRuntime } from "@/lib/runtime/action-runtime";
import type { DLQEntry, WorkflowExecutionRecord } from "@/lib/workflows/types";

const runId = z.string().startsWith("wf-").max(128);
const dlqId = z.string().startsWith("dlq-").max(128);
const idempotencyKey = z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/);
const capacityRequest = z.strictObject({
  resourceId: z.string().min(1).max(160),
  amount: z.number().min(1e-9).max(Number.MAX_SAFE_INTEGER),
  reason: z.string().trim().min(1).max(500),
});
const actionContract = { ...resourceWorkflowAction, inputSchema: z.toJSONSchema(capacityRequest, { io: "input" }) };
const privateResponse = { headers: { "Cache-Control": "private, no-store" } };
const commandSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("publish"), definition: workflowPublication }),
  z.strictObject({ action: z.literal("start"), workflowName: z.union([z.literal(resourceWorkflowDefinition.name), z.string().regex(/^scoped-[a-f0-9]{64}$/)]), version: z.string().regex(/^[1-9][0-9]{0,6}$/), input: z.union([capacityRequest, z.strictObject({})]) }),
  z.strictObject({ action: z.literal("invoke"), actionName: z.literal(resourceWorkflowAction.name), version: z.literal(resourceWorkflowAction.version), input: capacityRequest }),
  z.strictObject({ action: z.literal("resume"), workflowId: runId }),
  z.strictObject({ action: z.enum(["retry", "discard"]), workflowId: runId, dlqId }),
]);

function matchesScope(scope: HierarchyScope, parent: HierarchyScope, rollup: boolean) {
  return scope.companyId === parent.companyId && (rollup
    ? isPathInScope(buildStatePath(scope), parent)
    : buildStatePath(scope) === buildStatePath(parent));
}

function describeExecution(runtime: ManagedCompanyRuntime, principal: Principal, record: WorkflowExecutionRecord, dlq: DLQEntry[]) {
  const published = runtime.resourceWorkflow.published(record.workflowName);
  const canResume = canRecoverWorkflow(runtime, principal, record) && runtime.resourceWorkflow.canAdvance(record);
  const canDiscard = Boolean(record.scope && canManageWorkflow(runtime, principal, record.scope));
  const operationId = resourceWorkflowOperationId(record);
  return {
    workflowId: record.workflowId, workflowName: record.workflowName, displayName: published?.displayName, workflowVersion: record.workflowVersion,
    scope: record.scope, launchedBy: record.launchedBy, state: record.state, waitingReason: record.waitingReason,
    operationId, resourceStatus: operationId ? runtime.resourceOperations.get(operationId)?.status : undefined,
    startedAt: record.startedAt, completedAt: record.completedAt, completedCount: record.completedTasks.length,
    lastRecovery: record.lastRecovery, error: record.error, canResume,
    tasks: Object.fromEntries(Object.values(record.tasks).map(({ taskName, status, attemptCount, startedAt, completedAt, error, output }) => {
      const check = published?.checks?.find(item => item.name === taskName);
      const canInspect = check && record.scope && (check.type !== "file_digest" || can(runtime, principal, "files:read", record.scope));
      return [taskName, { taskName, status, attemptCount, startedAt, completedAt, error, result: canInspect ? output : undefined }];
    })),
    dlq: dlq.map(({ id, taskName, attemptCount, lastError, status, enqueuedAt, resolvedByActorId }) => ({
      id, taskName, attemptCount, lastError, status, enqueuedAt, resolvedByActorId,
      canRetry: status === "unresolved" && canResume, canDiscard: status === "unresolved" && canDiscard,
    })),
  };
}

async function scopedRequest(request: Request) {
  const query = requestScope(request);
  const { runtime, principal } = await authenticateRequest(request, query.companyId);
  return { runtime, principal, scope: resolveScope(runtime, query) };
}

export async function GET(request: Request) {
  try {
    const { runtime, principal, scope } = await scopedRequest(request);
    const params = new URL(request.url).searchParams;
    const rollup = params.get("rollup") === "true";
    const includeLegacy = !params.has("rollup") && scope.level === "company" &&
      principal.category === "human" && isCompanyAdmin(runtime, principal);
    const page = z.coerce.number().int().min(1).max(100_000).parse(params.get("page") ?? 1);
    const id = params.has("workflowId") ? runId.parse(params.get("workflowId")) : undefined;
    if (!rollup || scope.level !== "company") requirePermission(runtime, principal, "core:view", scope);
    await runtime.resourceOperations.whenIdle();

    const canView = can(runtime, principal, "core:view", scope);
    const active = (!scope.workspaceId || runtime.hierarchy.getWorkspace(scope.workspaceId)?.status === "active") &&
      (!scope.projectId || runtime.hierarchy.getProject(scope.projectId)?.status === "active");
    const resources = canView ? scope.level === "company"
      ? runtime.worldModel.listResources().map((resource) => runtime.hierarchy.getScopedResource(scope, resource.id)!)
      : runtime.hierarchy.listScopedResources(scope) : [];
    const canRead = (record: Readonly<WorkflowExecutionRecord>) => record.scope
      ? matchesScope(record.scope, scope, rollup) && can(runtime, principal, "core:view", record.scope)
      : includeLegacy;
    if (id) {
      const record = runtime.workflows.getExecution(id);
      if (!record || !canRead(record)) throw new CoreError("Workflow execution not found.", 404);
      return NextResponse.json({
        execution: describeExecution(runtime, principal, record, runtime.workflows.getDLQEntries({ workflowId: id })),
        definitions: runtime.resourceWorkflow.definitions(record.scope ?? scope),
      }, privateResponse);
    }
    const visible = runtime.workflows.listExecutions(canRead);
    const dlqByExecution = new Map<string, DLQEntry[]>();
    for (const entry of runtime.workflows.getDLQEntries()) {
      const entries = dlqByExecution.get(entry.workflowId) ?? [];
      entries.push(entry);
      dlqByExecution.set(entry.workflowId, entries);
    }
    const executions = visible.slice((page - 1) * 50, page * 50)
      .map((record) => describeExecution(runtime, principal, record, dlqByExecution.get(record.workflowId) ?? []));
    return NextResponse.json({
      definitions: canView ? runtime.resourceWorkflow.definitions(scope) : visible.length ? [resourceWorkflowDefinition] : [],
      canPublish: active && canManageWorkflow(runtime, principal, scope),
      actions: canView ? [actionContract] : [],
      resources, executions, total: visible.length,
      canStart: active && can(runtime, principal, "core:request", scope),
    }, privateResponse);
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { runtime, principal, scope } = await scopedRequest(request);
    const input: unknown = await request.json();
    const legacy = z.strictObject({ workflowId: runId }).safeParse(input);
    const command = legacy.success ? { action: "resume" as const, workflowId: legacy.data.workflowId } : commandSchema.parse(input);
    if (command.action === "publish") {
      const name = await runtime.resourceWorkflow.publish(principal, scope, command.definition);
      return NextResponse.json({ name }, { status: 201 });
    }
    if (command.action === "start" || command.action === "invoke") {
      const key = idempotencyKey.parse(request.headers.get("idempotency-key"));
      const record = await runtime.resourceWorkflow.launch(principal, scope, command.input as z.infer<typeof capacityRequest> | Record<string, never>, key, command.action === "start" ? command.workflowName : resourceWorkflowDefinition.name, command.version);
      return NextResponse.json({
        workflowId: record.workflowId, state: record.state, completedCount: record.completedTasks.length,
        execution: describeExecution(runtime, principal, record, runtime.workflows.getDLQEntries({ workflowId: record.workflowId })),
      }, { status: 201 });
    }

    const { workflowId } = command;
    const record = runtime.workflows.getExecution(workflowId);
    if (legacy.success && scope.level === "company" && principal.category === "human" && isCompanyAdmin(runtime, principal) && record && !record.scope) {
      const result = await runtime.workflows.resumeWorkflow(workflowId, principal.actorId);
      return NextResponse.json({ workflowId, state: result.state, completedCount: result.completedTasks.length });
    }
    if (!record?.scope || !matchesScope(record.scope, scope, false) || !can(runtime, principal, "core:view", scope)) {
      throw new CoreError("Workflow execution not found.", 404);
    }
    if (command.action === "discard" ? !canManageWorkflow(runtime, principal, scope) : !canRecoverWorkflow(runtime, principal, record)) {
      throw new CoreError("Your role does not allow recovery in this scope.", 403);
    }
    if (command.action !== "discard" && !runtime.resourceWorkflow.canAdvance(record)) {
      throw new CoreError("The workflow cannot continue in its current state.", 409);
    }
    if (command.action === "resume") {
      await runtime.workflows.resumeWorkflow(workflowId, principal.actorId);
    } else {
      const failure = runtime.workflows.getDLQEntries({ workflowId }).find(({ id }) => id === command.dlqId);
      if (!failure) throw new CoreError("Workflow task failure not found.", 404);
      if (command.action === "retry") await runtime.workflows.retryDLQEntry(failure.id, principal.actorId);
      else {
        runtime.workflows.discardDLQEntry(failure.id, principal.actorId);
        await runtime.ledger.whenDurable();
      }
    }
    const result = runtime.workflows.getExecution(workflowId)!;
    return NextResponse.json({
      workflowId, state: result.state, completedCount: result.completedTasks.length,
      execution: describeExecution(runtime, principal, result, runtime.workflows.getDLQEntries({ workflowId })),
    });
  } catch (error) {
    return coreFailure(error);
  }
}
