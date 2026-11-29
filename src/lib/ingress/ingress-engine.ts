import { randomUUID } from "node:crypto";
import { hashCanonical } from "../crypto/hasher";
import { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { RuntimeEventBus } from "../runtime/events";
import { ConnectorRegistry } from "./connector-registry";
import { TelemetryBatchBuffer } from "./telemetry-batcher";
import { IngressSecurityVerifier } from "./security";
import { IngressConnector, IngressResult } from "./types";

export interface IngressRequestHeaders {
  [key: string]: string | string[] | undefined;
}

export class IngressSecurityError extends Error {
  public readonly code: string;
  constructor(message: string, code = "ERR_INGRESS_SECURITY") {
    super(message);
    this.name = "IngressSecurityError";
    this.code = code;
  }
}

export class IngressEngine {
  public readonly companyId: string;
  public readonly registry: ConnectorRegistry;
  private readonly runtime: ManagedCompanyRuntime;
  private readonly eventBus: RuntimeEventBus;
  private readonly batchers = new Map<string, TelemetryBatchBuffer>();

  constructor(runtime: ManagedCompanyRuntime, credentials?: ConstructorParameters<typeof ConnectorRegistry>[1]) {
    this.runtime = runtime;
    this.companyId = runtime.companyId;
    this.eventBus = runtime.eventBus;
    this.registry = new ConnectorRegistry(this.companyId, credentials);
  }

  private getHeader(headers: IngressRequestHeaders, name: string): string | undefined {
    const target = name.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === target) {
        return Array.isArray(value) ? value[0] : value;
      }
    }
    return undefined;
  }

  private getOrCreateBatcher(connector: IngressConnector): TelemetryBatchBuffer {
    let batcher = this.batchers.get(connector.id);
    if (!batcher && connector.batching?.enabled) {
      batcher = new TelemetryBatchBuffer(
        this.companyId,
        connector.id,
        connector.batching,
        this.runtime.ledger,
        this.eventBus
      );
      this.batchers.set(connector.id, batcher);
    }
    return batcher!;
  }

  /**
   * Ingests a raw webhook or telemetry request and executes the verified pipeline.
   */
  public async ingest(
    connectorId: string,
    rawBody: string | Buffer,
    headers: IngressRequestHeaders
  ): Promise<IngressResult> {
    const connector = this.registry.get(connectorId);
    if (!connector) {
      throw new IngressSecurityError(
        `Connector '${connectorId}' is not registered`,
        "ERR_UNKNOWN_CONNECTOR"
      );
    }

    const packetId = `pkt-${randomUUID().slice(0, 12)}`;
    const auth = connector.auth;

    // 1. Authenticate Request
    if (auth.type === "hmac_sha256") {
      const sigHeaderName = auth.signatureHeader || "x-signature-sha256";
      const signature = this.getHeader(headers, sigHeaderName);
      if (!signature) {
        this.registry.recordError(connectorId, `Missing signature header '${sigHeaderName}'`);
        throw new IngressSecurityError(
          `Missing required HMAC signature header '${sigHeaderName}'`,
          "ERR_MISSING_SIGNATURE"
        );
      }
      const isValid = IngressSecurityVerifier.verifyHMAC(
        rawBody,
        signature,
        auth.secret || ""
      );
      if (!isValid) {
        this.registry.recordError(connectorId, "Invalid HMAC signature");
        throw new IngressSecurityError(
          "HMAC signature verification failed: payload has been tampered with or invalid secret key used",
          "ERR_INVALID_SIGNATURE"
        );
      }
    } else if (auth.type === "ed25519") {
      const sigHeaderName = auth.signatureHeader || "x-ed25519-signature";
      const signature = this.getHeader(headers, sigHeaderName);
      if (!signature) {
        this.registry.recordError(connectorId, `Missing Ed25519 signature header '${sigHeaderName}'`);
        throw new IngressSecurityError(
          `Missing required Ed25519 signature header '${sigHeaderName}'`,
          "ERR_MISSING_SIGNATURE"
        );
      }
      let parsedPayload: unknown;
      try {
        parsedPayload = typeof rawBody === "string" ? JSON.parse(rawBody) : JSON.parse(rawBody.toString("utf8"));
      } catch {
        this.registry.recordError(connectorId, "Malformed JSON body");
        throw new IngressSecurityError("Malformed JSON payload", "ERR_INVALID_PAYLOAD");
      }

      const pubKey = auth.publicKey || "";
      const isValid = IngressSecurityVerifier.verifyEd25519(parsedPayload, signature, pubKey);
      if (!isValid) {
        this.registry.recordError(connectorId, "Invalid Ed25519 signature");
        throw new IngressSecurityError(
          "Ed25519 cryptographic signature verification failed",
          "ERR_INVALID_SIGNATURE"
        );
      }
    }

    // 2. Replay Protection (Timestamp & Nonce)
    const timestampVal = auth.timestampHeader ? this.getHeader(headers, auth.timestampHeader) : undefined;
    const nonceVal = auth.nonceHeader ? this.getHeader(headers, auth.nonceHeader) : undefined;
    if ((auth.timestampHeader && !timestampVal?.trim()) || (auth.nonceHeader && !nonceVal?.trim())) {
      const message = "The configured timestamp and delivery headers are required.";
      this.registry.recordError(connectorId, message);
      throw new IngressSecurityError(message, "ERR_MISSING_REPLAY_CONTEXT");
    }
    const replayCheck = IngressSecurityVerifier.verifyReplay({
      timestampHeader: timestampVal,
      nonceHeader: nonceVal ? JSON.stringify([this.companyId, connectorId, nonceVal.trim()]) : undefined,
      toleranceSeconds: auth.toleranceSeconds || 300,
    });

    if (!replayCheck.valid) {
      this.registry.recordError(connectorId, replayCheck.reason || "Replay check failed");
      throw new IngressSecurityError(replayCheck.reason || "Replay check failed", "ERR_REPLAY_DETECTED");
    }

    // 3. Parse and Validate Schema
    let parsedBody: unknown;
    try {
      parsedBody = typeof rawBody === "string" ? JSON.parse(rawBody) : JSON.parse(rawBody.toString("utf8"));
    } catch {
      this.registry.recordError(connectorId, "Invalid JSON body");
      throw new IngressSecurityError("Invalid JSON body", "ERR_INVALID_JSON");
    }

    const schemaResult = connector.schema.safeParse(parsedBody);
    if (!schemaResult.success) {
      const issues = schemaResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      this.registry.recordError(connectorId, `Schema validation failed: ${issues}`);
      throw new IngressSecurityError(`Schema validation failed: ${issues}`, "ERR_SCHEMA_VALIDATION");
    }

    const validatedData = schemaResult.data;
    const canonicalHash = hashCanonical(validatedData);
    const timestamp = new Date().toISOString();

    // 4. Batching or Direct Persistence
    let result: IngressResult;

    if (connector.batching?.enabled) {
      const batcher = this.getOrCreateBatcher(connector);
      result = await batcher.enqueue(packetId, canonicalHash, validatedData, timestamp);
      this.registry.recordSuccess(connectorId, canonicalHash, timestamp, result.ledgerSequence);
    } else {
      // Direct immutable ledger block append
      const ledgerEntry = await this.runtime.ledger.appendDurable(
        "ingress_webhook_packet",
        {
          packetId,
          connectorId,
          canonicalHash,
          receivedAt: timestamp,
          data: validatedData,
        }
      );

      result = {
        status: "accepted",
        packetId,
        connectorId,
        canonicalHash,
        ledgerSequence: ledgerEntry.sequence,
        timestamp,
      };

      this.registry.recordSuccess(connectorId, canonicalHash, timestamp);

      // Emit on runtime event bus
      this.eventBus.emitEvent({
        type: "telemetry_ingested",
        companyId: this.companyId,
        connectorId,
        connectorName: connector.name,
        protocol: connector.protocol,
        payloadHash: canonicalHash,
        packetCount: 1,
        timestamp,
        verified: true,
        metadata: { packetId, ledgerSequence: ledgerEntry.sequence },
      });
    }

    // 5. Invoke Mapped Capability (if configured)
    if (connector.actionMapping) {
      try {
        const transformed = connector.actionMapping.transform(validatedData);
        const opRecord = await this.runtime.requestOperation({
          actionName: connector.actionMapping.actionName,
          actor: connector.actionMapping.actor,
          input: transformed,
          idempotencyKey: `ingress-${packetId}`,
        });
        result.operationId = opRecord.id;
        result.operationState = opRecord.state;
        if (opRecord.state === "verified") result.status = "dispatched";
        else if (opRecord.state !== "pending_approval") result.error = opRecord.error ?? `Capability ended in state '${opRecord.state}'.`;
      } catch (err: any) {
        // Capability execution recorded in result
        result.error = `Capability execution warning: ${err?.message || String(err)}`;
      }
    }

    return result;
  }

  public close(): void {
    for (const batcher of this.batchers.values()) {
      batcher.close();
    }
  }
}
