import { returnToWork } from "@/lib/core/return-link";
import { NextRequest, NextResponse } from "next/server";
import { ACTOR_COOKIE, bearerCredential, parseActorAccessKey, verifyActorSession } from "@/lib/api/actor-session";
import {
  getOperatorKey, OPERATOR_ACTOR_ID, OPERATOR_COOKIE, requestOrigin, verifyOperatorKey, verifyOperatorSession,
} from "@/lib/api/operator-session";

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const key = getOperatorKey();
  const bearer = bearerCredential(request);
  const actorCookie = !bearer && request.cookies.get(ACTOR_COOKIE)?.value;
  const operatorCookie = !bearer && !actorCookie && request.cookies.get(OPERATOR_COOKIE)?.value;
  const operator = key && (bearer
    ? await verifyOperatorKey(bearer, key)
    : operatorCookie && await verifyOperatorSession(operatorCookie, key));
  const actor = bearer ? parseActorAccessKey(bearer) : actorCookie && await verifyActorSession(actorCookie);

  if (!operator && !actor) {
    if (!path.startsWith("/api/")) {
      const host = request.headers.get("host");
      const origin = host && /^[a-zA-Z0-9.:[\]-]+$/.test(host)
        ? `${request.nextUrl.protocol}//${host}`
        : request.nextUrl.origin;
      const login = new URL("/sign-in", process.env.ECONARA_PUBLIC_ORIGIN || origin);
      const next = returnToWork(path + request.nextUrl.search);
      if (next) login.searchParams.set("next", next);
      return NextResponse.redirect(login, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  if ((!bearer || request.headers.has("cookie")) &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method) && !requestOrigin(request)) {
    return NextResponse.json({ error: "Request origin is not permitted." }, { status: 403 });
  }

  if (path.startsWith("/api/") && !operator &&
      !/^\/api\/core(\/|$)/.test(path) &&
      path !== "/api/presence" && path !== "/api/hierarchy/snapshot" && path !== "/api/audit" &&
      !/^\/api\/hierarchy\/projects\/[^/]+\/channels$/.test(path)) {
    return NextResponse.json({ error: "This endpoint requires instance access." }, { status: 403 });
  }
  if (/^\/api\/byoc(\/|$)/.test(path) && !["GET", "HEAD"].includes(request.method)) {
    return NextResponse.json({ error: "Code deployment requires an isolated executor." }, { status: 503 });
  }

  const headers = new Headers(request.headers);
  headers.delete("x-actor-id");
  headers.delete("x-actor-roles");
  if (operator) {
    headers.set("x-actor-id", OPERATOR_ACTOR_ID);
    headers.set("x-actor-roles", "*");
  }
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|sign-in(?:/|$)|api/session(?:/|$)|api/health$|api/ingress/webhook(?:/|$)).*)"],
};
