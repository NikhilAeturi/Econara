import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { UpdateCompanyProfileInput } from "@/lib/profile/types";

export async function GET(
  request: Request,
  context: { params: Promise<{ companyId: string }> }
) {
  try {
    const { companyId } = await context.params;
    const rt = runtimeService.getRuntime(companyId);
    const profile = rt.profile.getProfile();

    return NextResponse.json({
      success: true,
      profile,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || String(err) },
      { status: 404 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ companyId: string }> }
) {
  try {
    const { companyId } = await context.params;
    const rt = runtimeService.getRuntime(companyId);
    const body = await request.json();

    // Check if adding/updating certificate or updating profile
    if (body.action === "add_certificate") {
      const { certificate } = body;
      const cert = rt.profile.addCertificate(certificate);
      return NextResponse.json({ success: true, certificate: cert, profile: rt.profile.getProfile() });
    }

    if (body.action === "update_certificate") {
      const { certificateId, updates } = body;
      const cert = rt.profile.updateCertificate(certificateId, updates);
      return NextResponse.json({ success: true, certificate: cert, profile: rt.profile.getProfile() });
    }

    if (body.action === "remove_certificate") {
      const { certificateId } = body;
      const removed = rt.profile.removeCertificate(certificateId);
      return NextResponse.json({ success: true, removed, profile: rt.profile.getProfile() });
    }

    if (body.action === "update_billing") {
      const { planId, updates } = body;
      const profile = rt.profile.updateBillingPlan(planId, updates);
      return NextResponse.json({ success: true, profile });
    }

    // Default: profile updates
    const updates = body as UpdateCompanyProfileInput;
    const profile = rt.profile.updateProfile(updates);

    return NextResponse.json({
      success: true,
      profile,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || String(err) },
      { status: 400 }
    );
  }
}
