import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { AppNotFoundError } from "@/lib/apps/app-registry";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await runtimeService.ready();
    const { id } = await params;

    // 1. CapBAC Header Check
    const actorRolesHeader = request.headers.get("x-actor-roles") || "";
    const callerRoles = actorRolesHeader
      .split(",")
      .map((r) => r.trim())
      .filter(Boolean);

    const isPermitted =
      callerRoles.includes("*") ||
      callerRoles.includes("role:admin") ||
      callerRoles.includes("admin") ||
      callerRoles.includes("role:workspace:owner") ||
      callerRoles.includes("role:project:lead") ||
      callerRoles.includes("role:root");

    if (!isPermitted) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: actor lacks permission to toggle app status" },
        { status: 403 }
      );
    }

    // 2. Parse Optional Body Action
    let action: string = "toggle";
    try {
      const text = await request.text();
      if (text && text.trim().length > 0) {
        const body = JSON.parse(text);
        if (body.action) {
          action = body.action;
        }
      }
    } catch {
      return NextResponse.json(
        { success: false, error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    if (!["enable", "disable", "toggle"].includes(action)) {
      return NextResponse.json(
        { success: false, error: `Invalid toggle action: '${action}'. Allowed values: enable, disable, toggle.` },
        { status: 400 }
      );
    }

    // 3. Apply Transition
    let updatedApp;
    if (action === "enable") {
      updatedApp = runtimeService.apps.enable(id);
    } else if (action === "disable") {
      updatedApp = runtimeService.apps.disable(id);
    } else {
      updatedApp = runtimeService.apps.toggle(id);
    }

    await runtimeService.runtime.ledger.flush();
    const latestLedgerEntry = runtimeService.runtime.ledger.getLatestEntry();

    return NextResponse.json({
      success: true,
      app: updatedApp,
      status: updatedApp.status,
      ledgerSequence: latestLedgerEntry?.sequence,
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
