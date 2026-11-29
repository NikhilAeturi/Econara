import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { CoreError } from "@/lib/core/authority";
import { placeSchema, workDestination } from "@/lib/core/workplaces";

const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("visit"), place: placeSchema }),
  z.strictObject({ action: z.literal("pin"), place: placeSchema }),
  z.strictObject({ action: z.literal("unpin") }),
]);

async function viewer(request: Request) {
  const session = await authenticateRequest(request, requestScope(request).companyId);
  if (session.principal.category !== "human") throw new CoreError("Sign in with a personal account to use a starting view.", 403);
  return { ...session, siteOrigin: process.env.ECONARA_PUBLIC_ORIGIN || new URL(request.url).origin };
}

function read({ runtime, principal, siteOrigin }: Awaited<ReturnType<typeof viewer>>) {
  const resolve = (kind: "recent" | "start") => workDestination(runtime, principal, runtime.workplaces.read(principal.actorId, kind), siteOrigin);
  return NextResponse.json({ recent: resolve("recent"), start: resolve("start") }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: Request) {
  try { return read(await viewer(request)); } catch (error) { return coreFailure(error); }
}

export async function POST(request: Request) {
  try {
    const body = command.parse(await request.json());
    const session = await viewer(request);
    const { runtime, principal } = session;
    if (body.action === "unpin") runtime.workplaces.set(principal.actorId, "start", null);
    else {
      const destination = workDestination(runtime, principal, body.place, session.siteOrigin);
      if (!destination) throw new CoreError("This view is unavailable.", 404);
      runtime.workplaces.set(principal.actorId, body.action === "pin" ? "start" : "recent", destination.place);
    }
    return read(session);
  } catch (error) { return coreFailure(error); }
}
