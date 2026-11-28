import * as fs from "node:fs/promises";
import * as path from "node:path";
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
  private readonly storageDir: string;
  private readonly filePath: string;
  private isInitialized = false;

  constructor(options: FileIdentityStorageOptions) {
    this.storageDir = options.storageDir;
    this.filePath = path.join(this.storageDir, options.fileName || "identity-snapshot.json");
  }

  public async init(): Promise<void> {
    if (this.isInitialized) return;
    await fs.mkdir(this.storageDir, { recursive: true });
    this.isInitialized = true;
  }

  public async saveSnapshot(snapshot: IdentitySnapshot): Promise<void> {
    await fs.mkdir(this.storageDir, { recursive: true });
    const data = JSON.stringify(snapshot, null, 2);
    const tempPath = `${this.filePath}.tmp.${Date.now()}.${Math.random().toString(36).slice(2)}`;
    try {
      await fs.writeFile(tempPath, data, "utf8");
      await fs.rename(tempPath, this.filePath);
    } catch {
      await fs.writeFile(this.filePath, data, "utf8");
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
    // No persistent handles held open
  }
}
