import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { AppDefinitionInputSchema, AppTargetScope, AppLifecycleStatus } from "@/lib/apps/types";
import { AppConflictError } from "@/lib/apps/app-registry";

export async function GET(request: Request) {
  try {
    await runtimeService.ready();
    const { searchParams } = new URL(request.url);
    const scope = searchParams.get("scope") as AppTargetScope | null;
    const status = searchParams.get("status") as AppLifecycleStatus | null;

    if (scope && !["company", "workspace", "project"].includes(scope)) {
      return NextResponse.json(
        { success: false, error: `Invalid scope parameter: '${scope}'` },
        { status: 400 }
      );
    }

    if (status && !["installed", "active", "disabled"].includes(status)) {
      return NextResponse.json(
        { success: false, error: `Invalid status parameter: '${status}'` },
        { status: 400 }
      );
    }

    const apps = runtimeService.apps.list({
      scope: scope || undefined,
      status: status || undefined,
    });

    return NextResponse.json({
      success: true,
      count: apps.length,
      apps,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    await runtimeService.ready();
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
      callerRoles.includes("role:developer") ||
      callerRoles.includes("developer") ||
      callerRoles.includes("role:root");

    if (!isPermitted) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: only administrators or developers can install apps" },
        { status: 403 }
      );
    }

    // 2. Parse and Validate Body
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parseResult = AppDefinitionInputSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        {
          success: false,
          error: "App definition validation failed",
          details: parseResult.error.format(),
        },
        { status: 400 }
      );
    }

    // 3. Install App into Registry
    const app = runtimeService.apps.install(parseResult.data);
    await runtimeService.runtime.ledger.flush();
    const latestLedgerEntry = runtimeService.runtime.ledger.getLatestEntry();

    return NextResponse.json(
      {
        success: true,
        app,
        integrityHash: app.integrityHash,
        ledgerSequence: latestLedgerEntry?.sequence,
      },
      { status: 201 }
    );
  } catch (err: any) {
    if (err instanceof AppConflictError || err?.code === "ERR_APP_ALREADY_EXISTS") {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}
