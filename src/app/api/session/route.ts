import { NextRequest, NextResponse } from "next/server";
import { ACTOR_COOKIE, ACTOR_SESSION_SECONDS, bearerCredential, createActorSession, parseActorAccessKey, parseActorInvitation } from "@/lib/api/actor-session";
import { authenticateRequest, coreFailure } from "@/lib/api/principal";
import { CoreError } from "@/lib/core/authority";
import { runtimeService } from "@/lib/runtime-service";
import {
  createOperatorSession, getOperatorKey, OPERATOR_COOKIE, OPERATOR_SESSION_SECONDS, requestOrigin, verifyOperatorKey,
} from "@/lib/api/operator-session";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

function sessionAttributes(origin: string, maxAge: number) {
  return { httpOnly: true, secure: new URL(origin).protocol === "https:", sameSite: "strict" as const, path: "/", maxAge };
}

function setActorSession(response: NextResponse, token: string, origin: string, expiresAt: string) {
  const maxAge = Math.min(ACTOR_SESSION_SECONDS, Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000)));
  response.cookies.delete(OPERATOR_COOKIE);
  response.cookies.set(ACTOR_COOKIE, token, sessionAttributes(origin, maxAge));
}

export async function GET(request: NextRequest) {
  try {
    const { principal, runtime, credentialId } = await authenticateRequest(request);
    const credential = credentialId ? runtime.actorCredentials.active(credentialId) : undefined;
    return NextResponse.json({
      actor: principal, ...(credential ? { credential: { id: credential.id, label: credential.label, expiresAt: credential.expiresAt } } : {}),
    }, { headers: noStore });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const origin = requestOrigin(request);
    const form = request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded");
    const body = form ? undefined : await request.json().catch(() => null);
    const bearerRotation = body?.action === "rotate" && bearerCredential(request) && !request.headers.has("cookie");
    if (!origin && !bearerRotation) throw new CoreError("Request origin is not permitted.", 403);
    if (body?.action === "redeem_invite") return await redeemInvitation(body.token, origin!);
    if (body?.action === "rotate") return await rotateAccount(request, body.key, origin);

    const candidate = form
      ? (await request.formData().catch(() => null))?.get("key")
      : body?.key;
    if (typeof candidate !== "string" || candidate.length > 256) {
      return NextResponse.json({ error: "Enter a valid access key." }, { status: 400, headers: noStore });
    }
    const response = form
      ? new NextResponse(null, { status: 303, headers: { ...noStore, Location: new URL("/overview?start=1", origin!).href } })
      : NextResponse.json({ success: true }, { headers: noStore });

    const bootstrapKey = getOperatorKey();
    if (bootstrapKey && await verifyOperatorKey(candidate, bootstrapKey)) {
      response.cookies.delete(ACTOR_COOKIE);
      response.cookies.set(OPERATOR_COOKIE, await createOperatorSession(bootstrapKey), sessionAttributes(origin!, OPERATOR_SESSION_SECONDS));
      return response;
    }

    const parsed = parseActorAccessKey(candidate);
    if (parsed && runtimeService.hostRuntime.getTenant(parsed.companyId)) {
      const runtime = await runtimeService.ready(parsed.companyId);
      const credential = runtime.actorCredentials.authenticate(parsed.credentialId, parsed.secret);
      const actor = credential && runtime.identity.getActor(credential.actorId);
      if (credential && actor?.category === "human" && !actor.offboardedAt) {
        const token = await createActorSession(parsed.companyId, credential.id, Date.parse(credential.expiresAt));
        setActorSession(response, token, origin!, credential.expiresAt);
        return response;
      }
    }
    return NextResponse.json({ error: "This access key could not sign in." }, { status: 401, headers: noStore });
  } catch (error) {
    return coreFailure(error);
  }
}

async function redeemInvitation(token: unknown, origin: string) {
  const invalid = () => new CoreError("This invitation is no longer available. Ask your administrator for a new link.", 401);
  const invite = typeof token === "string" && token.length <= 256 ? parseActorInvitation(token) : undefined;
  if (!invite || !runtimeService.hostRuntime.getTenant(invite.companyId)) throw invalid();
  const runtime = await runtimeService.ready(invite.companyId);
  const { prepared, ...result } = await runtime.resourceOperations.transact(() =>
    runtime.actorCredentials.redeem(invite.inviteId, invite.secret, async (credential) => {
      const actor = runtime.identity.getActor(credential.actorId);
      if (actor?.category !== "human" || actor.offboardedAt) throw invalid();
      return createActorSession(invite.companyId, credential.id, Date.parse(credential.expiresAt));
    }),
  );
  const response = NextResponse.json(result, { status: 201, headers: noStore });
  setActorSession(response, prepared, origin, result.credential.expiresAt);
  return response;
}

async function rotateAccount(request: NextRequest, currentKey: unknown, origin?: string) {
  const { runtime } = await authenticateRequest(request);
  const { prepared, ...result } = await runtime.resourceOperations.transact(async () => {
    const { principal, session, credentialId } = await authenticateRequest(request, runtime.companyId);
    if (!credentialId) throw new CoreError("Only a named account can rotate its access key here.", 403);
    if (session) {
      const supplied = typeof currentKey === "string" && currentKey.length <= 256 ? parseActorAccessKey(currentKey) : undefined;
      if (!supplied || supplied.companyId !== runtime.companyId || supplied.credentialId !== credentialId ||
          runtime.actorCredentials.authenticate(credentialId, supplied.secret)?.actorId !== principal.actorId) {
        throw new CoreError("Enter the access key used for this session to confirm rotation.", 403);
      }
    }
    const prepare = session && origin
      ? (credential: { id: string; expiresAt: string }) => createActorSession(runtime.companyId, credential.id, Date.parse(credential.expiresAt))
      : undefined;
    return runtime.actorCredentials.rotate(credentialId, principal.actorId, prepare);
  });
  const response = NextResponse.json(result, { status: 201, headers: noStore });
  if (prepared && origin) setActorSession(response, prepared, origin, result.credential.expiresAt);
  return response;
}

export async function DELETE(request: NextRequest) {
  if (!requestOrigin(request)) return NextResponse.json({ error: "Request origin is not permitted." }, { status: 403 });
  try {
    const auth = await authenticateRequest(request).catch((error: unknown) => {
      if (typeof error === "object" && error && "status" in error && error.status === 401) return undefined;
      throw error;
    });
    if (auth?.session) await auth.runtime.actorCredentials.signOut(auth.session);
    const response = NextResponse.json({ success: true }, { headers: noStore });
    response.cookies.delete(ACTOR_COOKIE);
    response.cookies.delete(OPERATOR_COOKIE);
    return response;
  } catch (error) {
    return coreFailure(error);
  }
}
