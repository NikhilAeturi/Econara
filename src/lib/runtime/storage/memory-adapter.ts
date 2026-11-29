import { LedgerEntry } from "../../crypto/ledger";
import { WorldModelSnapshot } from "../world-model";
import { IStorageAdapter } from "./types";

/**
 * In-Memory Storage Adapter
 * 
 * Provides an in-memory implementation of IStorageAdapter for rapid unit testing
 * and ephemeral execution environments.
 */
export class InMemoryStorageAdapter implements IStorageAdapter {
  private blocks: LedgerEntry[] = [];
  private latestSnapshot: WorldModelSnapshot | null = null;
  private initialized = false;

  public async init(): Promise<void> {
    this.initialized = true;
  }

  public async appendBlock(entry: LedgerEntry): Promise<void> {
    if (!this.initialized) await this.init();
    this.blocks.push(JSON.parse(JSON.stringify(entry)));
  }

  public async readBlocks(fromSequence: number = 0): Promise<LedgerEntry[]> {
    if (!this.initialized) await this.init();
    return this.blocks
      .filter((b) => b.sequence >= fromSequence)
      .map((b) => JSON.parse(JSON.stringify(b)));
  }

  public async replaceBlocks(expectedHeadHash: string, blocks: readonly LedgerEntry[]): Promise<void> {
    if (this.blocks.at(-1)?.hash !== expectedHeadHash || blocks.length !== this.blocks.length + 1 ||
        blocks.at(-1)?.previousHash !== expectedHeadHash) throw new Error("The ledger head changed before redaction.");
    this.blocks = JSON.parse(JSON.stringify(blocks));
  }

  public async writeSnapshot(snapshot: WorldModelSnapshot): Promise<void> {
    if (!this.initialized) await this.init();
    this.latestSnapshot = JSON.parse(JSON.stringify(snapshot));
  }

  public async readLatestSnapshot(): Promise<WorldModelSnapshot | null> {
    if (!this.initialized) await this.init();
    return this.latestSnapshot ? JSON.parse(JSON.stringify(this.latestSnapshot)) : null;
  }

  public async flush(): Promise<void> {
    // No-op for in-memory
  }

  public async close(): Promise<void> {
    this.initialized = false;
  }

  public async clear(): Promise<void> {
    this.blocks = [];
    this.latestSnapshot = null;
  }

  public async isEmpty(): Promise<boolean> {
    return this.blocks.length === 0;
  }
}
