import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, scopeQuery } from "@/lib/api/principal";
import { requirePermission, resolveScope } from "@/lib/core/authority";
import { buildCoreMetrics, metricsWindows } from "@/lib/core/metrics";

import { operationalMinutes } from "@/lib/core/operational-window";

const metricsQuery = scopeQuery.extend({
  rollup: z.enum(["true", "false"]).default("false"),
  minutes: z.coerce.number().pipe(z.literal(operationalMinutes)).default(5),
  days: z.coerce.number().pipe(z.literal(metricsWindows)).default(30),
});

export async function GET(request: Request) {
  try {
    const query = metricsQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const scope = resolveScope(runtime, query);
    const rollup = query.rollup === "true";
    if (scope.level !== "company" || !rollup) requirePermission(runtime, principal, "core:view", scope);
    await runtime.resourceOperations.whenIdle();
    return NextResponse.json(buildCoreMetrics(runtime, principal, scope, rollup, query.days, new Date(), query.minutes), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return coreFailure(error);
  }
}
