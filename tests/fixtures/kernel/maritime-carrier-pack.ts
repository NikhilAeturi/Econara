import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  defineCapability,
  defineCapabilityPack,
  CapabilityPack,
  CapabilityProvider,
} from "../../../src/lib/kernel/capability-sdk";
import { generateKeyPair, signPayload, verifySignature } from "../../../src/lib/crypto/keys";
import { hashCanonical } from "../../../src/lib/crypto/hasher";
import { ManagedCompanyRuntime } from "../../../src/lib/runtime/action-runtime";

// Authentic Ed25519 Keypair for Oceanic Maritime Freight Carrier
const CARRIER_KEYPAIR = generateKeyPair({
  format: "hex",
});

export const maritimeDispatchFreightSchema = z.object({
  vesselImo: z.string().min(7),
  voyageNumber: z.string().min(1),
  originPort: z.string().min(3),
  destinationPort: z.string().min(3),
  teuCount: z.number().int().positive(),
  cargoType: z.enum(["standard", "reefer", "hazardous"]),
  shipperCompanyId: z.string().min(1),
  declaredWeightKg: z.number().positive().optional(),
});

export type MaritimeDispatchFreightInput = z.infer<typeof maritimeDispatchFreightSchema>;

export interface MaritimeDispatchFreightOutput {
  blNumber: string;
  vesselImo: string;
  voyageNumber: string;
  originPort: string;
  destinationPort: string;
  teuCount: number;
  stowageCoordinates: {
    bay: number;
    row: number;
    tier: number;
  };
  eblManifestHash: string;
  eblSignature: string;
  carrierPublicKey: string;
  status: "dispatched";
}

/**
 * 5W1H+Which Maritime Freight Dispatch Capability
 */
export const maritimeDispatchFreightCapability = defineCapability<
  MaritimeDispatchFreightInput,
  MaritimeDispatchFreightOutput
>({
  who: {
    requiredRoles: ["autonomous_dispatcher", "cargo_officer", "system"],
    allowedActorTypes: ["agent", "human", "system", "external_company"],
    minTrustLevel: "autonomous",
  },
  what: {
    name: "maritime_dispatch_freight",
    version: "1.0.0",
    description: "Books intermodal container berths on voyage, assigns stowage coordinates, and issues authentic Ed25519 eB/L manifest",
    inputSchema: maritimeDispatchFreightSchema,
  },
  why: {
    businessJustification: "Autonomous intermodal freight slot allocation and stowage optimization",
    commitmentCategory: "maritime_cargo_manifest",
  },
  when: {
    timeoutMs: 60000,
    validFrom: "2026-01-01T00:00:00Z",
  },
  where: {
    environment: "intercompany",
  },
  how: {
    preconditions: [
      {
        name: "positive_teu_capacity_requested",
        check: (inp) => inp.teuCount > 0,
      },
      {
        name: "distinct_voyage_ports",
        check: (inp) => inp.originPort !== inp.destinationPort,
      },
    ],
    reservation: (inp) => ({
      resourceId: "vessel-atlantic-mercury",
      amount: inp.teuCount,
    }),
    execute: async (inp, ctx) => {
      const blNumber = `EBL-${inp.voyageNumber}-${randomUUID().slice(0, 8).toUpperCase()}`;

      // Calculate stowage cell coordinates: bay (length), row (athwartship), tier (vertical)
      const stowageCoordinates = {
        bay: ((inp.teuCount * 2) % 40) + 1,
        row: ((inp.teuCount * 3) % 16) + 1,
        tier: 82 + ((inp.teuCount % 4) * 2), // Standard container deck tier notation
      };

      const eblManifest = {
        blNumber,
        vesselImo: inp.vesselImo,
        voyageNumber: inp.voyageNumber,
        originPort: inp.originPort,
        destinationPort: inp.destinationPort,
        teuCount: inp.teuCount,
        cargoType: inp.cargoType,
        shipperCompanyId: inp.shipperCompanyId,
        stowageCoordinates,
        carrier: "oceanic-freight-carrier",
        issuedAt: new Date().toISOString(),
      };

      const eblManifestHash = hashCanonical(eblManifest);
      const eblSignature = signPayload(eblManifest, CARRIER_KEYPAIR.privateKey);

      // Record state in World Model
      ctx.setState?.(`manifests/${blNumber}`, {
        ...eblManifest,
        hash: eblManifestHash,
        signature: eblSignature,
        status: "active",
      });

      // Record telemetry event
      ctx.recordEvent("container_slots_dispatched", {
        blNumber,
        teuCount: inp.teuCount,
        vesselImo: inp.vesselImo,
      });

      // Attach cryptographic evidence receipt
      ctx.attachEvidence({
        type: "electronic_bill_of_lading",
        summary: `eB/L ${blNumber} issued for ${inp.teuCount} TEU on vessel ${inp.vesselImo} (${inp.originPort} -> ${inp.destinationPort})`,
        hash: eblManifestHash,
        payload: eblManifest,
        verifiedBy: "oceanic_master_stowage_system",
      });

      return {
        blNumber,
        vesselImo: inp.vesselImo,
        voyageNumber: inp.voyageNumber,
        originPort: inp.originPort,
        destinationPort: inp.destinationPort,
        teuCount: inp.teuCount,
        stowageCoordinates,
        eblManifestHash,
        eblSignature,
        carrierPublicKey: CARRIER_KEYPAIR.publicKey,
        status: "dispatched",
      };
    },
    verify: async (output) => {
      // In authentic execution, verify signature format and non-empty stowage coordinates
      return Boolean(
        output.eblSignature &&
        output.eblSignature.length === 128 &&
        output.teuCount > 0 &&
        output.stowageCoordinates.bay > 0
      );
    },
    compensate: async (inp, output, ctx) => {
      const blKey = output?.blNumber ? `manifests/${output.blNumber}` : `manifests/void-${inp.voyageNumber}`;
      ctx.setState?.(blKey, { status: "voided", compensatedAt: new Date().toISOString() });
      ctx.recordEvent("maritime_booking_compensated", { voyageNumber: inp.voyageNumber });
    },
  },
  which: {
    version: "1.0.0",
    targetResourceTypes: ["freight_vessel_capacity"],
    footprint: (inp) => ({
      readKeys: [
        "resources/vessel-atlantic-mercury",
        `voyages/${inp.voyageNumber}/stowage`,
      ],
      writeKeys: [
        "resources/vessel-atlantic-mercury",
        `voyages/${inp.voyageNumber}/manifest`,
      ],
    }),
  },
});

/**
 * Maritime Carrier Capability Pack Definition
 */
export const maritimeCarrierPack: CapabilityPack = defineCapabilityPack({
  name: "maritime-freight-carrier-pack",
  version: "1.0.0",
  description: "3rd-Party Autonomous Maritime Freight Carrier & Container Dispatcher Capability Pack",
  ontology: {
    units: [
      {
        symbol: "TEU",
        name: "Twenty-foot Equivalent Unit",
        dimension: "volume",
        isFractional: false,
      },
      {
        symbol: "BERTH_HR",
        name: "Port Berth Operations Hours",
        dimension: "time",
        isFractional: true,
        precision: 2,
      },
    ],
    resourceTypes: [
      {
        type: "freight_vessel_capacity",
        name: "Maritime Container Vessel Capacity",
        description: "Cellular container vessel cargo hold capacity in TEU",
        allowedUnits: ["TEU"],
        defaultUnit: "TEU",
      },
    ],
    resources: [
      {
        id: "vessel-atlantic-mercury",
        name: "M/V Atlantic Mercury (IMO 9412356)",
        type: "freight_vessel_capacity",
        unit: "TEU",
        totalCapacity: 2500,
        availableCapacity: 2500,
        reservedCapacity: 0,
        metadata: {
          imo: "9412356",
          flag: "Panama",
          dwt: 34500,
          reeferPlugs: 350,
          maxTeu: 2500,
        },
      },
    ],
  },
  capabilities: [maritimeDispatchFreightCapability],
});

/**
 * Maritime Carrier Capability Provider SPI Implementation
 */
export class MaritimeCarrierCapabilityProvider implements CapabilityProvider {
  public readonly providerId = "oceanic-freight-carrier-provider";
  public readonly pack: CapabilityPack = maritimeCarrierPack;

  public async onRegister(runtime: ManagedCompanyRuntime): Promise<void> {
    runtime.worldModel.setState("provider/oceanic-carrier/status", {
      registeredAt: new Date().toISOString(),
      vesselFleetCount: 1,
      totalFleetTeu: 2500,
      operationalStatus: "UNDERWAY",
    });
  }
}
