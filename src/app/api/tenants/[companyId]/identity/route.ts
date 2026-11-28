import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ companyId: string }> }
) {
  try {
    const { companyId } = await context.params;
    const rt = runtimeService.getRuntime(companyId);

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
    const rt = runtimeService.getRuntime(companyId);
    const body = await request.json();

    const { actorId, name, category, roles = [], trustLevel = "supervised", metadata } = body;

    if (!actorId || !name) {
      return NextResponse.json(
        { success: false, error: "actorId and name are required." },
        { status: 400 }
      );
    }

    const registered = rt.identity.registerActor({
      actorId,
      name,
      category: category || "human",
      assignedRoles: roles,
      trustLevel,
      metadata,
    });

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
