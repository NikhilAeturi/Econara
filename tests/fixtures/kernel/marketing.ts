import { z } from "zod";
import { defineAction } from "../../../src/lib/kernel/builder";
import { createHash } from "crypto";

/**
 * Example 1: AI Marketing Agency Action
 * 
 * Demonstrates:
 * - Zod schema validation
 * - Dynamic resource reservation (locks ad budget)
 * - Autonomous threshold ($500) vs Human approval requirement (> $500)
 * - Cryptographic evidence generation
 * - Saga compensation if canceled
 */
export const CreateCampaignSchema = z.object({
  customerId: z.string().min(1, "Customer ID is required"),
  campaignName: z.string().min(3, "Campaign name must be at least 3 characters"),
  budget: z.number().positive("Budget must be greater than zero"),
  targetAudience: z.string(),
  channels: z.array(z.enum(["google_ads", "meta", "linkedin", "tiktok"])).min(1),
  scheduledLaunchDate: z.string(),
});

export type CreateCampaignInput = z.infer<typeof CreateCampaignSchema>;

export interface CreateCampaignOutput {
  campaignId: string;
  adSetCount: number;
  allocatedSpend: number;
  trackingPixelId: string;
  status: "active" | "scheduled";
}

export const createCampaignAction = defineAction<CreateCampaignInput, CreateCampaignOutput>({
  name: "marketing.create_campaign",
  version: "1.0.0",
  description: "Allocates budget, configures target audiences, and activates an advertising campaign.",
  schema: CreateCampaignSchema,

  // 1. Preconditions
  preconditions: [
    {
      name: "valid_customer_standing",
      check: async (input) => {
        // e.g. Customer is not delinquent
        return !input.customerId.startsWith("delinquent_");
      },
    },
    {
      name: "supported_ad_inventory",
      check: (input) => input.channels.length > 0,
    },
  ],

  // 2. Semantic Resource Reservation (Locks ad budget before external call)
  reservation: (input) => ({
    resourceId: "ad_budget_usd",
    amount: input.budget,
  }),

  // 3. Governance Policy
  policy: {
    whoMayRequest: {
      maxAutonomousAmount: 500, // < $500 autonomous; >= $500 requires human sign-off
      requiredRoles: ["marketing_agent", "growth_lead", "admin"],
    },
    whoMayApprove: {
      requiredRoles: ["founder", "marketing_director", "finance_admin"],
    },
  },

  // 4. Execution Handler
  execute: async (input, ctx) => {
    ctx.recordEvent("calling_ad_network_api", { channels: input.channels, spend: input.budget });

    // Simulated external ad platform dispatch
    const campaignId = `cmp_${Math.random().toString(36).substring(2, 9)}`;
    const trackingPixelId = `pix_${Math.random().toString(36).substring(2, 8)}`;

    // Generate cryptographic evidence of external ad receipt
    const receiptPayload = {
      campaignId,
      platformRef: `meta_act_${Date.now()}`,
      customerId: input.customerId,
      authorizedSpend: input.budget,
      timestamp: new Date().toISOString(),
    };

    const evidenceHash = createHash("sha256")
      .update(JSON.stringify(receiptPayload))
      .digest("hex");

    ctx.attachEvidence({
      type: "ad_network_campaign_receipt",
      summary: `Meta/Google Ad Network confirmed Campaign ${campaignId} with budget $${input.budget}`,
      hash: evidenceHash,
      payload: receiptPayload,
      verifiedBy: "econara_ad_gateway_v1",
    });

    return {
      campaignId,
      adSetCount: input.channels.length * 3,
      allocatedSpend: input.budget,
      trackingPixelId,
      status: "active",
    };
  },

  // 5. Outcome Verification
  verify: (output) => {
    return output.campaignId.startsWith("cmp_") && output.status === "active";
  },

  // 6. Saga Compensation (Rollback if downstream steps fail)
  compensate: async (input, output, ctx) => {
    ctx.recordEvent("pausing_and_refunding_ad_spend", {
      campaignId: output?.campaignId,
      amount: input.budget,
    });
  },
});
