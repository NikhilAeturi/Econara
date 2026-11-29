import { promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { GENESIS_PREVIOUS_HASH, type LedgerEntry } from "../../crypto/ledger";
import { canonicalJson } from "../../crypto/hasher";
import type { WorldModelSnapshot } from "../world-model";
import type { IStorageAdapter, FileWALStorageOptions } from "./types";
import { acquireStorageWriter } from "./writer";

const FILE_MAGIC = Buffer.from("ECONWAL1");
const RECORD_MAGIC = 0xaa55aa55;
const HEADER_BYTES = 12;

type Tip = { end: number; sequence: number; hash: string };

function checksum(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest().readUInt32BE(0);
}

function encodeFrame(entry: LedgerEntry) {
  const payload = Buffer.from(canonicalJson(entry));
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32BE(RECORD_MAGIC);
  header.writeUInt32BE(payload.length, 4);
  header.writeUInt32BE(checksum(payload), 8);
  return Buffer.concat([header, payload]);
}

async function writeExact(handle: FileHandle, buffer: Buffer, position: number) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset, position + offset);
    if (!bytesWritten) throw new Error("Unable to write the complete WAL frame.");
    offset += bytesWritten;
  }
}

async function readExact(handle: FileHandle, buffer: Buffer, position: number) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, position + offset);
    if (!bytesRead) throw new Error("The WAL changed while being read.");
    offset += bytesRead;
  }
}

async function syncDirectory(directory: string) {
  const handle = await fs.open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export class FileWALStorageAdapter implements IStorageAdapter {
  private readonly storageDir: string;
  private readonly walPath: string;
  private readonly snapshotPath: string;
  private readonly replacementPath: string;
  private readonly syncMode: "fsync" | "async";

  private handle?: FileHandle;
  private owner?: ReturnType<typeof acquireStorageWriter>;
  private queue: Promise<void> = Promise.resolve();
  private tip?: Tip;

  constructor(options: FileWALStorageOptions) {
    this.storageDir = path.resolve(options.storageDir);
    this.walPath = path.join(this.storageDir, options.walFileName || "ledger.wal");
    this.replacementPath = `${this.walPath}.next-redaction`;
    this.snapshotPath = path.join(this.storageDir, options.snapshotFileName || "snapshot.latest.json");
    this.syncMode = options.syncMode ?? "fsync";
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  private async open(): Promise<FileHandle> {
    if (this.handle) return this.handle;
    await fs.mkdir(this.storageDir, { recursive: true, mode: 0o700 });
    const owner = acquireStorageWriter(`${this.walPath}.owner`);
    let handle: FileHandle | undefined;
    try {
      try {
        handle = await fs.open(this.walPath, "r+");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        handle = await fs.open(this.walPath, "wx+", 0o600);
        await handle.writeFile(FILE_MAGIC);
        if (this.syncMode === "fsync") {
          await handle.sync();
          await syncDirectory(this.storageDir);
        }
      }

      const header = Buffer.alloc(FILE_MAGIC.length);
      await readExact(handle, header, 0);
      if (!header.equals(FILE_MAGIC)) throw new Error("The WAL file header is invalid.");
      await fs.rm(this.replacementPath, { force: true });
      this.owner = owner;
      return this.handle = handle;
    } catch (error) {
      try {
        await handle?.close();
      } finally {
        owner.close();
      }
      throw error;
    }
  }

  public init(): Promise<void> {
    return this.serialize(async () => { await this.open(); });
  }

  public isEmpty(): Promise<boolean> {
    return this.serialize(async () => (await (await this.open()).stat()).size === FILE_MAGIC.length);
  }

  public appendBlock(entry: LedgerEntry): Promise<void> {
    return this.serialize(async () => {
      const handle = await this.open();
      if (!this.tip) await this.readFrames(handle, Infinity);
      const tip = this.tip!;
      if (entry.sequence !== tip.sequence + 1 || entry.previousHash !== tip.hash) {
        throw new Error("The WAL append would break the ledger chain.");
      }

      const frame = encodeFrame(entry);

      // Force a scan before another write if this append ends with a partial frame.
      this.tip = undefined;
      await writeExact(handle, frame, tip.end);
      if (this.syncMode === "fsync") await handle.sync();
      this.tip = { end: tip.end + frame.length, sequence: entry.sequence, hash: entry.hash };
    });
  }

  public readBlocks(fromSequence = 0): Promise<LedgerEntry[]> {
    return this.serialize(async () => this.readFrames(await this.open(), fromSequence));
  }

  public replaceBlocks(expectedHeadHash: string, blocks: readonly LedgerEntry[]): Promise<void> {
    return this.serialize(async () => {
      const active = await this.open();
      if (!this.tip) await this.readFrames(active, Infinity);
      const tip = this.tip!;
      const last = blocks.at(-1);
      if (tip.hash !== expectedHeadHash || blocks.length !== tip.sequence + 2 ||
          last?.previousHash !== expectedHeadHash || last.sequence !== tip.sequence + 1) {
        throw new Error("The ledger head changed before redaction.");
      }

      const replacement = await fs.open(this.replacementPath, "wx+", 0o600);
      try {
        await writeExact(replacement, FILE_MAGIC, 0);
        let end = FILE_MAGIC.length;
        for (const block of blocks) {
          const frame = encodeFrame(block);
          await writeExact(replacement, frame, end);
          end += frame.length;
        }
        await replacement.sync();
        await fs.rename(this.replacementPath, this.walPath);
        this.handle = replacement;
        this.tip = { end, sequence: last.sequence, hash: last.hash };
        try {
          await syncDirectory(this.storageDir);
        } finally {
          await active.close();
        }
      } finally {
        if (this.handle !== replacement) {
          try {
            await replacement.close();
          } finally {
            await fs.rm(this.replacementPath, { force: true });
          }
        }
      }
    });
  }

  private async readFrames(handle: FileHandle, fromSequence: number): Promise<LedgerEntry[]> {
    this.tip = undefined;
    const { size } = await handle.stat();
    const blocks: LedgerEntry[] = [];
    const header = Buffer.alloc(HEADER_BYTES);
    const tip: Tip = { end: FILE_MAGIC.length, sequence: -1, hash: GENESIS_PREVIOUS_HASH };

    while (size - tip.end >= HEADER_BYTES) {
      await readExact(handle, header, tip.end);
      const length = header.readUInt32BE(4);
      if (header.readUInt32BE(0) !== RECORD_MAGIC || !length) {
        throw new Error(`Invalid WAL record header at offset ${tip.end}.`);
      }
      const end = tip.end + HEADER_BYTES + length;
      if (end > size) break;

      const payload = Buffer.allocUnsafe(length);
      await readExact(handle, payload, tip.end + HEADER_BYTES);
      if (checksum(payload) !== header.readUInt32BE(8)) {
        throw new Error(`Invalid WAL record checksum at offset ${tip.end}.`);
      }
      const entry = JSON.parse(payload.toString("utf8")) as LedgerEntry;
      if (entry?.sequence !== tip.sequence + 1 || entry.previousHash !== tip.hash ||
          typeof entry.hash !== "string" || !/^[a-f0-9]{64}$/.test(entry.hash)) {
        throw new Error(`Invalid WAL ledger link at offset ${tip.end}.`);
      }
      if (entry.sequence >= fromSequence) blocks.push(entry);
      tip.end = end;
      tip.sequence = entry.sequence;
      tip.hash = entry.hash;
    }

    // A partial final frame cannot have been acknowledged by a successful append.
    if (tip.end < size) {
      await handle.truncate(tip.end);
      if (this.syncMode === "fsync") await handle.sync();
    }
    this.tip = tip;
    return blocks;
  }

  public writeSnapshot(snapshot: WorldModelSnapshot): Promise<void> {
    return this.serialize(async () => {
      await this.open();
      const temporary = `${this.snapshotPath}.tmp.${randomUUID()}`;
      try {
        const file = await fs.open(temporary, "wx", 0o600);
        try {
          await file.writeFile(canonicalJson(snapshot));
          if (this.syncMode === "fsync") await file.sync();
        } finally {
          await file.close();
        }
        await fs.rename(temporary, this.snapshotPath);
        if (this.syncMode === "fsync") await syncDirectory(this.storageDir);
      } finally {
        await fs.rm(temporary, { force: true });
      }
    });
  }

  public readLatestSnapshot(): Promise<WorldModelSnapshot | null> {
    return this.serialize(async () => {
      try {
        return JSON.parse(await fs.readFile(this.snapshotPath, "utf8")) as WorldModelSnapshot;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        return null;
      }
    });
  }

  public flush(): Promise<void> {
    return this.serialize(async () => {
      if (this.syncMode === "fsync") await this.handle?.sync();
    });
  }

  private async closeHandle() {
    const { handle, owner } = this;
    this.handle = undefined;
    this.owner = undefined;
    this.tip = undefined;
    try {
      await handle?.close();
    } finally {
      owner?.close();
    }
  }

  public close(): Promise<void> {
    return this.serialize(() => this.closeHandle());
  }

  public clear(): Promise<void> {
    return this.serialize(async () => {
      await this.open();
      try {
        await fs.rm(this.walPath, { force: true });
        await fs.rm(this.snapshotPath, { force: true });
      } finally {
        await this.closeHandle();
      }
    });
  }
}
