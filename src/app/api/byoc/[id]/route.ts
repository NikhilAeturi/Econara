import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { Actor } from "@/lib/kernel/types";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") || searchParams.get("tenantId") || undefined;

    const byoc = runtimeService.getByoc(companyId);
    const mod = byoc.getModule(id);

    if (!mod) {
      return NextResponse.json(
        { success: false, error: `BYOC Module "${id}" not found.` },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, module: mod });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") || searchParams.get("tenantId") || body.companyId || undefined;

    const byoc = runtimeService.getByoc(companyId);
    const mod = byoc.getModule(id);

    if (!mod) {
      return NextResponse.json(
        { success: false, error: `BYOC Module "${id}" not found.` },
        { status: 404 }
      );
    }

    const actionName = body.actionName || mod.actionName;
    const actor: Actor = body.actor || {
      id: "actor-byoc-runner-01",
      type: "agent",
      name: "Autonomous BYOC Runner",
      companyId: companyId || runtimeService.companyId,
      roles: mod.requiredRoles.length > 0 ? mod.requiredRoles : ["worker"],
    };

    const operation = await byoc.executeModuleAction(
      id,
      actionName,
      actor,
      body.input || {}
    );

    return NextResponse.json({
      success: true,
      moduleId: id,
      actionName,
      operation,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") || searchParams.get("tenantId") || body.companyId || undefined;

    const { status } = body;
    if (status !== "active" && status !== "disabled" && status !== "deprecated") {
      return NextResponse.json(
        { success: false, error: "Status must be 'active', 'disabled', or 'deprecated'." },
        { status: 400 }
      );
    }

    const byoc = runtimeService.getByoc(companyId);
    const updated = byoc.toggleModuleStatus(id, status);

    return NextResponse.json({ success: true, module: updated });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}
