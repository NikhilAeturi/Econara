import { z } from "zod";
import { defineAction } from "../../../src/lib/kernel/builder";
import { createHash } from "crypto";

/**
 * Example 2: AI Autonomous Logistics Action
 * 
 * Demonstrates:
 * - Same runtime kernel handling a completely different industry
 * - Discrete unit reservations (fleet vehicle dispatch capacity)
 * - Strict role-based authority rules
 * - Waybill evidence generation
 */
export const DispatchShipmentSchema = z.object({
  orderId: z.string().min(1, "Order ID is required"),
  destinationZip: z.string().regex(/^\d{5}$/, "Invalid 5-digit US ZIP code"),
  weightLbs: z.number().positive("Weight must be positive"),
  carrier: z.enum(["fedex", "ups", "dhl", "autonomous_courier"]),
  requireSignature: z.boolean().default(false),
});

export type DispatchShipmentInput = z.infer<typeof DispatchShipmentSchema>;

export interface DispatchShipmentOutput {
  shipmentId: string;
  trackingNumber: string;
  estimatedDeliveryDate: string;
  waybillUrl: string;
}

export const dispatchShipmentAction = defineAction<DispatchShipmentInput, DispatchShipmentOutput>({
  name: "logistics.dispatch_shipment",
  version: "1.0.0",
  description: "Reserves carrier fleet capacity, books parcel dispatch, and issues tracking waybills.",
  schema: DispatchShipmentSchema,

  preconditions: [
    {
      name: "max_weight_compliance",
      check: (input) => input.weightLbs <= 150, // Courier physical limit
    },
  ],

  // Reserve 1 fleet dispatch slot from daily capacity
  reservation: () => ({
    resourceId: "fleet_daily_dispatch_capacity",
    amount: 1,
  }),

  policy: {
    whoMayRequest: {
      requiredRoles: ["logistics_agent", "warehouse_manager", "admin"],
    },
    // Heavy shipments over 100 lbs require human supervisor check
    requiresHumanApproval: (input) => input.weightLbs > 100,
  },

  execute: async (input, ctx) => {
    ctx.recordEvent("contacting_carrier_edi_gateway", {
      carrier: input.carrier,
      orderId: input.orderId,
    });

    const trackingNumber = `1Z${Math.random().toString(36).substring(2, 12).toUpperCase()}`;
    const shipmentId = `shp_${Date.now()}`;

    // Cryptographic proof of waybill creation
    const waybillData = {
      shipmentId,
      trackingNumber,
      carrier: input.carrier,
      destinationZip: input.destinationZip,
      bookedAt: new Date().toISOString(),
    };

    const evidenceHash = createHash("sha256")
      .update(JSON.stringify(waybillData))
      .digest("hex");

    ctx.attachEvidence({
      type: "carrier_edi_waybill_manifest",
      summary: `${input.carrier.toUpperCase()} Waybill ${trackingNumber} dispatched to ${input.destinationZip}`,
      hash: evidenceHash,
      payload: waybillData,
      verifiedBy: "carrier_integration_v1",
    });

    return {
      shipmentId,
      trackingNumber,
      estimatedDeliveryDate: new Date(Date.now() + 86400000 * 2).toISOString(),
      waybillUrl: `https://waybills.carrier.internal/${trackingNumber}.pdf`,
    };
  },

  verify: (output) => {
    return output.trackingNumber.startsWith("1Z") && Boolean(output.shipmentId);
  },

  compensate: async (input, output, ctx) => {
    ctx.recordEvent("voiding_carrier_waybill", {
      trackingNumber: output?.trackingNumber,
      carrier: input.carrier,
    });
  },
});
