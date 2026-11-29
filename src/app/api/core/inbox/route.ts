import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, scopeQuery } from "@/lib/api/principal";
import { inboxPolicy } from "@/lib/core/inbox-policy";
import { can, CoreError, requirePermission, resolveScope, type Principal } from "@/lib/core/authority";
import type { CoreInboxItem, CoreInboxPage, CoreInboxAlertPage } from "@/lib/core/inbox-types";
import { listCoreInboxAlerts } from "@/lib/core/inbox-alerts";
import { canReadResourceOperation, resourceOperationActions } from "@/lib/core/resource-access";
import type { ResourceOperation } from "@/lib/core/resource-types";
import { scopeContains } from "@/lib/hierarchy/state-paths";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import type { ManagedCompanyRuntime } from "@/lib/runtime/action-runtime";

const pageSize = 50;
const inboxQuery = scopeQuery.extend({
  rollup: z.enum(["true", "false"]).default("false"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  filter: z.enum(["all", "review", "alerts"]).default("all"),
});
const acknowledgment = z.object({ action: z.literal("acknowledge"), id: z.string().min(1).max(128) });
const privateResponse = { headers: { "Cache-Control": "private, no-store" } };

async function inboxScope(request: Request) {
  const query = inboxQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  const { runtime, principal } = await authenticateRequest(request, query.companyId);
  const scope = resolveScope(runtime, query);
  if (scope.level !== "company") requirePermission(runtime, principal, "core:view", scope);
  return { runtime, principal, scope, query };
}

function inboxItem(
  runtime: ManagedCompanyRuntime, actor: Principal, scope: HierarchyScope, rollup: boolean, operation: ResourceOperation,
): CoreInboxItem | undefined {
  if (!scopeContains(scope, operation.scope) || (!rollup && scope.level !== operation.scope.level) ||
      !canReadResourceOperation(runtime, actor, operation)) return;

  const actions = resourceOperationActions(runtime, actor, operation);
  if (!actions.canReview && (operation.requester.id !== actor.actorId || operation.status === "requested")) return;
  const kind = actions.canReview ? "approval_requested" : "operation_updated";
  const id = kind === "approval_requested" ? `${kind}:${operation.id}` : `${kind}:${operation.id}:${operation.status}`;
  return {
    id, kind, scope: operation.scope, operation: { ...operation, ...actions },
    createdAt: actions.canReview ? operation.createdAt : operation.updatedAt,
    acknowledgedAt: runtime.inboxAcknowledgments.get(actor.actorId, id),
  };
}

export async function GET(request: Request) {
  try {
    const { runtime, principal, scope, query } = await inboxScope(request);
    if (query.filter === "alerts") {
      await runtime.inboxDeadlines.synchronize();
      const alerts = listCoreInboxAlerts(runtime, principal, scope, query.rollup === "true");
      const result: CoreInboxAlertPage = {
        ...(principal.category === "human" && can(runtime, principal, "core:manage", scope) ? runtime.inboxDeadlines.policy(scope) : {}),
        alerts: alerts.slice((query.page - 1) * pageSize, query.page * pageSize),
        total: alerts.length, unread: alerts.filter(({ acknowledgedAt }) => !acknowledgedAt).length,
      };
      return NextResponse.json(result, privateResponse);
    }
    await runtime.resourceOperations.whenIdle();
    const items = runtime.resourceOperations.list()
      .flatMap((operation) => inboxItem(runtime, principal, scope, query.rollup === "true", operation) ?? [])
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    const pending = items.filter((item) => item.kind === "approval_requested");
    const selected = query.filter === "review" ? pending : items;
    const result: CoreInboxPage = {
      items: selected.slice((query.page - 1) * pageSize, query.page * pageSize),
      total: selected.length, pending: pending.length,
      unread: selected.filter((item) => !item.acknowledgedAt).length,
    };
    return NextResponse.json(result, privateResponse);
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { runtime, principal, scope, query } = await inboxScope(request);
    const body = await request.json();
    if (body?.action === "set_policy") {
      const update = z.object({ policy: inboxPolicy, revision: z.number().int().nonnegative() }).parse(body);
      const saved = await runtime.resourceOperations.transact(async () => {
        const { principal: current } = await authenticateRequest(request, scope.companyId);
        requirePermission(runtime, current, "core:manage", scope);
        if (current.category !== "human") throw new CoreError("A human manager is required.", 403);
        return runtime.inboxDeadlines.setPolicy(scope, current.actorId, update.policy, update.revision);
      });
      return NextResponse.json(saved, privateResponse);
    }
    const { id } = acknowledgment.parse(body);
    const acknowledgedAt = await runtime.resourceOperations.transact(async () => {
      const operation = runtime.resourceOperations.get(id.split(":")[1]);
      const item = query.filter === "alerts"
        ? listCoreInboxAlerts(runtime, principal, scope, query.rollup === "true").find((alert) => alert.id === id)
        : operation && inboxItem(runtime, principal, scope, query.rollup === "true", operation);
      if (!item || item.id !== id) throw new CoreError("Inbox item not found.", 404);
      return runtime.inboxAcknowledgments.acknowledge(principal.actorId, id, item.scope);
    });
    return NextResponse.json({ id, acknowledgedAt }, privateResponse);
  } catch (error) {
    return coreFailure(error);
  }
}
