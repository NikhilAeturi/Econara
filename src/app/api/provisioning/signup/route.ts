import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure } from "@/lib/api/principal";
import { CoreError } from "@/lib/core/authority";
import { runtimeService } from "@/lib/runtime-service";

const shortText = z.string().trim().min(1).max(128);
const identifier = shortText.regex(/^[A-Za-z0-9:_-]+$/);
const optionalIdentifier = z.string().trim().max(128).optional();
const email = z.email().max(254);
const capacity = z.number().min(0).max(Number.MAX_SAFE_INTEGER);
const requestSchema = z.object({
  companyId: shortText.regex(/^[A-Za-z0-9_-]+$/),
  companyName: shortText,
  tradingName: shortText.optional(),
  industry: shortText.optional(),
  blueprintId: identifier.optional(),
  organizationType: z.enum(["corporation", "llc", "cooperative", "partnership", "sole_proprietorship", "dao", "sovereign_entity"]).optional(),
  billingPlan: z.enum(["starter", "growth", "enterprise", "sovereign_node"]).optional(),
  billingEmail: email.optional(),
  functionalCurrency: z.string().trim().regex(/^[A-Z]{3}$/).optional(),
  incorporation: z.object({
    country: shortText.optional(), stateOrProvince: shortText.optional(),
    registrationNumber: optionalIdentifier, taxId: optionalIdentifier,
    formationDate: z.union([z.iso.date(), z.iso.datetime()]).optional(),
  }).optional(),
  regulatoryIdentifiers: z.object({
    dotNumber: optionalIdentifier, mcNumber: optionalIdentifier, scacCode: optionalIdentifier,
    ein: optionalIdentifier, dunsNumber: optionalIdentifier, imoNumber: optionalIdentifier,
    fmcsaSafetyRating: z.enum(["Satisfactory", "Conditional", "Unsatisfactory", "Not Rated"]).optional(),
    custom: z.record(z.string(), z.string()).optional(),
  }).optional(),
  founder: z.object({
    actorId: identifier.optional(), name: shortText, email,
    publicKeyHex: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
    publicKeyProof: z.string().regex(/^[a-fA-F0-9]{128}$/).optional(),
  }),
  customResources: z.array(z.object({
    id: identifier, name: shortText, type: identifier, unit: shortText,
    totalCapacity: capacity, availableCapacity: capacity.optional(), reservedCapacity: capacity.optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })).max(200).optional(),
});

export async function POST(request: Request) {
  try {
    const { principal } = await authenticateRequest(request);
    if (!principal.operator) throw new CoreError("Instance access is required to create a company.", 403);
    const result = await runtimeService.provisioning.provisionTenant(requestSchema.parse(await request.json()));
    await runtimeService.completeProvisioning(runtimeService.hostRuntime.requireTenant(result.companyId));

    return NextResponse.json(
      {
        success: true,
        tenant: result,
      },
      { status: 201, headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return coreFailure(error);
  }
}
