import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure } from "@/lib/api/principal";
import { CoreError } from "@/lib/core/authority";

const text = z.string().trim().min(1).max(250);
const optionalText = z.string().trim().max(250).optional();
const currency = z.string().regex(/^[A-Z]{3}$/);
const date = z.union([z.iso.date(), z.iso.datetime()]);
const email = z.email().max(254);
const meta = z.record(z.string(), z.unknown());
const profileInput = z.strictObject({
  legalName: text.optional(), tradingName: text.optional(), industry: text.optional(),
  organizationType: z.enum(["corporation", "llc", "cooperative", "partnership", "sole_proprietorship", "dao", "sovereign_entity"]).optional(),
  description: z.string().trim().max(2000).optional(),
  incorporation: z.strictObject({
    country: optionalText, stateOrProvince: optionalText, registrationNumber: optionalText,
    taxId: optionalText, formationDate: date.optional(),
  }).optional(),
  contacts: z.strictObject({
    primaryEmail: email.optional(), billingEmail: email.optional(), complianceEmail: email.optional(),
    primaryPhone: optionalText, dispatchPhone: optionalText, website: z.url({ protocol: /^https?$/ }).optional(),
  }).optional(),
  addresses: z.array(z.strictObject({
    id: text, type: z.enum(["headquarters", "operational_hub", "billing", "dispatch_terminal", "registered_office"]),
    label: optionalText, street1: text, street2: optionalText, city: text,
    stateOrProvince: text, postalCode: text, country: text, isPrimary: z.boolean().optional(),
  })).max(100).optional(),
  regulatoryIdentifiers: z.strictObject({
    dotNumber: optionalText, mcNumber: optionalText, scacCode: optionalText,
    ein: optionalText, dunsNumber: optionalText, imoNumber: optionalText,
    fmcsaSafetyRating: z.enum(["Satisfactory", "Conditional", "Unsatisfactory", "Not Rated"]).optional(),
    custom: z.record(z.string(), z.string()).optional(),
  }).optional(),
  operatingCurrencies: z.strictObject({
    functionalCurrency: currency.optional(), acceptedSettlementCurrencies: z.array(currency).min(1).max(20).optional(),
  }).optional(),
  metadata: meta.optional(),
}).refine((details) => Object.keys(details).length > 0, "Provide at least one company profile field.");

const certificateInput = z.strictObject({
  type: z.enum(["operating_authority", "cargo_insurance", "liability_insurance", "w9", "hazmat_permit", "customs_bond", "soc2_attestation", "iso_certification", "custom"]),
  name: text, issuer: text, certificateNumber: text, validFrom: date, validUntil: date,
  status: z.enum(["pending_verification", "expired"]),
  coverageAmount: z.number().positive().optional(), currency: currency.optional(),
  documentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(), metadata: meta.optional(),
});

const profileAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("add_certificate"), certificate: certificateInput }),
  z.strictObject({ action: z.literal("update_certificate"), certificateId: text, updates: certificateInput.partial() }),
  z.strictObject({ action: z.literal("remove_certificate"), certificateId: text }),
  z.strictObject({
    action: z.literal("update_billing"), planId: z.enum(["starter", "growth", "enterprise", "sovereign_node"]),
    updates: z.strictObject({ billingEmail: email.optional(), billingCycle: z.enum(["monthly", "annual"]).optional(), currency: currency.optional() }).optional(),
  }),
]);

const headers = { "Cache-Control": "private, no-store" };

async function authenticateOperator(request: Request, companyId: string) {
  const authenticated = await authenticateRequest(request, companyId);
  if (!authenticated.principal.operator) throw new CoreError("Instance access is required.", 403);
  return authenticated;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ companyId: string }> }
) {
  try {
    const { companyId } = await context.params;
    const { runtime } = await authenticateOperator(request, companyId);
    await runtime.resourceOperations.whenIdle();

    return NextResponse.json({
      success: true,
      profile: runtime.profile.getProfile(),
    }, { headers });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ companyId: string }> }
) {
  try {
    const { companyId } = await context.params;
    const { runtime, principal } = await authenticateOperator(request, companyId);
    const input = await request.json();
    const actor = { id: principal.actorId, type: principal.category, name: principal.name, companyId, roles: principal.roles };
    const result = await runtime.resourceOperations.transact(async () => {
      let changed = {};
      if (input && typeof input === "object" && "action" in input) {
        const body = profileAction.parse(input);
        switch (body.action) {
          case "add_certificate":
            changed = { certificate: runtime.profile.addCertificate(body.certificate, actor) };
            break;
          case "update_certificate": {
            const existing = runtime.profile.getProfile().certificates.find(({ id }) => id === body.certificateId);
            if (!existing) throw new CoreError("Certificate not found.", 404);
            if (!Object.keys(body.updates).length) throw new CoreError("Provide at least one certificate field.", 400);
            const status = body.updates.status ?? (existing.status === "active" ? "pending_verification" : existing.status);
            changed = { certificate: runtime.profile.updateCertificate(body.certificateId, { ...body.updates, status }, actor) };
            break;
          }
          case "remove_certificate":
            if (!runtime.profile.removeCertificate(body.certificateId, actor)) throw new CoreError("Certificate not found.", 404);
            changed = { removed: true };
            break;
          case "update_billing":
            runtime.profile.updateBillingPlan(body.planId, {
              ...body.updates, status: "unconfigured", currentPeriodStart: undefined, currentPeriodEnd: undefined, paymentMethodType: undefined,
            }, actor);
            break;
        }
      } else {
        runtime.profile.updateProfile(profileInput.parse(input), actor);
      }
      await runtime.ledger.whenDurable();
      return { ...changed, profile: runtime.profile.getProfile() };
    });
    return NextResponse.json({ success: true, ...result }, { headers });
  } catch (error) {
    return coreFailure(error);
  }
}
