import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { AppNotFoundError } from "@/lib/apps/app-registry";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await runtimeService.ready();
    const { id } = await params;
    const app = runtimeService.apps.get(id);

    if (!app) {
      return NextResponse.json(
        { success: false, error: `App '${id}' not found.` },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      app,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await runtimeService.ready();
    const { id } = await params;

    const actorRolesHeader = request.headers.get("x-actor-roles") || "";
    const callerRoles = actorRolesHeader
      .split(",")
      .map((r) => r.trim())
      .filter(Boolean);

    const isPermitted =
      callerRoles.includes("*") ||
      callerRoles.includes("role:admin") ||
      callerRoles.includes("admin") ||
      callerRoles.includes("role:root");

    if (!isPermitted) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: only administrators can uninstall apps" },
        { status: 403 }
      );
    }

    runtimeService.apps.uninstall(id);
    await runtimeService.runtime.ledger.flush();

    return NextResponse.json({
      success: true,
      message: `App '${id}' successfully uninstalled.`,
    });
  } catch (err: any) {
    if (err instanceof AppNotFoundError || err?.code === "ERR_APP_NOT_FOUND") {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: 404 }
      );
    }

    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 500 }
    );
  }
}
