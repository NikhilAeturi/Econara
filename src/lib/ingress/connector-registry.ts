import { z } from "zod";
import { IngressConnector, ConnectorStats } from "./types";
import { Actor } from "../kernel/types";
import { generateKeyPair, KeyPair } from "../crypto/keys";

export const DEFAULT_H100_KEYPAIR: KeyPair = generateKeyPair();

export class ConnectorRegistry {
  public readonly companyId: string;
  private readonly connectors = new Map<string, IngressConnector>();
  private readonly stats = new Map<string, ConnectorStats>();

  constructor(companyId: string) {
    this.companyId = companyId;
    this.registerDefaultConnectors();
  }

  public register(connector: IngressConnector): void {
    this.connectors.set(connector.id, connector);
    if (!this.stats.has(connector.id)) {
      this.stats.set(connector.id, {
        connectorId: connector.id,
        name: connector.name,
        protocol: connector.protocol,
        authType: connector.auth.type,
        totalPackets: 0,
        acceptedPackets: 0,
        rejectedPackets: 0,
        lastPacketAt: null,
        lastPacketHash: null,
        lastError: null,
        merkleBatchesCommitted: 0,
      });
    }
  }

  public get(connectorId: string): IngressConnector | undefined {
    return this.connectors.get(connectorId);
  }

  public getAll(): IngressConnector[] {
    return Array.from(this.connectors.values());
  }

  public getStats(connectorId: string): ConnectorStats | undefined {
    return this.stats.get(connectorId);
  }

  public getAllStats(): ConnectorStats[] {
    return Array.from(this.stats.values());
  }

  public recordSuccess(connectorId: string, packetHash: string, isMerkleBatch = false): void {
    const s = this.stats.get(connectorId);
    if (s) {
      s.totalPackets++;
      s.acceptedPackets++;
      s.lastPacketAt = new Date().toISOString();
      s.lastPacketHash = packetHash;
      s.lastError = null;
      if (isMerkleBatch) {
        s.merkleBatchesCommitted++;
      }
    }
  }

  public recordError(connectorId: string, error: string): void {
    const s = this.stats.get(connectorId);
    if (s) {
      s.totalPackets++;
      s.rejectedPackets++;
      s.lastError = error;
    }
  }

  /**
   * Registers default authentic real-world enterprise connectors.
   */
  private registerDefaultConnectors(): void {
    const telematicsDaemonActor: Actor = {
      id: "daemon-starlink-01",
      type: "system",
      name: "Starlink Maritime Telematics Daemon",
      companyId: this.companyId,
      roles: ["telematics_daemon", "auditor"],
    };

    // 1. Starlink Maritime Vessel Telematics (AIS, Engine & Emissions)
    this.register({
      id: "starlink-maritime-telematics",
      name: "Starlink Maritime Vessel Telematics",
      companyId: this.companyId,
      description: "High-frequency NMEA/AIS telemetry stream from container vessel transponders with real-time carbon emissions calculation",
      protocol: "telemetry_stream",
      auth: {
        type: "hmac_sha256",
        secret: "starlink-prod-secret-key-ed893fa01e",
        signatureHeader: "x-signature-sha256",
        timestampHeader: "x-timestamp",
        nonceHeader: "x-packet-nonce",
        toleranceSeconds: 300,
      },
      schema: z.object({
        sensorId: z.string(),
        vesselId: z.string(),
        fuelBurnKg: z.number().positive(),
        co2EmittedTons: z.number().positive(),
        coordinates: z.object({
          lat: z.number().min(-90).max(90),
          lon: z.number().min(-180).max(180),
        }),
        engineRpm: z.number().nonnegative().optional(),
        speedKnots: z.number().nonnegative().optional(),
        headingDegrees: z.number().min(0).max(360).optional(),
      }),
      batching: {
        enabled: true,
        maxBatchSize: 10,
        flushIntervalMs: 1500,
      },
      actionMapping: {
        actionName: "carbon_emissions_ingest",
        actor: telematicsDaemonActor,
        transform: (payload) => ({
          sensorId: payload.sensorId,
          vesselId: payload.vesselId,
          fuelBurnKg: payload.fuelBurnKg,
          co2EmittedTons: payload.co2EmittedTons,
          coordinates: payload.coordinates,
        }),
      },
    });

    // 2. H100 Tensor Compute Telemetry
    this.register({
      id: "h100-gpu-telematics",
      name: "H100 Tensor Cluster Telemetry",
      companyId: this.companyId,
      description: "Real-time hardware telemeter tracking GPU compute allocations, thermal loads, and power draw",
      protocol: "telemetry_stream",
      auth: {
        type: "ed25519",
        publicKey: DEFAULT_H100_KEYPAIR.publicKey,
        signatureHeader: "x-ed25519-signature",
        timestampHeader: "x-timestamp",
        nonceHeader: "x-event-id",
        toleranceSeconds: 300,
      },
      schema: z.object({
        clusterId: z.string(),
        nodeId: z.string(),
        gpuIndex: z.number().int().nonnegative(),
        powerWatts: z.number().positive(),
        temperatureC: z.number().positive(),
        allocatedHours: z.number().positive(),
        workloadId: z.string(),
      }),
      batching: {
        enabled: true,
        maxBatchSize: 10,
        flushIntervalMs: 1500,
      },
    });

    // 3. Global Carrier Freight Tracking Webhook (Maersk / CMA CGM standard format)
    this.register({
      id: "carrier-freight-webhook",
      name: "Carrier Logistics Milestone Webhook",
      companyId: this.companyId,
      description: "Inbound webhook notifications for multi-modal TEU container movements and port discharges",
      protocol: "webhook",
      auth: {
        type: "hmac_sha256",
        secret: "carrier-webhook-hmac-secret-7b812f",
        signatureHeader: "x-hub-signature-256",
        timestampHeader: "x-timestamp",
        nonceHeader: "x-delivery-id",
        toleranceSeconds: 300,
      },
      schema: z.object({
        carrier: z.string(),
        eventType: z.enum([
          "container_loaded",
          "vessel_departed",
          "port_arrival",
          "customs_cleared",
          "container_discharged",
        ]),
        containerId: z.string(),
        billOfLading: z.string(),
        portCode: z.string(),
        timestamp: z.string(),
        vesselName: z.string().optional(),
      }),
    });

    // 4. Treasury & Bank Escrow Settlement Webhook (FedNow / Swift / Stripe format)
    this.register({
      id: "treasury-settlement-webhook",
      name: "Treasury Wire & Escrow Webhook",
      companyId: this.companyId,
      description: "Automated bank and escrow settlement confirmation notifications for bilateral commitments",
      protocol: "webhook",
      auth: {
        type: "hmac_sha256",
        secret: "treasury-webhook-secret-91c44b",
        signatureHeader: "x-signature-sha256",
        timestampHeader: "x-timestamp",
        nonceHeader: "x-wire-id",
        toleranceSeconds: 300,
      },
      schema: z.object({
        wireId: z.string(),
        beneficiaryCompanyId: z.string(),
        amountUsd: z.number().positive(),
        clearedAt: z.string(),
        ibanReference: z.string(),
        fedwireSequenceNumber: z.string().optional(),
      }),
    });
  }
}
