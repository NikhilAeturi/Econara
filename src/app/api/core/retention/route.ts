import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, scopeQuery } from "@/lib/api/principal";
import { CoreError, isCompanyAdmin, resolveScope } from "@/lib/core/authority";
import { maximumRetentionDays, retentionCategories } from "@/lib/core/retention";
import { redactionMarker } from "@/lib/crypto/ledger-redactions";

const filters = scopeQuery.extend({
  rollup: z.enum(["true", "false"]).default("false"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});
const command = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"), recordId: z.uuid(),
    category: z.enum(retentionCategories),
    details: z.string().trim().min(1).max(4000).refine((value) => value !== redactionMarker, "Enter private note details."),
    retentionDays: z.number().int().min(1).max(maximumRetentionDays),
  }),
  z.strictObject({ action: z.enum(["reveal", "erase"]), recordId: z.uuid() }),
]);
const headers = { "Cache-Control": "private, no-store" };

async function context(request: Request) {
  const query = filters.parse(Object.fromEntries(new URL(request.url).searchParams));
  const { runtime, principal } = await authenticateRequest(request, query.companyId);
  if (principal.category !== "human" || !isCompanyAdmin(runtime, principal)) {
    throw new CoreError("Company administration is required.", 403);
  }
  const scope = resolveScope(runtime, query);
  await runtime.retention.enforceExpiry();
  return { runtime, principal, scope, query };
}

export async function GET(request: Request) {
  try {
    const { runtime, scope, query } = await context(request);
    return NextResponse.json(runtime.retention.list(scope, query.rollup === "true", query.page), { headers });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { runtime, principal, scope } = await context(request);
    const input = command.parse(await request.json());
    if (input.action === "create") {
      const record = await runtime.retention.create(scope, principal.actorId, input.category, input.details, input.retentionDays, input.recordId);
      return NextResponse.json({ record }, { status: 201, headers });
    }
    if (input.action === "reveal") {
      const details = await runtime.retention.reveal(scope, input.recordId, principal.actorId);
      return NextResponse.json({ details }, { headers });
    }
    await runtime.retention.erase(scope, input.recordId, principal.actorId);
    return NextResponse.json({ erased: true }, { headers });
  } catch (error) {
    return coreFailure(error);
  }
}
