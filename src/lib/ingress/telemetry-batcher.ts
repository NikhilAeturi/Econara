import { randomUUID } from "node:crypto";
import { MerkleTree, MerkleProof } from "../crypto/merkle";
import { CryptographicLedger, LedgerEntry } from "../crypto/ledger";
import { RuntimeEventBus } from "../runtime/events";
import { BatchingConfig, IngressResult } from "./types";

export interface BufferedTelemetryPacket {
  packetId: string;
  connectorId: string;
  canonicalHash: string;
  payload: unknown;
  timestamp: string;
  resolve: (result: IngressResult) => void;
  reject: (err: Error) => void;
}

export class TelemetryBatchBuffer {
  public readonly connectorId: string;
  public readonly companyId: string;
  private readonly config: BatchingConfig;
  private readonly ledger: CryptographicLedger;
  private readonly eventBus?: RuntimeEventBus;

  private buffer: BufferedTelemetryPacket[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private totalBatchesCommitted = 0;

  constructor(
    companyId: string,
    connectorId: string,
    config: BatchingConfig,
    ledger: CryptographicLedger,
    eventBus?: RuntimeEventBus
  ) {
    this.companyId = companyId;
    this.connectorId = connectorId;
    this.config = config;
    this.ledger = ledger;
    this.eventBus = eventBus;
  }

  public getBatchesCommitted(): number {
    return this.totalBatchesCommitted;
  }

  public getPendingCount(): number {
    return this.buffer.length;
  }

  /**
   * Enqueues a packet into the batch buffer.
   * Flushes immediately if buffer reaches maxBatchSize.
   */
  public enqueue(
    packetId: string,
    canonicalHash: string,
    payload: unknown,
    timestamp = new Date().toISOString()
  ): Promise<IngressResult> {
    return new Promise<IngressResult>((resolve, reject) => {
      this.buffer.push({
        packetId,
        connectorId: this.connectorId,
        canonicalHash,
        payload,
        timestamp,
        resolve,
        reject,
      });

      if (this.buffer.length >= this.config.maxBatchSize) {
        this.flush();
      } else if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => {
          this.flush();
        }, this.config.flushIntervalMs);

        if (typeof this.flushTimer.unref === "function") {
          this.flushTimer.unref();
        }
      }
    });
  }

  /**
   * Flushes the current buffer, builds a Merkle Tree, and writes the batch commitment block.
   */
  public async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    if (this.buffer.length === 0) return;

    const currentBatch = this.buffer;
    this.buffer = [];

    try {
      const hashes = currentBatch.map((p) => p.canonicalHash);
      const merkleTree = new MerkleTree(hashes);
      const merkleRoot = merkleTree.getRoot();

      const batchPayload = {
        batchId: `batch-${randomUUID()}`,
        connectorId: this.connectorId,
        packetCount: currentBatch.length,
        merkleRoot,
        firstPacketHash: hashes[0],
        lastPacketHash: hashes[hashes.length - 1],
        firstTimestamp: currentBatch[0].timestamp,
        lastTimestamp: currentBatch[currentBatch.length - 1].timestamp,
        flushedAt: new Date().toISOString(),
      };

      // Append Merkle root block to ledger
      const entry: LedgerEntry = await this.ledger.appendDurable(
        "telemetry_merkle_batch",
        batchPayload
      );

      this.totalBatchesCommitted++;

      // Notify runtime event bus
      if (this.eventBus) {
        this.eventBus.emitEvent({
          type: "telemetry_ingested",
          companyId: this.companyId,
          connectorId: this.connectorId,
          connectorName: this.connectorId,
          protocol: "telemetry_stream",
          payloadHash: merkleRoot,
          merkleRoot,
          packetCount: currentBatch.length,
          timestamp: batchPayload.flushedAt,
          verified: true,
          metadata: { batchId: batchPayload.batchId, ledgerSequence: entry.sequence },
        });
      }

      // Resolve individual packet promises with their specific inclusion proofs
      for (let i = 0; i < currentBatch.length; i++) {
        const item = currentBatch[i];
        const proof = merkleTree.getProof(i);
        item.resolve({
          status: "accepted",
          packetId: item.packetId,
          connectorId: this.connectorId,
          canonicalHash: item.canonicalHash,
          merkleLeafHash: item.canonicalHash,
          merkleRoot,
          merkleProof: proof,
          ledgerSequence: entry.sequence,
          timestamp: item.timestamp,
        });
      }
    } catch (err: any) {
      for (const item of currentBatch) {
        item.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  public close(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.buffer.length > 0) {
      void this.flush();
    }
  }
}
