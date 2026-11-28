import { NextResponse } from "next/server";
import { createHmac, randomUUID } from "node:crypto";
import { runtimeService } from "@/lib/runtime-service";
import { DEFAULT_H100_KEYPAIR } from "@/lib/ingress/connector-registry";
import { signPayload } from "@/lib/crypto/keys";

export const dynamic = "force-dynamic";

export async function GET() {
  const connectors = runtimeService.getIngressConnectors();
  const stats = runtimeService.getIngressStats();

  const formatted = connectors.map((c) => {
    const s = stats.find((item) => item.connectorId === c.id);
    return {
      id: c.id,
      name: c.name,
      description: c.description,
      protocol: c.protocol,
      authType: c.auth.type,
      batchingEnabled: Boolean(c.batching?.enabled),
      maxBatchSize: c.batching?.maxBatchSize,
      actionMapped: c.actionMapping?.actionName || null,
      stats: s || null,
    };
  });

  return NextResponse.json({
    companyId: runtimeService.companyId,
    connectors: formatted,
    totalConnectors: formatted.length,
    timestamp: new Date().toISOString(),
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { action, connectorId } = body;

    if (action === "test_dispatch") {
      const connector = runtimeService.ingress.registry.get(connectorId);
      if (!connector) {
        return NextResponse.json({ error: `Connector '${connectorId}' not found` }, { status: 404 });
      }

      const now = new Date().toISOString();
      const nonce = `test-${randomUUID().slice(0, 8)}`;
      let testPayload: any;
      const headers: Record<string, string> = {
        "x-timestamp": now,
        "x-packet-nonce": nonce,
        "x-delivery-id": nonce,
        "x-event-id": nonce,
        "x-wire-id": nonce,
      };

      if (connector.id === "starlink-maritime-telematics") {
        testPayload = {
          sensorId: `ais-transponder-${Math.floor(100 + Math.random() * 900)}`,
          vesselId: "IMO-9811000-ATLANTIS",
          fuelBurnKg: 450.5,
          co2EmittedTons: 1.42,
          coordinates: { lat: 24.8607, lon: 67.0011 },
          engineRpm: 105,
          speedKnots: 18.4,
          headingDegrees: 182,
        };
      } else if (connector.id === "h100-gpu-telematics") {
        testPayload = {
          clusterId: "us-east-h100-cluster-01",
          nodeId: "node-gpu-42",
          gpuIndex: 3,
          powerWatts: 685.2,
          temperatureC: 64.5,
          allocatedHours: 2.5,
          workloadId: `llm-train-${randomUUID().slice(0, 6)}`,
        };
      } else if (connector.id === "carrier-freight-webhook") {
        testPayload = {
          carrier: "CMA-CGM-LINE",
          eventType: "container_discharged",
          containerId: `MSKU-${Math.floor(100000 + Math.random() * 900000)}`,
          billOfLading: "BOL-PACIFIC-8921",
          portCode: "USLAX",
          timestamp: now,
          vesselName: "CMA CGM ANTOINE DE SAINT EXUPERY",
        };
      } else if (connector.id === "treasury-settlement-webhook") {
        testPayload = {
          wireId: `FEDWIRE-${Date.now()}`,
          beneficiaryCompanyId: "company-atlas",
          amountUsd: 125000,
          clearedAt: now,
          ibanReference: "CH93-0000-0000-1234-5678",
          fedwireSequenceNumber: `SEQ-${randomUUID().slice(0, 8)}`,
        };
      } else {
        return NextResponse.json({ error: `No sample generator for connector '${connectorId}'` }, { status: 400 });
      }

      const rawJson = JSON.stringify(testPayload);

      // Sign payload authentically
      if (connector.auth.type === "hmac_sha256" && connector.auth.secret) {
        const sig = createHmac("sha256", connector.auth.secret).update(rawJson).digest("hex");
        const sigHeader = connector.auth.signatureHeader || "x-signature-sha256";
        headers[sigHeader] = sig;
      } else if (connector.auth.type === "ed25519") {
        const sigHex = signPayload(testPayload, DEFAULT_H100_KEYPAIR.privateKey);
        const sigHeader = connector.auth.signatureHeader || "x-ed25519-signature";
        headers[sigHeader] = sigHex;
      }

      const result = await runtimeService.ingestPayload(connectorId, rawJson, headers);

      return NextResponse.json({
        success: true,
        connectorId,
        testPayload,
        result,
      });
    }

    return NextResponse.json({ error: `Unknown action '${action}'` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}
