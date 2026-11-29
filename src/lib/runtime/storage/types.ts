import { LedgerEntry } from "../../crypto/ledger";
import { WorldModelSnapshot } from "../world-model";

/**
 * Pluggable Storage Adapter Interface
 * 
 * Provides atomic, durable persistence for the append-only cryptographic
 * ledger and periodic world model snapshots.
 */
export interface IStorageAdapter {
  /**
   * Initializes the storage engine (opens file handles, creates tables, etc.).
   */
  init(): Promise<void>;

  /**
   * Durably writes a ledger entry to persistent storage (Write-Ahead Log).
   * In fsync mode, this method guarantees that bytes are committed to physical disk
   * before resolving.
   */
  appendBlock(entry: LedgerEntry): Promise<void>;

  /**
   * Reads all blocks from persistent storage starting at an optional sequence number.
   */
  readBlocks(fromSequence?: number): Promise<LedgerEntry[]>;

  /** Atomically stores redacted blocks and a receipt after the expected current head. */
  replaceBlocks?(expectedHeadHash: string, blocks: readonly LedgerEntry[]): Promise<void>;

  /**
   * Atomically writes a state snapshot to storage for fast checkpoint recovery.
   */
  writeSnapshot?(snapshot: WorldModelSnapshot): Promise<void>;

  /**
   * Reads the most recent state snapshot from storage, or returns null if none exists.
   */
  readLatestSnapshot?(): Promise<WorldModelSnapshot | null>;

  /**
   * Flushes any buffered writes to disk.
   */
  flush(): Promise<void>;

  /**
   * Closes storage handles cleanly.
   */
  close(): Promise<void>;

  /**
   * Clears all stored data (primarily for testing and clean resets).
   */
  clear?(): Promise<void>;
}

/**
 * Options for configuring file-backed Write-Ahead Logging.
 */
export interface FileWALStorageOptions {
  /** Directory where WAL log files and snapshots are stored */
  storageDir: string;
  /** Custom WAL log file name (defaults to "ledger.wal") */
  walFileName?: string;
  /** Whether to synchronously fsync on each append (default: true for durability) */
  syncMode?: "fsync" | "async";
  /** Optional snapshot file name (defaults to "snapshot.latest.json") */
  snapshotFileName?: string;
}

/**
 * Statistics and verification result of a rehydration process.
 */
export interface RehydrationResult {
  companyId: string;
  blocksReplayed: number;
  resourcesRehydrated: number;
  operationsRehydrated: number;
  activeReservations: number;
  latestSequence: number;
  lastBlockHash: string;
  invariantVerified: boolean;
  rehydrationTimeMs: number;
  identitiesRehydrated?: number;
  filesRehydrated?: number;
}
