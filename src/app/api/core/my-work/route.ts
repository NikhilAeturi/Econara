import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, scopeQuery } from "@/lib/api/principal";
import { requirePermission, resolveScope } from "@/lib/core/authority";
import { listMyWork } from "@/lib/core/my-work";
import type { MyWorkPageData } from "@/lib/core/my-work-types";

const options = scopeQuery.extend({
  rollup: z.enum(["true", "false"]).default("false"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export async function GET(request: Request) {
  try {
    const query = options.parse(Object.fromEntries(new URL(request.url).searchParams));
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const scope = resolveScope(runtime, query);
    const rollup = query.rollup === "true";
    if (!rollup || scope.level !== "company") requirePermission(runtime, principal, "core:view", scope);
    await runtime.resourceOperations.whenIdle();
    const items = listMyWork(runtime, principal, scope, rollup);
    const page = Math.min(query.page, Math.max(1, Math.ceil(items.length / query.limit)));
    const offset = (page - 1) * query.limit;
    const result: MyWorkPageData = {
      items: items.slice(offset, offset + query.limit), total: items.length, page, limit: query.limit,
    };
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return coreFailure(error);
  }
}
