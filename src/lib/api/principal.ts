import { NextResponse } from "next/server";
import { z } from "zod";
import { runtimeService } from "@/lib/runtime-service";
import { ACTOR_COOKIE, bearerCredential, getCookie, parseActorAccessKey, verifyActorSession } from "./actor-session";
import { getOperatorKey, OPERATOR_ACTOR_ID, OPERATOR_COOKIE, requestOrigin, verifyOperatorKey, verifyOperatorSession } from "./operator-session";
import { CoreError, type Principal } from "@/lib/core/authority";

export async function authenticateRequest(request: Request, requestedCompanyId?: string) {
  const bearer = bearerCredential(request);
  if ((!bearer || request.headers.has("cookie")) &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method) && !requestOrigin(request)) {
    throw new CoreError("Request origin is not permitted.", 403);
  }
  const accessKey = bearer ? parseActorAccessKey(bearer) : undefined;
  const cookie = !bearer && getCookie(request, ACTOR_COOKIE);
  const session = cookie ? await verifyActorSession(cookie) : undefined;

  if (accessKey || session) {
    const companyId = accessKey?.companyId ?? session!.companyId;
    if (requestedCompanyId && requestedCompanyId !== companyId) throw new CoreError("Company not found.", 404);
    if (!runtimeService.hostRuntime.getTenant(companyId)) throw new CoreError("Sign in to continue.", 401);
    const runtime = await runtimeService.ready(companyId);
    const credential = accessKey
      ? runtime.actorCredentials.authenticate(accessKey.credentialId, accessKey.secret)
      : runtime.actorCredentials.authenticateSession(session!);
    const actor = credential && runtime.identity.getActor(credential.actorId);
    if (!actor || actor.offboardedAt || (session && actor.category !== "human")) throw new CoreError("Sign in to continue.", 401);
    const principal: Principal = {
      actorId: actor.actorId, companyId, name: actor.name, category: actor.category,
      roles: Array.from(runtime.identity.resolveEffectiveRoles(actor.actorId)), operator: false,
    };
    return { principal, runtime, session, credentialId: credential.id };
  }

  const key = getOperatorKey();
  const legacyCookie = !bearer && !cookie && getCookie(request, OPERATOR_COOKIE);
  const accepted = key && (bearer
    ? await verifyOperatorKey(bearer, key)
    : legacyCookie && await verifyOperatorSession(legacyCookie, key));
  if (!accepted) throw new CoreError("Sign in to continue.", 401);
  const companyId = requestedCompanyId || runtimeService.companyId;
  if (!runtimeService.hostRuntime.getTenant(companyId)) throw new CoreError("Company not found.", 404);
  const runtime = await runtimeService.ready(companyId);
  const principal: Principal = {
    actorId: OPERATOR_ACTOR_ID, companyId, name: "Instance operator", category: "human",
    roles: ["role:admin"], operator: true,
  };
  return { principal, runtime, session: undefined, credentialId: undefined };
}

export const scopeQuery = z.object({
  companyId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
  workspaceId: z.string().min(1).max(128).optional(),
  projectId: z.string().min(1).max(128).optional(),
});

export function requestScope(request: Request) {
  return scopeQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
}

export function coreFailure(error: unknown) {
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return NextResponse.json({ error: error instanceof z.ZodError ? error.issues[0]?.message || "Invalid request." : "Invalid request." }, { status: 400 });
  }
  if (error instanceof Error && "code" in error && typeof error.code === "string") {
    if (error.code === "ECONARA_CORE_HTTP" && "status" in error && typeof error.status === "number") {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if ("httpStatus" in error && typeof error.httpStatus === "number" && error.httpStatus < 500) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    if ("details" in error && "timestamp" in error) {
      const status = error.code.includes("NOT_FOUND") ? 404
        : /CONFLICT|EXHAUSTED|INVALID_STATE/.test(error.code) ? 409
        : /UNAUTHORIZED|FORBIDDEN/.test(error.code) ? 403 : 400;
      return NextResponse.json({ error: error.message }, { status });
    }
  }
  console.error("Core request failed:", error);
  return NextResponse.json({ error: "The company runtime could not complete this request." }, { status: 503 });
}
