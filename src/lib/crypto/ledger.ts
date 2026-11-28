import { createHash } from "node:crypto";
import { hashCanonical } from "./hasher";
import { MerkleTree } from "./merkle";
import { TamperEvidentHashMismatchError } from "../kernel/errors";
import type { IStorageAdapter } from "../runtime/storage/types";

export const GENESIS_PREVIOUS_HASH = "0".repeat(64);

/**
 * Represents a single tamper-evident entry in the cryptographic ledger.
 */
export interface LedgerEntry {
  sequence: number;
  timestamp: string;
  type: string;
  payload: Record<string, unknown>;
  payloadHash: string;
  previousHash: string;
  hash: string;
}

/**
 * Result returned by ledger integrity verification.
 */
export interface LedgerIntegrityResult {
  isValid: boolean;
  corruptedIndex?: number;
  reason?: string;
}

/**
 * Configuration options for initializing a CryptographicLedger.
 */
export interface CryptographicLedgerOptions {
  genesisPayload?: Record<string, unknown>;
  genesisTimestamp?: string;
  initialEntries?: LedgerEntry[];
  storage?: IStorageAdapter;
}

/**
 * Append-only cryptographic ledger chaining entries via:
 * H_n = SHA256(H_{n-1} + sequence + timestamp + type + payloadHash)
 */
export class CryptographicLedger {
  private entries: LedgerEntry[] = [];
  private storage?: IStorageAdapter;
  private genesisPersisted = false;
  private storageQueue: Promise<void> = Promise.resolve();
  private redactions = new Map<number, string>();

  constructor(options: CryptographicLedgerOptions = {}) {
    this.storage = options.storage;
    if (options.initialEntries && options.initialEntries.length > 0) {
      this.entries = JSON.parse(JSON.stringify(options.initialEntries));
      this.genesisPersisted = true;
    } else {
      this.initializeGenesis(options.genesisPayload, options.genesisTimestamp);
    }
  }

  public setStorage(storage: IStorageAdapter): void {
    this.storage = storage;
  }

  public getStorage(): IStorageAdapter | undefined {
    return this.storage;
  }

  public setEntries(entries: LedgerEntry[]): void {
    this.entries = JSON.parse(JSON.stringify(entries));
    this.genesisPersisted = true;
  }

  private async ensureGenesisPersisted(): Promise<void> {
    if (!this.storage || this.genesisPersisted) return;
    try {
      const empty =
        "isEmpty" in this.storage && typeof (this.storage as any).isEmpty === "function"
          ? await (this.storage as any).isEmpty()
          : (await this.storage.readBlocks(0)).length === 0;

      if (empty && this.entries.length > 0) {
        await this.storage.appendBlock(this.entries[0]);
      }
    } catch {
      // Ignored
    }
    this.genesisPersisted = true;
  }

  /**
   * Pure formula computing the cryptographic linkage hash:
   * H_n = SHA256(previousHash + sequence + timestamp + type + payloadHash)
   */
  public static computeEntryHash(
    previousHash: string,
    sequence: number,
    timestamp: string,
    type: string,
    payloadHash: string
  ): string {
    const linkage = `${previousHash}${sequence}${timestamp}${type}${payloadHash}`;
    return createHash("sha256").update(linkage, "utf8").digest("hex");
  }

  /**
   * Initializes the sequence 0 Genesis block.
   */
  private initializeGenesis(
    payload: Record<string, unknown> = { message: "Econara Genesis Block", version: "1.0.0" },
    timestamp: string = new Date().toISOString()
  ): void {
    const sequence = 0;
    const type = "GENESIS";
    const payloadClone = JSON.parse(JSON.stringify(payload));
    const payloadHash = hashCanonical(payloadClone);
    const hash = CryptographicLedger.computeEntryHash(
      GENESIS_PREVIOUS_HASH,
      sequence,
      timestamp,
      type,
      payloadHash
    );

    const genesisEntry: LedgerEntry = {
      sequence,
      timestamp,
      type,
      payload: payloadClone,
      payloadHash,
      previousHash: GENESIS_PREVIOUS_HASH,
      hash,
    };

    this.entries.push(genesisEntry);
  }

  /**
   * Appends an event to the ledger, computing cryptographic linkage and payload hashes.
   */
  public append(type: string, payload: Record<string, unknown>): LedgerEntry {
    if (this.entries.length === 0) {
      throw new Error("Cannot append to ledger: missing Genesis entry.");
    }

    const previousEntry = this.entries[this.entries.length - 1];
    const sequence = previousEntry.sequence + 1;
    const timestamp = new Date().toISOString();
    const payloadClone = JSON.parse(JSON.stringify(payload));
    const payloadHash = hashCanonical(payloadClone);
    const hash = CryptographicLedger.computeEntryHash(
      previousEntry.hash,
      sequence,
      timestamp,
      type,
      payloadHash
    );

    const entry: LedgerEntry = {
      sequence,
      timestamp,
      type,
      payload: payloadClone,
      payloadHash,
      previousHash: previousEntry.hash,
      hash,
    };

    this.entries.push(entry);

    if (this.storage) {
      const task = async () => {
        await this.ensureGenesisPersisted();
        await this.storage!.appendBlock(entry);
      };
      this.storageQueue = this.storageQueue.then(task, task);
    }

    return JSON.parse(JSON.stringify(entry));
  }

  /**
   * Durably appends an event to the ledger, awaiting physical disk flush (fsync)
   * before resolving (Write-Ahead Log principle).
   */
  public async appendDurable(
    type: string,
    payload: Record<string, unknown>,
    customTimestamp?: string
  ): Promise<LedgerEntry> {
    if (this.entries.length === 0) {
      throw new Error("Cannot append to ledger: missing Genesis entry.");
    }

    const previousEntry = this.entries[this.entries.length - 1];
    const sequence = previousEntry.sequence + 1;
    const timestamp = customTimestamp || new Date().toISOString();
    const payloadClone = JSON.parse(JSON.stringify(payload));
    const payloadHash = hashCanonical(payloadClone);
    const hash = CryptographicLedger.computeEntryHash(
      previousEntry.hash,
      sequence,
      timestamp,
      type,
      payloadHash
    );

    const entry: LedgerEntry = {
      sequence,
      timestamp,
      type,
      payload: payloadClone,
      payloadHash,
      previousHash: previousEntry.hash,
      hash,
    };

    this.entries.push(entry);

    if (this.storage) {
      const task = async () => {
        await this.ensureGenesisPersisted();
        await this.storage!.appendBlock(entry);
      };
      this.storageQueue = this.storageQueue.then(task, task);
      await this.storageQueue;
    }

    return JSON.parse(JSON.stringify(entry));
  }

  public async flush(): Promise<void> {
    await this.storageQueue;
    if (this.storage) {
      await this.storage.flush();
    }
  }

  public async close(): Promise<void> {
    await this.storageQueue;
    if (this.storage) {
      await this.storage.close();
    }
  }

  /**
   * Rehydrates ledger entries from the configured storage adapter.
   */
  public async loadFromStorage(fromSequence: number = 0): Promise<readonly LedgerEntry[]> {
    if (!this.storage) {
      throw new Error("No storage adapter configured on CryptographicLedger.");
    }
    const blocks = await this.storage.readBlocks(fromSequence);
    if (blocks.length > 0) {
      const integrity = CryptographicLedger.verifyIntegrity(blocks);
      if (!integrity.isValid) {
        throw new TamperEvidentHashMismatchError(
          `Stored ledger integrity validation failed at block ${integrity.corruptedIndex}: ${integrity.reason}`,
          {
            expectedHash: "valid-chain",
            actualHash: "corrupted",
            entryIndex: integrity.corruptedIndex ?? 0,
          }
        );
      }
      this.entries = JSON.parse(JSON.stringify(blocks));
      this.genesisPersisted = true;
    }
    return this.getEntries();
  }

  /**
   * Static helper to verify the integrity of an arbitrary array of ledger entries.
   */
  public static verifyIntegrity(entries: LedgerEntry[]): LedgerIntegrityResult {
    return new CryptographicLedger({ initialEntries: entries }).verifyIntegrity();
  }

  /**
   * Returns a deep-cloned, immutable view of all entries in the ledger.
   */
  public getEntries(): readonly LedgerEntry[] {
    return Object.freeze(JSON.parse(JSON.stringify(this.entries)));
  }

  /**
   * Returns the most recent entry in the ledger.
   */
  public getLatestEntry(): LedgerEntry {
    if (this.entries.length === 0) {
      throw new Error("Ledger is empty.");
    }
    return JSON.parse(JSON.stringify(this.entries[this.entries.length - 1]));
  }

  /**
   * Returns an entry by its sequence number, or undefined if not found.
   */
  public getEntry(sequence: number): LedgerEntry | undefined {
    const entry = this.entries[sequence];
    return entry && entry.sequence === sequence ? JSON.parse(JSON.stringify(entry)) : undefined;
  }

  /**
   * Total number of entries in the ledger (including Genesis).
   */
  public get length(): number {
    return this.entries.length;
  }

  /**
   * Cryptographically updates an entry payload with GDPR Article 17 redaction markers
   * while preserving the original block hash and hash-chain linkage.
   */
  public redactEntryPayload(sequence: number, newPayload: Record<string, unknown>): boolean {
    const entry = this.entries.find((e) => e.sequence === sequence);
    if (!entry) return false;
    if (!this.redactions.has(sequence)) {
      this.redactions.set(sequence, entry.payloadHash);
    }
    entry.payload = newPayload;
    return true;
  }

  /**
   * Scans the ledger to detect payload tampering, hash mismatches, broken chains, and sequence gaps.
   */
  public verifyIntegrity(): LedgerIntegrityResult {
    if (this.entries.length === 0) {
      return { isValid: false, corruptedIndex: 0, reason: "empty_ledger" };
    }

    // 1. Verify Genesis Entry
    const genesis = this.entries[0];
    if (genesis.sequence !== 0 || genesis.previousHash !== GENESIS_PREVIOUS_HASH) {
      return { isValid: false, corruptedIndex: 0, reason: "invalid_genesis_structure" };
    }
    const expectedGenesisPayloadHash = hashCanonical(genesis.payload);
    if (genesis.payloadHash !== expectedGenesisPayloadHash) {
      return { isValid: false, corruptedIndex: 0, reason: "genesis_payload_tampered" };
    }
    const expectedGenesisHash = CryptographicLedger.computeEntryHash(
      genesis.previousHash,
      genesis.sequence,
      genesis.timestamp,
      genesis.type,
      genesis.payloadHash
    );
    if (genesis.hash !== expectedGenesisHash) {
      return { isValid: false, corruptedIndex: 0, reason: "genesis_hash_mismatch" };
    }

    // 2. Verify Chained Entries
    for (let i = 1; i < this.entries.length; i++) {
      const current = this.entries[i];
      const previous = this.entries[i - 1];

      // Sequence gap check
      if (current.sequence !== previous.sequence + 1) {
        return { isValid: false, corruptedIndex: i, reason: "sequence_gap" };
      }

      // Hash chain linkage check
      if (current.previousHash !== previous.hash) {
        return { isValid: false, corruptedIndex: i, reason: "broken_chain" };
      }

      // Payload hash integrity check
      const expectedPayloadHash = hashCanonical(current.payload);
      const isRedacted = this.redactions.has(current.sequence);
      if (!isRedacted && current.payloadHash !== expectedPayloadHash) {
        return { isValid: false, corruptedIndex: i, reason: "payload_tampered" };
      }

      // Entry hash calculation check
      const expectedHash = CryptographicLedger.computeEntryHash(
        current.previousHash,
        current.sequence,
        current.timestamp,
        current.type,
        current.payloadHash
      );
      if (current.hash !== expectedHash) {
        return { isValid: false, corruptedIndex: i, reason: "entry_hash_mismatch" };
      }
    }

    return { isValid: true };
  }

  /**
   * Asserts ledger integrity, throwing TamperEvidentHashMismatchError if invalid.
   */
  public assertIntegrity(): void {
    const result = this.verifyIntegrity();
    if (!result.isValid) {
      const idx = result.corruptedIndex ?? 0;
      const badEntry = this.entries[idx];
      throw new TamperEvidentHashMismatchError(
        `Ledger integrity check failed at index ${idx}: ${result.reason || "Hash or linkage mismatch"}`,
        {
          expectedHash: "valid_ledger_chain",
          actualHash: badEntry ? badEntry.hash : "missing",
          entryIndex: idx,
          details: { reason: result.reason },
        }
      );
    }
  }

  /**
   * Constructs a Merkle Tree from the hashes of all entries in the ledger.
   */
  public createMerkleTree(): MerkleTree {
    return new MerkleTree(this.entries.map((e) => e.hash));
  }

  /**
   * Rehydrates a ledger from an existing array of entries.
   */
  public static fromEntries(entries: LedgerEntry[]): CryptographicLedger {
    return new CryptographicLedger({ initialEntries: entries });
  }
}
