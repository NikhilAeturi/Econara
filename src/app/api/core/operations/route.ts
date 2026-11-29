import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope, scopeQuery } from "@/lib/api/principal";
import { can, requirePermission, resolveScope, validateCapacityAmount, CoreError } from "@/lib/core/authority";
import { requireDelegatedRequest } from "@/lib/core/delegations";
import { canReadResourceOperation, canReviewResourceOperation, resourceOperationActions } from "@/lib/core/resource-access";
import { buildStatePath, scopeContains } from "@/lib/hierarchy/state-paths";

const amount = z.number().min(1e-9).max(Number.MAX_SAFE_INTEGER);
const mutation = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("request"),
    resourceId: z.string().min(1).max(160), amount, reason: z.string().trim().min(1).max(500),
    delegationId: z.string().max(160).optional(),
    destination: scopeQuery.omit({ companyId: true }).optional(),
  }),
  z.object({
    action: z.enum(["approve", "reject", "release", "fulfill", "withdraw"]),
    operationId: z.uuid(), note: z.string().trim().max(500).optional(),
  }),
]);
const requestKey = z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/);

export async function GET(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const scope = resolveScope(runtime, query);
    await runtime.resourceOperations.whenIdle();
    const params = new URL(request.url).searchParams;
    const id = params.get("receipt");
    if (id) {
      const operation = runtime.resourceOperations.get(z.uuid().parse(id));
      if (!operation || !canReadResourceOperation(runtime, principal, operation)) throw new CoreError("Operation not found.", 404);
      return NextResponse.json({
        version: 1, companyId: runtime.companyId, operationId: id,
        signerPublicKey: runtime.keyPair.publicKey, receipts: runtime.resourceOperations.receipts(operation.id),
      }, { headers: { "Content-Disposition": `attachment; filename="econara-${id}.json"` } });
    }

    if (scope.level !== "company") requirePermission(runtime, principal, "core:view", scope);
    const includeDescendants = params.get("rollup") === "true";
    const scopePath = buildStatePath(scope);
    const operationId = params.get("operationId");
    if (operationId !== null) {
      const operation = runtime.resourceOperations.get(z.uuid().parse(operationId));
      if (!operation || buildStatePath(operation.scope) !== scopePath || !canReadResourceOperation(runtime, principal, operation)) {
        throw new CoreError("Operation not found.", 404);
      }
      const actions = resourceOperationActions(runtime, principal, operation);
      return NextResponse.json({
        resources: [], canViewResources: false, canRequest: false,
        operations: [{ ...operation, ...actions }], pending: Number(actions.canReview), total: 1,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const operations = runtime.resourceOperations.list()
      .filter((op) => canReadResourceOperation(runtime, principal, op) && (includeDescendants
        ? scopeContains(scope, op.scope) : buildStatePath(op.scope) === scopePath))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
      .map((operation) => ({ ...operation, ...resourceOperationActions(runtime, principal, operation) }));
    const resources = can(runtime, principal, "core:view", scope)
      ? scope.level === "company"
        ? runtime.worldModel.listResources().map((resource) => runtime.hierarchy.getScopedResource(scope, resource.id)!)
        : runtime.hierarchy.listScopedResources(scope)
      : [];

    const page = z.coerce.number().int().min(1).max(100_000).parse(params.get("page") ?? 1);
    return NextResponse.json({
      resources, canViewResources: can(runtime, principal, "core:view", scope),
      canRequest: can(runtime, principal, "core:request", scope),
      pending: operations.filter((op) => op.canReview).length,
      total: operations.length,
      operations: (params.get("review") === "true" ? operations.filter((op) => op.canReview) : operations)
        .slice((page - 1) * 50, page * 50),
    });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const command = mutation.parse(await request.json());
    const idempotencyKey = requestKey.parse(request.headers.get("idempotency-key"));
    const operation = await runtime.resourceOperations.transact(async () => {
      const scope = resolveScope(runtime, query);
      if (command.action === "request") {
        if (command.delegationId) {
          if (command.destination) throw new CoreError("Delegations authorize use within their scope.", 403);
          requireDelegatedRequest(runtime, scope, principal, command.delegationId, command.resourceId, command.amount);
        } else requirePermission(runtime, principal, "core:request", scope);
        if ((scope.workspaceId && runtime.hierarchy.getWorkspace(scope.workspaceId)?.status !== "active") ||
            (scope.projectId && runtime.hierarchy.getProject(scope.projectId)?.status !== "active")) {
          throw new CoreError("Only active scopes can accept new requests.", 409);
        }
        const destination = command.destination ? resolveScope(runtime, command.destination) : undefined;
        if (destination) {
          requirePermission(runtime, principal, "core:view", destination);
          if ((destination.workspaceId && runtime.hierarchy.getWorkspace(destination.workspaceId)?.status !== "active") ||
              (destination.projectId && runtime.hierarchy.getProject(destination.projectId)?.status !== "active")) {
            throw new CoreError("Choose an active destination.", 409);
          }
        }
        const resource = runtime.worldModel.getResource(command.resourceId);
        validateCapacityAmount(command.amount, resource && runtime.ontology.getUnit(resource.unit));
        return runtime.resourceOperations.request({
          actor: principal, scope, destination, resourceId: command.resourceId,
          delegationId: command.delegationId, amount: command.amount, reason: command.reason, idempotencyKey,
        });
      }

      const current = runtime.resourceOperations.get(command.operationId);
      if (!current || buildStatePath(scope) !== buildStatePath(current.scope) || !canReadResourceOperation(runtime, principal, current)) {
        throw new CoreError("Operation not found.", 404);
      }
      const reviewer = canReviewResourceOperation(runtime, principal, current);
      if (command.action === "approve" || command.action === "reject") {
        if (!reviewer) throw new CoreError("A human reviewer with authority in this scope is required.", 403);
      } else if (!reviewer && (current.requester.id !== principal.actorId || !can(runtime, principal, "core:request", scope))) {
        throw new CoreError("Only the requester or an authorized human reviewer can complete this operation.", 403);
      }
      if (command.action === "fulfill" && current.destination &&
          ((current.destination.workspaceId && runtime.hierarchy.getWorkspace(current.destination.workspaceId)?.status !== "active") ||
           (current.destination.projectId && runtime.hierarchy.getProject(current.destination.projectId)?.status !== "active"))) {
        throw new CoreError("The destination scope is no longer active.", 409);
      }
      return runtime.resourceOperations.decide({
        actor: principal, operationId: current.id, transition: command.action, note: command.note, idempotencyKey,
      });
    });
    return NextResponse.json({ operation }, { status: command.action === "request" ? 201 : 200 });
  } catch (error) {
    return coreFailure(error);
  }
}
