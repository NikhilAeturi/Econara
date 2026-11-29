import * as fs from "node:fs/promises";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { IdentitySnapshot, IIdentityStorageAdapter } from "./storage-types";

export interface FileIdentityStorageOptions {
  storageDir: string;
  fileName?: string;
}

/**
 * FileIdentityStorageAdapter
 * 
 * Provides durable JSON file storage for identity snapshots, guaranteeing
 * that actors, roles, and revoked tokens survive node restarts.
 */
export class FileIdentityStorageAdapter implements IIdentityStorageAdapter {
  private static readonly writes = new Map<string, Promise<void>>();
  private readonly storageDir: string;
  private readonly filePath: string;
  private isInitialized = false;

  constructor(options: FileIdentityStorageOptions) {
    this.storageDir = options.storageDir;
    this.filePath = path.resolve(this.storageDir, options.fileName || "identity-snapshot.json");
  }

  public async init(): Promise<void> {
    if (this.isInitialized) return;
    await fs.mkdir(this.storageDir, { recursive: true });
    this.isInitialized = true;
  }

  public async saveSnapshot(snapshot: IdentitySnapshot): Promise<void> {
    const data = JSON.stringify(snapshot, null, 2);
    const writes = FileIdentityStorageAdapter.writes;
    const previous = writes.get(this.filePath) ?? Promise.resolve();
    const write = previous.catch(() => {}).then(async () => {
      await this.init();
      const tempPath = this.filePath + ".tmp." + randomUUID();
      try {
        await fs.writeFile(tempPath, data, { mode: 0o600 });
        await fs.rename(tempPath, this.filePath);
      } finally {
        await fs.rm(tempPath, { force: true });
      }
    });
    writes.set(this.filePath, write);
    try { await write; } finally {
      if (writes.get(this.filePath) === write) writes.delete(this.filePath);
    }
  }

  public async loadSnapshot(): Promise<IdentitySnapshot | null> {
    await this.init();
    try {
      const data = await fs.readFile(this.filePath, "utf8");
      return JSON.parse(data) as IdentitySnapshot;
    } catch (err: any) {
      if (err.code === "ENOENT") {
        return null;
      }
      throw err;
    }
  }

  public async close(): Promise<void> {
    await FileIdentityStorageAdapter.writes.get(this.filePath);
  }
}
