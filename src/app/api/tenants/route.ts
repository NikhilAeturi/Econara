import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";

export async function GET() {
  try {
    const rawTenants = runtimeService.hostRuntime.listTenants();
    const tenants = await Promise.all(rawTenants.map(async (t) => {
      const rt = await runtimeService.ready(t.companyId);
      const profile = rt?.profile.getProfile();
      return {
        companyId: t.companyId,
        name: profile?.legalName || t.name,
        tradingName: profile?.tradingName,
        industry: profile?.industry,
        organizationType: profile?.organizationType,
        planId: profile?.billing?.planId,
        canonicalHash: profile?.canonicalHash,
        dotNumber: profile?.regulatoryIdentifiers?.dotNumber,
        mcNumber: profile?.regulatoryIdentifiers?.mcNumber,
        resourcesCount: rt?.worldModel.listResources().length || 0,
        actorsCount: rt?.identity.listActors().length || 0,
        certificatesCount: profile?.certificates?.length || 0,
        createdAt: profile?.createdAt,
      };
    }));

    return NextResponse.json({
      success: true,
      count: tenants.length,
      tenants,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || String(err) },
      { status: 500 }
    );
  }
}
