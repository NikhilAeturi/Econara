import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, scopeQuery } from "@/lib/api/principal";
import { resolveScope } from "@/lib/core/authority";
import { readResourceDecisionBrief } from "@/lib/core/resource-decision-brief";

const query = scopeQuery.extend({ operationId: z.uuid() });

export async function GET(request: Request) {
  try {
    const { companyId, workspaceId, projectId, operationId } = query.parse(Object.fromEntries(new URL(request.url).searchParams));
    const { runtime } = await authenticateRequest(request, companyId);
    const brief = await runtime.resourceOperations.transact(async () => {
      const { principal } = await authenticateRequest(request, runtime.companyId);
      const scope = resolveScope(runtime, { workspaceId, projectId });
      return readResourceDecisionBrief(runtime, principal, scope, operationId);
    });
    return NextResponse.json(brief, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return coreFailure(error);
  }
}
