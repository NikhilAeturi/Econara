import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope, scopeQuery } from "@/lib/api/principal";
import { CoreError, requirePermission, resolveScope } from "@/lib/core/authority";
import { handoffNextStepLimit, handoffPageSize } from "@/lib/core/handoff-types";

const querySchema = scopeQuery.extend({
  id: z.uuid().optional(),
  view: z.enum(["mine", "assigned", "sent"]).default("mine"),
  status: z.enum(["open", "completed", "cancelled"]).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  recipients: z.enum(["true", "false"]).default("false"),
});
const command = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"), recipientId: z.string().min(1).max(128),
    nextStep: z.string().trim().min(1).max(handoffNextStepLimit),
  }),
  z.strictObject({ action: z.enum(["complete", "cancel"]), id: z.uuid() }),
]);
const requestKey = z.string().min(8).max(128).regex(/^[A-Za-z0-9_-]+$/);
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const query = querySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const scope = resolveScope(runtime, query);
    if (scope.level !== "company") requirePermission(runtime, principal, "core:view", scope);
    await runtime.resourceOperations.whenIdle();
    const canCreate = !principal.operator && runtime.teamHandoffs.isOpenScope(scope);
    if (query.id) {
      const handoff = runtime.teamHandoffs.getVisible(principal, scope, query.id);
      if (!handoff) throw new CoreError("Handoff not found in this scope.", 404);
      return NextResponse.json({ handoff, actorId: principal.actorId, canCreate }, { headers });
    }
    const all = runtime.teamHandoffs.listVisible(principal, scope, query.view, query.status);
    return NextResponse.json({
      handoffs: all.slice((query.page - 1) * handoffPageSize, query.page * handoffPageSize),
      total: all.length, actorId: principal.actorId, canCreate,
      ...(query.recipients === "true" && { recipients: runtime.teamHandoffs.recipients(principal, scope) }),
    }, { headers });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime } = await authenticateRequest(request, query.companyId);
    const body = command.parse(await request.json());
    const key = requestKey.parse(request.headers.get("idempotency-key"));
    const handoff = await runtime.resourceOperations.transact(async () => {
      const { principal } = await authenticateRequest(request, runtime.companyId);
      return runtime.teamHandoffs.mutate(principal, resolveScope(runtime, query), body, key);
    });
    return NextResponse.json({ handoff }, { status: body.action === "create" ? 201 : 200, headers });
  } catch (error) {
    return coreFailure(error);
  }
}
