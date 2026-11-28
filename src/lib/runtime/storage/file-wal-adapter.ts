import { promises as fs, constants } from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { LedgerEntry } from "../../crypto/ledger";
import { canonicalJson } from "../../crypto/hasher";
import { WorldModelSnapshot } from "../world-model";
import { IStorageAdapter, FileWALStorageOptions } from "./types";

const FILE_MAGIC = Buffer.from("ECONWAL1"); // 8 bytes
const RECORD_MAGIC = 0xaa55aa55; // 4 bytes uint32

/**
 * Production-grade File-backed Write-Ahead Log (WAL) Storage Adapter.
 * 
 * Provides crash-resilient, append-only persistence with synchronous fsync,
 * binary record framing, and torn-write auto-recovery.
 */
export class FileWALStorageAdapter implements IStorageAdapter {
  private readonly storageDir: string;
  private readonly walPath: string;
  private readonly snapshotPath: string;
  private readonly syncMode: "fsync" | "async";

  private fileHandle: fs.FileHandle | null = null;
  private isInitialized = false;
  private appendQueue: Promise<void> = Promise.resolve();

  constructor(options: FileWALStorageOptions) {
    this.storageDir = path.resolve(options.storageDir);
    this.walPath = path.join(this.storageDir, options.walFileName || "ledger.wal");
    this.snapshotPath = path.join(
      this.storageDir,
      options.snapshotFileName || "snapshot.latest.json"
    );
    this.syncMode = options.syncMode || "fsync";
  }

  public async init(): Promise<void> {
    if (this.isInitialized) return;

    // Ensure storage directory exists
    await fs.mkdir(this.storageDir, { recursive: true });

    // Check if WAL file exists; if not, create it and write magic header
    let fileExists = false;
    try {
      await fs.access(this.walPath, constants.F_OK);
      fileExists = true;
    } catch {
      fileExists = false;
    }

    if (!fileExists) {
      this.fileHandle = await fs.open(this.walPath, "w+");
      await this.fileHandle.write(FILE_MAGIC);
      if (this.syncMode === "fsync") {
        await this.fileHandle.sync();
      }
    } else {
      // Open existing file in append/read mode
      this.fileHandle = await fs.open(this.walPath, "r+");
      // Verify magic header
      const headerBuf = Buffer.alloc(FILE_MAGIC.length);
      const { bytesRead } = await this.fileHandle.read(headerBuf, 0, FILE_MAGIC.length, 0);
      if (bytesRead < FILE_MAGIC.length || !headerBuf.equals(FILE_MAGIC)) {
        throw new Error(
          `Corrupt or invalid WAL magic header in file: "${this.walPath}"`
        );
      }
    }

    this.isInitialized = true;
  }

  /**
   * Returns true if the WAL contains no ledger entries beyond the file header.
   */
  public async isEmpty(): Promise<boolean> {
    if (!this.isInitialized || !this.fileHandle) {
      await this.init();
    }
    const stat = await this.fileHandle!.stat();
    return stat.size <= FILE_MAGIC.length;
  }

  /**
   * Durably appends a LedgerEntry to the WAL file.
   * Serializes writes to guarantee atomicity and thread-safety.
   */
  public async appendBlock(entry: LedgerEntry): Promise<void> {
    const operation = async () => {
      if (!this.isInitialized || !this.fileHandle) {
        await this.init();
      }

      // Canonical JSON serialization
      const jsonStr = canonicalJson(entry);
      const payloadBuf = Buffer.from(jsonStr, "utf8");

      // Compute checksum (first 4 bytes of SHA-256)
      const checksum = createHash("sha256")
        .update(payloadBuf)
        .digest()
        .readUInt32BE(0);

      // Frame layout (12 bytes header):
      // [0..3]: RECORD_MAGIC (0xaa55aa55)
      // [4..7]: length (uint32)
      // [8..11]: checksum (uint32)
      const frameHeader = Buffer.alloc(12);
      frameHeader.writeUInt32BE(RECORD_MAGIC, 0);
      frameHeader.writeUInt32BE(payloadBuf.length, 4);
      frameHeader.writeUInt32BE(checksum, 8);

      const recordBuffer = Buffer.concat([frameHeader, payloadBuf]);

      // Append to end of file
      const stat = await this.fileHandle!.stat();
      await this.fileHandle!.write(recordBuffer, 0, recordBuffer.length, stat.size);

      if (this.syncMode === "fsync") {
        await this.fileHandle!.sync();
      }
    };

    this.appendQueue = this.appendQueue.then(operation, operation);
    return this.appendQueue;
  }

  /**
   * Reads all valid blocks from the WAL file.
   * Auto-detects torn writes and cleanly truncates incomplete trailing writes.
   */
  public async readBlocks(fromSequence: number = 0): Promise<LedgerEntry[]> {
    if (!this.isInitialized) {
      await this.init();
    }

    const blocks: LedgerEntry[] = [];
    const stat = await this.fileHandle!.stat();
    let currentOffset = FILE_MAGIC.length;
    let lastValidOffset = FILE_MAGIC.length;

    while (currentOffset < stat.size) {
      // Check if enough bytes remain for frame header (12 bytes)
      if (currentOffset + 12 > stat.size) {
        // Torn header at EOF - stop and truncate
        break;
      }

      const headerBuf = Buffer.alloc(12);
      const { bytesRead: headerBytes } = await this.fileHandle!.read(
        headerBuf,
        0,
        12,
        currentOffset
      );
      if (headerBytes < 12) break;

      const magic = headerBuf.readUInt32BE(0);
      const length = headerBuf.readUInt32BE(4);
      const expectedChecksum = headerBuf.readUInt32BE(8);

      if (magic !== RECORD_MAGIC) {
        // Corrupted record magic - torn write
        break;
      }

      if (currentOffset + 12 + length > stat.size) {
        // Torn payload at EOF - incomplete block
        break;
      }

      const payloadBuf = Buffer.alloc(length);
      const { bytesRead: payloadBytes } = await this.fileHandle!.read(
        payloadBuf,
        0,
        length,
        currentOffset + 12
      );
      if (payloadBytes < length) break;

      // Verify checksum
      const actualChecksum = createHash("sha256")
        .update(payloadBuf)
        .digest()
        .readUInt32BE(0);

      if (actualChecksum !== expectedChecksum) {
        // Corrupt payload checksum - torn write
        break;
      }

      // Valid frame
      try {
        const entry = JSON.parse(payloadBuf.toString("utf8")) as LedgerEntry;
        if (entry.sequence >= fromSequence) {
          blocks.push(entry);
        }
        currentOffset += 12 + length;
        lastValidOffset = currentOffset;
      } catch {
        // JSON parse error
        break;
      }
    }

    // If there were trailing torn bytes, truncate to last valid offset
    if (lastValidOffset < stat.size) {
      await this.fileHandle!.truncate(lastValidOffset);
      if (this.syncMode === "fsync") {
        await this.fileHandle!.sync();
      }
    }

    return blocks;
  }

  /**
   * Atomically writes a state snapshot to disk using write-then-rename.
   */
  public async writeSnapshot(snapshot: WorldModelSnapshot): Promise<void> {
    if (!this.isInitialized) await this.init();

    const tmpPath = `${this.snapshotPath}.tmp.${Date.now()}`;
    const jsonStr = canonicalJson(snapshot);

    await fs.writeFile(tmpPath, jsonStr, "utf8");
    await fs.rename(tmpPath, this.snapshotPath);
  }

  /**
   * Reads the latest snapshot from disk if present.
   */
  public async readLatestSnapshot(): Promise<WorldModelSnapshot | null> {
    try {
      await fs.access(this.snapshotPath, constants.F_OK);
      const raw = await fs.readFile(this.snapshotPath, "utf8");
      return JSON.parse(raw) as WorldModelSnapshot;
    } catch {
      return null;
    }
  }

  public async flush(): Promise<void> {
    await this.appendQueue;
    if (this.fileHandle && this.syncMode === "fsync") {
      await this.fileHandle.sync();
    }
  }

  public async close(): Promise<void> {
    await this.appendQueue;
    if (this.fileHandle) {
      if (this.syncMode === "fsync") {
        await this.fileHandle.sync();
      }
      await this.fileHandle.close();
      this.fileHandle = null;
    }
    this.isInitialized = false;
  }

  public async clear(): Promise<void> {
    await this.close();
    try {
      await fs.rm(this.walPath, { force: true });
    } catch {}
    try {
      await fs.rm(this.snapshotPath, { force: true });
    } catch {}
  }
}
