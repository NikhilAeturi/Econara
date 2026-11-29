import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import {
  IngressSecurityVerifier,
  TelemetryBatchBuffer,
  ConnectorRegistry,
  IngressEngine,
  IngressSecurityError,
} from "../../src/lib/ingress";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { InMemoryStorageAdapter } from "../../src/lib/runtime/storage/memory-adapter";
import { RuntimeEventBus, TelemetryIngestEvent } from "../../src/lib/runtime/events";
import { MerkleTree } from "../../src/lib/crypto/merkle";
import { generateKeyPair, signPayload } from "../../src/lib/crypto/keys";
import { hashCanonical } from "../../src/lib/crypto/hasher";
import { defineAction } from "../../src/lib/kernel/builder";
import { z } from "zod";

describe("Telemetry Ingress & External Gateways (Step 4)", () => {
  beforeEach(() => {
    IngressSecurityVerifier.clearNonceCache();
  });

  describe("1. Ingress Security & Cryptographic Verifiers", () => {
    const secret = "test-enterprise-hmac-secret-k8921";
    const rawPayload = JSON.stringify({
      vesselId: "IMO-9123456",
      fuelBurnKg: 320.5,
      timestamp: new Date().toISOString(),
    });

    it("verifies valid HMAC-SHA256 signatures with timing-safe comparison", () => {
      const validSig = createHmac("sha256", secret).update(rawPayload).digest("hex");
      assert.equal(IngressSecurityVerifier.verifyHMAC(rawPayload, validSig, secret), true);

      // Supports sha256= prefix
      assert.equal(
        IngressSecurityVerifier.verifyHMAC(rawPayload, `sha256=${validSig}`, secret),
        true
      );
    });

    it("rejects tampered payloads and incorrect secrets", () => {
      const validSig = createHmac("sha256", secret).update(rawPayload).digest("hex");
      const tamperedPayload = rawPayload.replace("320.5", "999.9");

      assert.equal(IngressSecurityVerifier.verifyHMAC(tamperedPayload, validSig, secret), false);
      assert.equal(IngressSecurityVerifier.verifyHMAC(rawPayload, validSig, "wrong-secret"), false);
      assert.equal(IngressSecurityVerifier.verifyHMAC(rawPayload, "bad-hex-signature", secret), false);
    });

    it("verifies genuine Ed25519 signatures and rejects tampered bytes", () => {
      const keypair = generateKeyPair();
      const payload = {
        clusterId: "h100-cluster-01",
        nodeId: "node-14",
        powerWatts: 680,
      };

      const sigHex = signPayload(payload, keypair.privateKey);
      assert.equal(
        IngressSecurityVerifier.verifyEd25519(payload, sigHex, keypair.publicKey),
        true
      );

      // Wrong public key
      const wrongKeypair = generateKeyPair();
      assert.equal(
        IngressSecurityVerifier.verifyEd25519(payload, sigHex, wrongKeypair.publicKey),
        false
      );

      // Tampered payload
      const tampered = { ...payload, powerWatts: 999 };
      assert.equal(
        IngressSecurityVerifier.verifyEd25519(tampered, sigHex, keypair.publicKey),
        false
      );
    });

    it("enforces timestamp tolerance window and prevents replay attacks", () => {
      const now = Date.now();

      // Fresh timestamp passes
      const freshCheck = IngressSecurityVerifier.verifyReplay({
        timestampHeader: String(now),
        toleranceSeconds: 60,
      });
      assert.equal(freshCheck.valid, true);

      // Stale timestamp (10 minutes ago) fails with tolerance 60s
      const staleTime = now - 600 * 1000;
      const staleCheck = IngressSecurityVerifier.verifyReplay({
        timestampHeader: String(staleTime),
        toleranceSeconds: 60,
      });
      assert.equal(staleCheck.valid, false);
      assert.ok(staleCheck.reason?.includes("out of bounds"));

      // Unique nonce passes once
      const nonce = `test-nonce-${randomUUID()}`;
      const firstCheck = IngressSecurityVerifier.verifyReplay({
        timestampHeader: String(now),
        nonceHeader: nonce,
        toleranceSeconds: 60,
      });
      assert.equal(firstCheck.valid, true);

      // Duplicate nonce within tolerance window is rejected as replay
      const replayCheck = IngressSecurityVerifier.verifyReplay({
        timestampHeader: String(now),
        nonceHeader: nonce,
        toleranceSeconds: 60,
      });
      assert.equal(replayCheck.valid, false);
      assert.ok(replayCheck.reason?.includes("Replay detected"));
    });
  });

  describe("2. Telemetry Batch Buffer & Binary Merkle Tree Anchoring", () => {
    it("batches high-frequency packets, anchors Merkle root into ledger, and yields verifiable proofs", async () => {
      const companyId = "company-test-telemetry";
      const storage = new InMemoryStorageAdapter();
      const eventBus = new RuntimeEventBus();
      const runtime = new ManagedCompanyRuntime(companyId, { storage, eventBus });

      const batcher = new TelemetryBatchBuffer(
        companyId,
        "starlink-sensor-stream",
        { enabled: true, maxBatchSize: 4, flushIntervalMs: 5000 },
        runtime.ledger,
        eventBus
      );

      // Prepare 4 sensor packets
      const packets = [
        { vesselId: "IMO-1", fuelBurnKg: 100, rpm: 98 },
        { vesselId: "IMO-2", fuelBurnKg: 120, rpm: 104 },
        { vesselId: "IMO-3", fuelBurnKg: 115, rpm: 101 },
        { vesselId: "IMO-4", fuelBurnKg: 130, rpm: 108 },
      ];

      // Enqueue in parallel
      const promises = packets.map((p, idx) => {
        const hash = hashCanonical(p);
        return batcher.enqueue(`pkt-${idx}`, hash, p);
      });

      // Buffer fills to maxBatchSize (4) and flushes synchronously
      const results = await Promise.all(promises);

      assert.equal(results.length, 4);
      assert.equal(batcher.getBatchesCommitted(), 1);

      // Verify each packet received valid Merkle proof
      const expectedHashes = packets.map((p) => hashCanonical(p));
      const referenceTree = new MerkleTree(expectedHashes);
      const expectedRoot = referenceTree.getRoot();

      for (let i = 0; i < results.length; i++) {
        const res = results[i];
        assert.equal(res.status, "accepted");
        assert.equal(res.merkleRoot, expectedRoot);
        assert.ok(res.merkleProof);
        assert.equal(res.merkleProof.leaf, expectedHashes[i]);

        // Cryptographically verify inclusion proof
        const isValidProof = MerkleTree.verifyProof(res.merkleProof, expectedRoot);
        assert.equal(isValidProof, true, `Merkle proof for leaf #${i} must be cryptographically valid`);
      }

      // Verify ledger block was persisted
      const ledgerEntries = runtime.ledger.getEntries();
      const batchBlock = ledgerEntries.find((e) => e.type === "telemetry_merkle_batch");
      assert.ok(batchBlock, "Ledger must contain telemetry_merkle_batch entry");
      assert.equal(batchBlock.payload.packetCount, 4);
      assert.equal(batchBlock.payload.merkleRoot, expectedRoot);

      batcher.close();
    });
  });

  describe("3. Ingress Engine End-to-End Pipeline & Capability Triggers", () => {
    it("registers connectors only for configured credentials", () => {
      assert.deepEqual(new ConnectorRegistry("company-unconfigured").getAll(), []);
      const secret = randomUUID().replaceAll("-", "");
      const configured = new ConnectorRegistry("company-configured", { maritime: secret });
      assert.deepEqual(configured.getAll().map(({ id }) => id), ["starlink-maritime-telematics"]);
    });

    it("ingests HMAC-signed webhook and appends immutable ledger block", async () => {
      const companyId = "company-logistics-01";
      const storage = new InMemoryStorageAdapter();
      const eventBus = new RuntimeEventBus();
      const runtime = new ManagedCompanyRuntime(companyId, { storage, eventBus });

      const ingress = new IngressEngine(runtime);

      // Register carrier webhook
      const secret = "carrier-secret-9182";
      ingress.registry.register({
        id: "maersk-inbound-webhook",
        name: "Maersk Line Status Webhook",
        companyId,
        description: "Carrier milestone notifications",
        protocol: "webhook",
        auth: {
          type: "hmac_sha256",
          secret,
          signatureHeader: "x-hub-signature-256",
          timestampHeader: "x-timestamp",
          nonceHeader: "x-event-nonce",
          toleranceSeconds: 120,
        },
        schema: z.object({
          carrier: z.string(),
          containerId: z.string(),
          status: z.enum(["loaded", "in_transit", "discharged"]),
          port: z.string(),
        }),
      });

      const payload = {
        carrier: "MAERSK",
        containerId: "MSKU-9876543",
        status: "discharged",
        port: "ROTTERDAM",
      };
      const rawBody = JSON.stringify(payload);
      const signature = createHmac("sha256", secret).update(rawBody).digest("hex");
      const timestamp = new Date().toISOString();
      const nonce = `delivery-${randomUUID().slice(0, 8)}`;

      let eventEmitted = false;
      eventBus.on("telemetry_ingested", (evt: TelemetryIngestEvent) => {
        if (evt.connectorId === "maersk-inbound-webhook") {
          eventEmitted = true;
          assert.equal(evt.verified, true);
        }
      });

      const result = await ingress.ingest(
        "maersk-inbound-webhook",
        rawBody,
        {
          "x-hub-signature-256": `sha256=${signature}`,
          "x-timestamp": timestamp,
          "x-event-nonce": nonce,
        }
      );

      assert.equal(result.status, "accepted");
      assert.ok(result.canonicalHash);
      assert.ok(result.ledgerSequence !== undefined);
      assert.equal(eventEmitted, true);

      // Verify stats updated
      const stats = ingress.registry.getStats("maersk-inbound-webhook");
      assert.ok(stats);
      assert.equal(stats.totalPackets, 1);
      assert.equal(stats.acceptedPackets, 1);
      assert.equal(stats.rejectedPackets, 0);
      ingress.registry.restoreAcceptedPackets(runtime.ledger.getEntries());
      assert.equal(ingress.registry.getStats("maersk-inbound-webhook")?.acceptedPackets, 1);
      assert.equal(ingress.registry.getStats("maersk-inbound-webhook")?.lastPacketHash, result.canonicalHash);

      ingress.close();
    });

    it("rejects unauthorized webhook and schema violations cleanly", async () => {
      const companyId = "company-security-test";
      const runtime = new ManagedCompanyRuntime(companyId, { storage: new InMemoryStorageAdapter() });
      const ingress = new IngressEngine(runtime);

      ingress.registry.register({
        id: "secure-partner-feed",
        name: "Secure Partner Feed",
        companyId,
        description: "Authenticated partner data",
        protocol: "webhook",
        auth: {
          type: "hmac_sha256",
          secret: "partner-sec-key",
          signatureHeader: "x-signature-sha256",
        },
        schema: z.object({
          partnerId: z.string(),
          units: z.number().positive(),
        }),
      });

      const rawBody = JSON.stringify({ partnerId: "p-01", units: 100 });

      // 1. Missing signature
      await assert.rejects(
        ingress.ingest("secure-partner-feed", rawBody, {}),
        (err: IngressSecurityError) => err.code === "ERR_MISSING_SIGNATURE"
      );

      // 2. Tampered signature
      await assert.rejects(
        ingress.ingest("secure-partner-feed", rawBody, {
          "x-signature-sha256": "0000000000000000000000000000000000000000000000000000000000000000",
        }),
        (err: IngressSecurityError) => err.code === "ERR_INVALID_SIGNATURE"
      );

      // 3. Schema violation with valid signature
      const invalidPayload = JSON.stringify({ partnerId: "p-01", units: -50 });
      const validSigForInvalid = createHmac("sha256", "partner-sec-key")
        .update(invalidPayload)
        .digest("hex");

      await assert.rejects(
        ingress.ingest("secure-partner-feed", invalidPayload, {
          "x-signature-sha256": validSigForInvalid,
        }),
        (err: IngressSecurityError) => err.code === "ERR_SCHEMA_VALIDATION"
      );

      ingress.close();
    });

    it("executes consequential 5W1H capability upon verified telemetry ingress while preserving conservation invariants", async () => {
      const companyId = "company-atlas";
      const storage = new InMemoryStorageAdapter();
      const eventBus = new RuntimeEventBus();
      const runtime = new ManagedCompanyRuntime(companyId, { storage, eventBus });

      // Register bandwidth resource
      runtime.registerResource({
        id: "telematics-uplink",
        companyId,
        name: "Satellite Uplink Bandwidth",
        type: "capacity",
        unit: "kbps",
        totalCapacity: 1000,
        availableCapacity: 1000,
        reservedCapacity: 0,
        updatedAt: new Date().toISOString(),
      });

      // Register capability
      runtime.registerAction(
        defineAction({
          name: "carbon_emissions_ingest",
          description: "Ingests sensor telematics and records carbon footprint",
          schema: z.object({
            sensorId: z.string(),
            vesselId: z.string(),
            co2EmittedTons: z.number().positive(),
          }),
          policy: {
            whoMayRequest: { requiredRoles: ["telematics_daemon"] },
          },
          reservation: () => ({ resourceId: "telematics-uplink", amount: 50 }),
          execute: async (inp, ctx) => {
            ctx.recordEvent("emissions_logged", { vesselId: inp.vesselId });
            ctx.attachEvidence({
              type: "telematics_reading",
              summary: `CO2 emitted ${inp.co2EmittedTons}t`,
              hash: hashCanonical(inp),
              payload: inp,
              verifiedBy: "telematics_verifier",
            });
            return { recordedTons: inp.co2EmittedTons, status: "settled" };
          },
          verify: async () => true,
        })
      );

      const ingress = new IngressEngine(runtime);
      const secret = "starlink-key-8899";

      ingress.registry.register({
        id: "starlink-vessel-stream",
        name: "Starlink Vessel Stream",
        companyId,
        description: "Maritime transponder feed",
        protocol: "telemetry_stream",
        auth: {
          type: "hmac_sha256",
          secret,
          signatureHeader: "x-sig",
        },
        schema: z.object({
          sensorId: z.string(),
          vesselId: z.string(),
          fuelBurnKg: z.number().positive(),
          co2EmittedTons: z.number().positive(),
        }),
        actionMapping: {
          actionName: "carbon_emissions_ingest",
          actor: {
            id: "starlink-daemon",
            type: "system",
            name: "Starlink Daemon",
            companyId,
            roles: ["telematics_daemon"],
          },
          transform: (payload) => ({
            sensorId: payload.sensorId,
            vesselId: payload.vesselId,
            co2EmittedTons: payload.co2EmittedTons,
          }),
        },
      });

      const payload = {
        sensorId: "ais-992",
        vesselId: "IMO-ATLANTIS-01",
        fuelBurnKg: 500,
        co2EmittedTons: 1.58,
      };
      const raw = JSON.stringify(payload);
      const sig = createHmac("sha256", secret).update(raw).digest("hex");

      const res = await ingress.ingest("starlink-vessel-stream", raw, {
        "x-sig": sig,
      });

      assert.equal(res.status, "dispatched");
      assert.equal(res.operationState, "verified");
      assert.ok(res.operationId);

      // Verify operation settled
      const op = runtime.getOperation(res.operationId);
      assert.ok(op);
      assert.equal(op.state, "verified");

      // Verify World Model capacity conservation C_tot = C_avail + C_res within 1e-9
      const uplink = runtime.worldModel.getResource("telematics-uplink");
      assert.ok(uplink);
      assert.equal(uplink.availableCapacity, 950);
      assert.equal(uplink.totalCapacity, 950);
      assert.equal(uplink.reservedCapacity, 0);
      const invariantDelta = Math.abs(
        uplink.totalCapacity - (uplink.availableCapacity + uplink.reservedCapacity)
      );
      assert.ok(invariantDelta < 1e-9);

      const connector = ingress.registry.get("starlink-vessel-stream")!;
      ingress.registry.register({ ...connector, actionMapping: { ...connector.actionMapping!, actor: {
        ...connector.actionMapping!.actor, roles: [],
      } } });
      const rejected = await ingress.ingest("starlink-vessel-stream", raw, { "x-sig": sig });
      assert.equal(rejected.status, "accepted");
      assert.equal(rejected.operationState, "rejected");
      assert.equal(rejected.error, runtime.getOperation(rejected.operationId!)?.error);

      ingress.close();
    });

    it("verifies Ed25519-signed telemetry ingress with authentic keypair", async () => {
      const companyId = "company-compute";
      const runtime = new ManagedCompanyRuntime(companyId, { storage: new InMemoryStorageAdapter() });
      const ingress = new IngressEngine(runtime);

      const sensorKeypair = generateKeyPair();

      ingress.registry.register({
        id: "gpu-node-telemetry",
        name: "GPU Node Telemetry",
        companyId,
        description: "Hardware telematics",
        protocol: "telemetry_stream",
        auth: {
          type: "ed25519",
          publicKey: sensorKeypair.publicKey,
          signatureHeader: "x-ed25519-signature",
        },
        schema: z.object({
          nodeId: z.string(),
          gpuTempC: z.number(),
          powerW: z.number(),
        }),
      });

      const payload = {
        nodeId: "h100-node-88",
        gpuTempC: 62.5,
        powerW: 700.2,
      };

      const sigHex = signPayload(payload, sensorKeypair.privateKey);
      const rawBody = JSON.stringify(payload);

      const res = await ingress.ingest("gpu-node-telemetry", rawBody, {
        "x-ed25519-signature": sigHex,
      });

      assert.equal(res.status, "accepted");
      assert.ok(res.canonicalHash);

      ingress.close();
    });
  });
});
