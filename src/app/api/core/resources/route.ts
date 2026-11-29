import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { can, requirePermission, resolveScope, validateCapacityAmount, CoreError } from "@/lib/core/authority";

const mutation = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("adjust_capacity"), resourceId: z.string().min(1).max(160),
    expectedTotal: z.number().nonnegative(), newTotal: z.number().nonnegative(),
    reason: z.string().trim().min(1).max(500), commandId: z.uuid(),
  }),
  z.object({
    action: z.literal("register_resource"), name: z.string().trim().min(1).max(120),
    unit: z.string().min(1).max(32), amount: z.number().positive(),
  }),
  z.object({
    action: z.literal("register_unit"),
    symbol: z.string().trim().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/),
    name: z.string().trim().min(1).max(80), precision: z.number().int().min(0).max(6),
  }),
]);

export async function GET(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const scope = resolveScope(runtime, query);
    if (scope.level !== "company") throw new CoreError("The resource registry belongs to the company.", 400);
    requirePermission(runtime, principal, "core:view", scope);
    await runtime.resourceOperations.whenIdle();
    return NextResponse.json({
      units: runtime.ontology.listUnits().map(({ symbol, name, isFractional, precision }) => ({ symbol, name, isFractional, precision })),
      canManage: principal.category === "human" && can(runtime, principal, "core:manage", scope),
    });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const scope = resolveScope(runtime, query);
    if (scope.level !== "company") throw new CoreError("The resource registry belongs to the company.", 400);
    const body = mutation.parse(await request.json());
    const result = await runtime.resourceOperations.transact(async () => {
      requirePermission(runtime, principal, "core:manage", scope);
      if (principal.category !== "human") throw new CoreError("A human resource manager is required.", 403);
      if (body.action === "adjust_capacity") {
        const prior = runtime.ledger.getEntries().find(entry => entry.type === "RESOURCE_FUNDED" &&
          entry.payload.actorId === principal.actorId && entry.payload.commandId === body.commandId);
        if (prior) {
          await runtime.ledger.whenDurable();
          if (prior.payload.resourceId !== body.resourceId || prior.payload.expectedTotal !== body.expectedTotal ||
              prior.payload.newTotalCapacity !== body.newTotal || prior.payload.reason !== body.reason)
            throw new CoreError("This command was already used for a different adjustment.", 409);
          return { sequence: prior.sequence };
        }
        const pool = runtime.worldModel.getResource(body.resourceId);
        if (!pool) throw new CoreError("Resource pool not found.", 404);
        if (pool.totalCapacity !== body.expectedTotal) throw new CoreError("Capacity changed. Refresh before adjusting it.", 409);
        const unit = runtime.ontology.getUnit(pool.unit);
        validateCapacityAmount(body.newTotal, unit);
        const precision = unit?.isFractional ? unit.precision ?? 6 : unit ? 0 : 6;
        const delta = Number((body.newTotal - pool.totalCapacity).toFixed(precision));
        const available = Number((pool.availableCapacity + delta).toFixed(precision));
        if (!delta || available < 0) throw new CoreError("Choose a different total that covers all reserved and allocated capacity.", 409);
        const event = runtime.ledger.append("RESOURCE_FUNDED", {
          ...body, actorId: principal.actorId, amountAdded: delta, newAvailableCapacity: available, newTotalCapacity: body.newTotal,
        });
        runtime.worldModel.updateResource(pool.id, { availableCapacity: available, totalCapacity: body.newTotal });
        await runtime.ledger.whenDurable();
        return { sequence: event.sequence };
      }
      if (body.action === "register_unit") {
        if (runtime.ontology.getUnit(body.symbol)) throw new CoreError("This unit symbol is already registered.", 409);
        const unit = runtime.ontology.registerUnit({
          symbol: body.symbol, name: body.name, dimension: "custom",
          isFractional: body.precision > 0, precision: body.precision,
        });
        await runtime.ledger.appendDurable("ONTOLOGY_UNIT_REGISTERED", { unit, actorId: principal.actorId });
        return { unit };
      }
      const unit = runtime.ontology.getUnit(body.unit);
      if (!unit) throw new CoreError("Choose a registered unit.", 400);
      validateCapacityAmount(body.amount, unit);
      const resource = runtime.registerDynamicResource({
        id: `res-${randomUUID()}`, name: body.name, type: "custom", unit: body.unit, totalCapacity: body.amount,
        metadata: { createdBy: principal.actorId },
      });
      await runtime.ledger.whenDurable();
      return { resource };
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return coreFailure(error);
  }
}
