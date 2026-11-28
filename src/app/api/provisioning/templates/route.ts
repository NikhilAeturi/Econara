import { NextResponse } from "next/server";
import { INDUSTRY_BLUEPRINTS } from "@/lib/provisioning/templates";
import { PLAN_CONFIGS } from "@/lib/profile/profile-engine";

export async function GET() {
  try {
    const blueprints = Object.values(INDUSTRY_BLUEPRINTS).map((bp) => ({
      id: bp.id,
      name: bp.name,
      category: bp.category,
      description: bp.description,
      recommendedPlan: bp.recommendedPlan,
      defaultRegulatoryFields: bp.defaultRegulatoryFields,
      resourceCount: bp.initialResources.length,
      initialResources: bp.initialResources,
      rolesCount: bp.roles.length,
      sampleCertificates: bp.sampleCertificates || [],
    }));

    const plans = Object.entries(PLAN_CONFIGS).map(([id, p]) => ({
      id,
      name: p.name,
      monthlyPrice: p.monthlyPrice,
      limits: p.limits,
    }));

    return NextResponse.json({
      success: true,
      blueprints,
      plans,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || String(err) },
      { status: 500 }
    );
  }
}
