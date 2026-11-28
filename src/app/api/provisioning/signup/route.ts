import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { TenantProvisioningRequest } from "@/lib/provisioning/types";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as TenantProvisioningRequest;

    if (!body.companyId || !body.companyName || !body.founder?.name || !body.founder?.email) {
      return NextResponse.json(
        {
          success: false,
          error: "Missing required fields: companyId, companyName, founder.name, founder.email are required.",
        },
        { status: 400 }
      );
    }

    const result = await runtimeService.provisioning.provisionTenant(body);

    return NextResponse.json(
      {
        success: true,
        message: `Sovereign enterprise '${result.companyName}' (${result.companyId}) provisioned successfully.`,
        tenant: result,
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error: err.message || String(err),
      },
      { status: 400 }
    );
  }
}
