import { z } from "zod";
import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ companyId: string }> }
) {
  try {
    const { companyId } = await context.params;
    const rt = await runtimeService.ready(companyId);

    const actors = rt.identity.listActors();
    const roles = rt.identity.roleGraph.getAllRoles();

    return NextResponse.json({
      success: true,
      actors,
      roles,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || String(err) },
      { status: 404 }
    );
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ companyId: string }> }
) {
  try {
    const { companyId } = await context.params;
    const rt = await runtimeService.ready(companyId);
    const { actorId, name, category, roles, trustLevel } = z.object({
      actorId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9:_-]+$/),
      name: z.string().trim().min(1).max(120),
      category: z.enum(["human", "agent", "system", "external_company"]).default("human"),
      roles: z.array(z.string().max(160)).max(32).default([]),
      trustLevel: z.enum(["low", "medium", "high", "autonomous", "supervised"]).default("supervised"),
    }).parse(await request.json());
    if (roles.some((role) => !rt.identity.roleGraph.getRole(role))) {
      return NextResponse.json({ error: "Unrecognized role." }, { status: 400 });
    }

    const registered = rt.identity.registerActor({
      actorId,
      name,
      category: category || "human",
      assignedRoles: roles,
      trustLevel,
    });

    await rt.ledger.flush();
    return NextResponse.json(
      { success: true, actor: registered },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || String(err) },
      { status: 400 }
    );
  }
}
