import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { CoreError, requirePermission, resolveScope } from "@/lib/core/authority";
import { advanceScopeCatchUp, catchUpPageSize, readScopeCatchUp } from "@/lib/core/scope-catch-up";

const headers = { "Cache-Control": "private, no-store" };
const catchUpCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start") }),
  z.strictObject({ action: z.literal("mark_reviewed"), ids: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(catchUpPageSize) }),
]);

async function context(request: Request) {
  const selection = requestScope(request);
  const { runtime, principal } = await authenticateRequest(request, selection.companyId);
  const scope = resolveScope(runtime, selection);
  if (scope.level === "company") throw new CoreError("Choose a workspace or project.", 400);
  requirePermission(runtime, principal, "core:view", scope);
  return { runtime, principal, scope };
}

export async function GET(request: Request) {
  try {
    const { runtime, principal, scope } = await context(request);
    await runtime.resourceOperations.whenIdle();
    requirePermission(runtime, principal, "core:view", scope);
    return NextResponse.json(readScopeCatchUp(runtime, principal, scope), { headers });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { runtime, scope } = await context(request);
    const command = catchUpCommand.parse(await request.json());
    await runtime.resourceOperations.transact(async () => {
      const { principal } = await authenticateRequest(request, scope.companyId);
      requirePermission(runtime, principal, "core:view", scope);
      await advanceScopeCatchUp(runtime, principal, scope, command);
    });
    return NextResponse.json({ saved: true }, { headers });
  } catch (error) {
    return coreFailure(error);
  }
}
