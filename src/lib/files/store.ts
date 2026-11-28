import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { canonicalJson } from "../crypto/hasher";
import {
  FileConflictError,
  FilePathTraversalError,
  FileValidationError,
  StorageProviderError,
} from "./errors";
import {
  COMPANY_ID_PATTERN,
  DeploymentRecord,
  DeploymentRecordSchema,
  EnterpriseGraphLink,
  EnterpriseGraphLinkSchema,
  FileFolder,
  FileFolderSchema,
  FileNode,
  FileNodeSchema,
  FileOperationAudit,
  FileOperationAuditSchema,
  FileShareGrant,
  FileShareGrantSchema,
  FileVersion,
  FileVersionSchema,
  StorageSource,
  StorageSourceSchema,
} from "./types";

const FILE_MAGIC = Buffer.from("ECONFWAL"); // 8 bytes
const RECORD_MAGIC = 0xaa55aa55; // 4 bytes uint32BE

export function resolveFilesDataDir(explicitBaseDir?: string): string {
  if (explicitBaseDir && explicitBaseDir.trim()) {
    return path.resolve(explicitBaseDir.trim());
  }

  const filesDataDir = process.env.ECONARA_FILES_DATA_DIR?.trim();
  if (filesDataDir) {
    return path.resolve(filesDataDir);
  }

  const dataDir = process.env.ECONARA_DATA_DIR?.trim();
  if (dataDir) {
    return path.resolve(dataDir, "files");
  }

  const storageDir = process.env.ECONARA_STORAGE_DIR?.trim();
  if (storageDir) {
    return path.resolve(storageDir, "files");
  }

  const runtimeStorageDir = process.env.ECONARA_RUNTIME_STORAGE_DIR?.trim();
  if (runtimeStorageDir) {
    return path.resolve(runtimeStorageDir, "files");
  }

  const legacyFilesDir = process.env.ECONARA_FILES_DIR?.trim();
  if (legacyFilesDir) {
    return path.resolve(legacyFilesDir);
  }

  return path.resolve(process.cwd(), ".econara-data", "files");
}

function assertSafeCompanyId(companyId: string): void {
  if (!companyId || typeof companyId !== "string") {
    throw new FileValidationError("companyId must be a non-empty string", { companyId });
  }
  if (
    companyId.includes("\0") ||
    companyId.includes("\\") ||
    companyId.includes("/") ||
    companyId.includes("..") ||
    companyId === "."
  ) {
    throw new FilePathTraversalError("Illegal path traversal characters in companyId", {
      companyId,
    });
  }
  if (!COMPANY_ID_PATTERN.test(companyId)) {
    throw new FileValidationError(
      "companyId must contain only alphanumeric characters, dashes, or underscores",
      { companyId }
    );
  }
}

export interface FileControlPlaneSnapshot {
  version: 1;
  companyId: string;
  lastWalSequence: number;
  updatedAt: string;
  files: FileNode[];
  folders: FileFolder[];
  versions: FileVersion[];
  shares: FileShareGrant[];
  sources: StorageSource[];
  deployments: DeploymentRecord[];
  graphLinks: EnterpriseGraphLink[];
  audits: FileOperationAudit[];
}

export type FileWalRecord =
  | { seq: number; op: "PUT_FILE"; file: FileNode }
  | { seq: number; op: "DELETE_FILE_HARD"; fileId: string }
  | { seq: number; op: "PUT_FOLDER"; folder: FileFolder }
  | { seq: number; op: "DELETE_FOLDER_HARD"; folderId: string }
  | { seq: number; op: "APPEND_VERSION"; version: FileVersion }
  | { seq: number; op: "PUT_SHARE"; share: FileShareGrant }
  | { seq: number; op: "PUT_SOURCE"; source: StorageSource }
  | { seq: number; op: "PUT_DEPLOYMENT"; deployment: DeploymentRecord }
  | { seq: number; op: "PUT_GRAPH_LINK"; link: EnterpriseGraphLink }
  | { seq: number; op: "DELETE_GRAPH_LINK"; linkId: string }
  | { seq: number; op: "APPEND_AUDIT"; audit: FileOperationAudit };

export interface FileControlPlaneStoreOptions {
  baseDir?: string;
  compactionInterval?: number;
  maxAudits?: number;
}

function cloneFrozen<T>(value: T): T {
  return Object.freeze(JSON.parse(JSON.stringify(value)));
}

/**
 * Durable per-company partitioned control-plane store.
 *
 * Disk layout: `<realpath(baseDir)>/control-plane/<companyId>/{files.wal, snapshot.json}`
 * - Lazy disk initialization: constructor performs zero fs writes.
 * - Binary-framed append-only WAL with SHA-256 prefix verification and torn-write truncation.
 * - Atomic temp + fsync + rename snapshots with periodic compaction.
 * - Deterministic secondary indexes rebuilt on load and updated atomically on mutation.
 */
export class FileControlPlaneStore {
  public readonly companyId: string;
  private rawBaseDir: string;
  private readonly compactionInterval: number;
  private readonly maxAudits: number;

  private realControlDirPromise: Promise<string> | null = null;
  private walHandle: fsp.FileHandle | null = null;
  private walInitialized = false;
  private loadPromise: Promise<number> | null = null;
  private hasLoaded = false;
  private writeQueue: Promise<void> = Promise.resolve();
  private seqCounter = 0;
  private pendingSinceCompaction = 0;
  private dirty = false;

  // Primary maps
  public readonly files = new Map<string, FileNode>();
  public readonly folders = new Map<string, FileFolder>();
  public readonly shares = new Map<string, FileShareGrant>();
  public readonly sources = new Map<string, StorageSource>();
  public readonly deployments = new Map<string, DeploymentRecord>();
  public readonly graphLinks = new Map<string, EnterpriseGraphLink>();
  public readonly audits: FileOperationAudit[] = [];

  // Secondary indexes
  public readonly versionsByFileId = new Map<string, FileVersion[]>();
  public readonly filesByFolderId = new Map<string | null, Set<string>>();
  public readonly foldersByParentId = new Map<string | null, Set<string>>();
  public readonly sharesByFileId = new Map<string, Set<string>>();
  public readonly sharesByGranteeActorId = new Map<string, Set<string>>();
  public readonly graphLinksByFileId = new Map<string, Set<string>>();
  public readonly filesByObjectHash = new Map<string, Set<string>>();

  constructor(companyId: string, options: FileControlPlaneStoreOptions = {}) {
    assertSafeCompanyId(companyId);
    this.companyId = companyId;
    this.rawBaseDir = resolveFilesDataDir(options.baseDir);
    this.compactionInterval = Math.max(5, options.compactionInterval ?? 50);
    this.maxAudits = Math.max(100, options.maxAudits ?? 5000);
  }

  public getBaseDir(): string {
    return this.rawBaseDir;
  }

  public getControlDirSync(): string {
    return path.join(this.rawBaseDir, "control-plane", this.companyId);
  }

  private async assertNotSymlinkIfExists(targetPath: string): Promise<fs.Stats | null> {
    try {
      const st = await fsp.lstat(targetPath);
      if (st.isSymbolicLink()) {
        throw new FilePathTraversalError(
          "Symlink detected inside file control-plane storage directory; refusing access",
          { targetPath }
        );
      }
      return st;
    } catch (err: any) {
      if (err && err.code === "ENOENT") {
        return null;
      }
      throw err;
    }
  }

  private async resolveControlDir(createIfMissing: boolean): Promise<string> {
    if (createIfMissing && this.realControlDirPromise) {
      return this.realControlDirPromise;
    }

    const resolveFn = async (): Promise<string> => {
      if (createIfMissing) {
        await fsp.mkdir(this.rawBaseDir, { recursive: true });
      }
      const baseSt = await this.assertNotSymlinkIfExists(this.rawBaseDir);
      if (!baseSt) {
        return path.join(this.rawBaseDir, "control-plane", this.companyId);
      }
      const realBase = await fsp.realpath(this.rawBaseDir);
      const cpRoot = path.join(realBase, "control-plane");
      const companyDir = path.join(cpRoot, this.companyId);

      if (createIfMissing) {
        await fsp.mkdir(cpRoot, { recursive: true });
        await this.assertNotSymlinkIfExists(cpRoot);
        await fsp.mkdir(companyDir, { recursive: true });
      }

      const cpSt = await this.assertNotSymlinkIfExists(cpRoot);
      if (cpSt && !cpSt.isDirectory()) {
        throw new StorageProviderError("Control-plane root path is not a directory", { cpRoot });
      }

      const dirSt = await this.assertNotSymlinkIfExists(companyDir);
      if (!dirSt) {
        return companyDir;
      }
      if (!dirSt.isDirectory()) {
        throw new StorageProviderError("Company control-plane path is not a directory", {
          companyDir,
        });
      }

      const realCompanyDir = await fsp.realpath(companyDir);
      if (!realCompanyDir.startsWith(cpRoot + path.sep)) {
        throw new FilePathTraversalError(
          "Company control-plane directory escapes base root",
          { companyId: this.companyId }
        );
      }
      return realCompanyDir;
    };

    if (!createIfMissing) {
      return resolveFn();
    }

    this.realControlDirPromise = resolveFn().catch((err) => {
      this.realControlDirPromise = null;
      throw err;
    });
    return this.realControlDirPromise;
  }

  private async ensureWalOpen(): Promise<{ dir: string; walPath: string; snapshotPath: string }> {
    const dir = await this.resolveControlDir(true);
    const walPath = path.join(dir, "files.wal");
    const snapshotPath = path.join(dir, "snapshot.json");

    if (!this.walInitialized || !this.walHandle) {
      let exists = false;
      try {
        await fsp.access(walPath, fs.constants.F_OK);
        exists = true;
      } catch {
        exists = false;
      }

      if (!exists) {
        this.walHandle = await fsp.open(walPath, "w+");
        await this.walHandle.write(FILE_MAGIC);
        await this.walHandle.sync();
      } else {
        this.walHandle = await fsp.open(walPath, "r+");
        const stat = await this.walHandle.stat();
        if (stat.size === 0) {
          await this.walHandle.write(FILE_MAGIC, 0, FILE_MAGIC.length, 0);
          await this.walHandle.sync();
        } else {
          const magicBuf = Buffer.alloc(FILE_MAGIC.length);
          const { bytesRead } = await this.walHandle.read(magicBuf, 0, FILE_MAGIC.length, 0);
          if (bytesRead < FILE_MAGIC.length || !magicBuf.equals(FILE_MAGIC)) {
            throw new StorageProviderError(
              `Corrupt or invalid file control-plane WAL magic header in "${walPath}"`,
              { companyId: this.companyId }
            );
          }
        }
      }
      this.walInitialized = true;
    }

    return { dir, walPath, snapshotPath };
  }

  // ── Secondary Index Helpers ──

  private addToSetMap<K>(map: Map<K, Set<string>>, key: K, value: string): void {
    let set = map.get(key);
    if (!set) {
      set = new Set<string>();
      map.set(key, set);
    }
    set.add(value);
  }

  private removeFromSetMap<K>(map: Map<K, Set<string>>, key: K, value: string): void {
    const set = map.get(key);
    if (!set) return;
    set.delete(value);
    if (set.size === 0) {
      map.delete(key);
    }
  }

  private indexFile(next: FileNode, prev?: FileNode): void {
    if (prev) {
      this.removeFromSetMap(this.filesByFolderId, prev.parentFolderId, prev.id);
      if (prev.providerRef.objectHash) {
        this.removeFromSetMap(this.filesByObjectHash, prev.providerRef.objectHash, prev.id);
      }
    }
    this.files.set(next.id, next);
    this.addToSetMap(this.filesByFolderId, next.parentFolderId, next.id);
    if (next.providerRef.objectHash) {
      this.addToSetMap(this.filesByObjectHash, next.providerRef.objectHash, next.id);
    }
  }

  private unindexFile(fileId: string): void {
    const prev = this.files.get(fileId);
    if (prev) {
      this.removeFromSetMap(this.filesByFolderId, prev.parentFolderId, fileId);
      if (prev.providerRef.objectHash) {
        this.removeFromSetMap(this.filesByObjectHash, prev.providerRef.objectHash, fileId);
      }
    }
    this.files.delete(fileId);
    this.versionsByFileId.delete(fileId);

    const shareIds = this.sharesByFileId.get(fileId);
    if (shareIds) {
      for (const sid of Array.from(shareIds)) {
        const grant = this.shares.get(sid);
        if (grant?.granteeActorId) {
          this.removeFromSetMap(this.sharesByGranteeActorId, grant.granteeActorId, sid);
        }
        this.shares.delete(sid);
      }
      this.sharesByFileId.delete(fileId);
    }

    const linkIds = this.graphLinksByFileId.get(fileId);
    if (linkIds) {
      for (const lid of Array.from(linkIds)) {
        this.graphLinks.delete(lid);
      }
      this.graphLinksByFileId.delete(fileId);
    }
  }

  private indexFolder(next: FileFolder, prev?: FileFolder): void {
    if (prev) {
      this.removeFromSetMap(this.foldersByParentId, prev.parentFolderId, prev.id);
    }
    this.folders.set(next.id, next);
    this.addToSetMap(this.foldersByParentId, next.parentFolderId, next.id);
  }

  private unindexFolder(folderId: string): void {
    const prev = this.folders.get(folderId);
    if (prev) {
      this.removeFromSetMap(this.foldersByParentId, prev.parentFolderId, folderId);
    }
    this.folders.delete(folderId);
  }

  private indexVersion(version: FileVersion): void {
    const list = this.versionsByFileId.get(version.fileId) ?? [];
    const existingIdx = list.findIndex((v) => v.id === version.id || v.version === version.version);
    const updated = list.slice();
    if (existingIdx >= 0) {
      updated[existingIdx] = version;
    } else {
      updated.push(version);
    }
    updated.sort((a, b) => a.version - b.version);
    this.versionsByFileId.set(version.fileId, updated);
  }

  private indexShare(share: FileShareGrant, prev?: FileShareGrant): void {
    if (prev?.granteeActorId) {
      this.removeFromSetMap(this.sharesByGranteeActorId, prev.granteeActorId, prev.id);
    }
    this.shares.set(share.id, share);
    this.addToSetMap(this.sharesByFileId, share.fileId, share.id);
    if (share.granteeActorId) {
      this.addToSetMap(this.sharesByGranteeActorId, share.granteeActorId, share.id);
    }
  }

  private indexGraphLink(link: EnterpriseGraphLink): void {
    this.graphLinks.set(link.id, link);
    this.addToSetMap(this.graphLinksByFileId, link.fileId, link.id);
  }

  private unindexGraphLink(linkId: string): void {
    const prev = this.graphLinks.get(linkId);
    if (prev) {
      this.removeFromSetMap(this.graphLinksByFileId, prev.fileId, linkId);
    }
    this.graphLinks.delete(linkId);
  }

  private indexAudit(audit: FileOperationAudit): void {
    const existingIdx = this.audits.findIndex((a) => a.id === audit.id);
    if (existingIdx >= 0) return;
    this.audits.unshift(audit);
    if (this.audits.length > this.maxAudits) {
      this.audits.length = this.maxAudits;
    }
  }

  public rebuildIndexes(): void {
    this.filesByFolderId.clear();
    this.foldersByParentId.clear();
    this.sharesByFileId.clear();
    this.sharesByGranteeActorId.clear();
    this.graphLinksByFileId.clear();
    this.filesByObjectHash.clear();

    for (const f of this.files.values()) {
      this.addToSetMap(this.filesByFolderId, f.parentFolderId, f.id);
      if (f.providerRef.objectHash) {
        this.addToSetMap(this.filesByObjectHash, f.providerRef.objectHash, f.id);
      }
    }
    for (const folder of this.folders.values()) {
      this.addToSetMap(this.foldersByParentId, folder.parentFolderId, folder.id);
    }
    for (const [fid, list] of this.versionsByFileId.entries()) {
      list.sort((a, b) => a.version - b.version);
      this.versionsByFileId.set(fid, list);
    }
    for (const share of this.shares.values()) {
      this.addToSetMap(this.sharesByFileId, share.fileId, share.id);
      if (share.granteeActorId) {
        this.addToSetMap(this.sharesByGranteeActorId, share.granteeActorId, share.id);
      }
    }
    for (const link of this.graphLinks.values()) {
      this.addToSetMap(this.graphLinksByFileId, link.fileId, link.id);
    }
  }

  public isObjectHashReferenced(objectHash: string): boolean {
    const byFile = this.filesByObjectHash.get(objectHash);
    if (byFile && byFile.size > 0) return true;
    for (const versions of this.versionsByFileId.values()) {
      if (versions.some((v) => v.contentSha256 === objectHash)) {
        return true;
      }
    }
    for (const dep of this.deployments.values()) {
      if (dep.pinnedContentSha256 === objectHash) {
        return true;
      }
    }
    return false;
  }

  // ── WAL Framing & Persistence ──

  private applyWalRecordToMemory(record: FileWalRecord): void {
    switch (record.op) {
      case "PUT_FILE": {
        const parsed = FileNodeSchema.parse(record.file);
        if (parsed.companyId !== this.companyId) {
          throw new FileValidationError("WAL PUT_FILE companyId mismatch");
        }
        this.indexFile(cloneFrozen(parsed), this.files.get(parsed.id));
        break;
      }
      case "DELETE_FILE_HARD": {
        this.unindexFile(record.fileId);
        break;
      }
      case "PUT_FOLDER": {
        const parsed = FileFolderSchema.parse(record.folder);
        if (parsed.companyId !== this.companyId) {
          throw new FileValidationError("WAL PUT_FOLDER companyId mismatch");
        }
        this.indexFolder(cloneFrozen(parsed), this.folders.get(parsed.id));
        break;
      }
      case "DELETE_FOLDER_HARD": {
        this.unindexFolder(record.folderId);
        break;
      }
      case "APPEND_VERSION": {
        const parsed = FileVersionSchema.parse(record.version);
        if (parsed.companyId !== this.companyId) {
          throw new FileValidationError("WAL APPEND_VERSION companyId mismatch");
        }
        this.indexVersion(cloneFrozen(parsed));
        break;
      }
      case "PUT_SHARE": {
        const parsed = FileShareGrantSchema.parse(record.share);
        if (parsed.companyId !== this.companyId) {
          throw new FileValidationError("WAL PUT_SHARE companyId mismatch");
        }
        this.indexShare(cloneFrozen(parsed), this.shares.get(parsed.id));
        break;
      }
      case "PUT_SOURCE": {
        const parsed = StorageSourceSchema.parse(record.source);
        if (parsed.companyId !== this.companyId) {
          throw new FileValidationError("WAL PUT_SOURCE companyId mismatch");
        }
        this.sources.set(parsed.id, cloneFrozen(parsed));
        break;
      }
      case "PUT_DEPLOYMENT": {
        const parsed = DeploymentRecordSchema.parse(record.deployment);
        if (parsed.companyId !== this.companyId) {
          throw new FileValidationError("WAL PUT_DEPLOYMENT companyId mismatch");
        }
        this.deployments.set(parsed.id, cloneFrozen(parsed));
        break;
      }
      case "PUT_GRAPH_LINK": {
        const parsed = EnterpriseGraphLinkSchema.parse(record.link);
        if (parsed.companyId !== this.companyId) {
          throw new FileValidationError("WAL PUT_GRAPH_LINK companyId mismatch");
        }
        this.indexGraphLink(cloneFrozen(parsed));
        break;
      }
      case "DELETE_GRAPH_LINK": {
        this.unindexGraphLink(record.linkId);
        break;
      }
      case "APPEND_AUDIT": {
        const parsed = FileOperationAuditSchema.parse(record.audit);
        if (parsed.companyId !== this.companyId) {
          throw new FileValidationError("WAL APPEND_AUDIT companyId mismatch");
        }
        this.indexAudit(cloneFrozen(parsed));
        break;
      }
    }
  }

  private async appendWalRecordOnDisk(recordWithoutSeq: any): Promise<void> {
    if (!this.hasLoaded) {
      if (this.loadPromise) {
        await this.loadPromise;
      } else {
        this.loadPromise = this.loadInternal(false).catch((err) => {
          this.loadPromise = null;
          throw err;
        });
        await this.loadPromise;
      }
      // Ensure pre-load delete tombstones remain unindexed after lazy load
      if (recordWithoutSeq.op === "DELETE_FILE_HARD") {
        this.unindexFile(recordWithoutSeq.fileId);
      } else if (recordWithoutSeq.op === "DELETE_FOLDER_HARD") {
        this.unindexFolder(recordWithoutSeq.folderId);
      } else if (recordWithoutSeq.op === "DELETE_GRAPH_LINK") {
        this.unindexGraphLink(recordWithoutSeq.linkId);
      }
    }

    const seq = ++this.seqCounter;
    const record: FileWalRecord = { ...recordWithoutSeq, seq };

    const { walPath } = await this.ensureWalOpen();
    if (!this.walHandle) {
      throw new StorageProviderError("File control-plane WAL handle is not open", { walPath });
    }

    const jsonStr = canonicalJson(record);
    const payloadBuf = Buffer.from(jsonStr, "utf8");
    const checksum = createHash("sha256").update(payloadBuf).digest().readUInt32BE(0);

    const headerBuf = Buffer.alloc(12);
    headerBuf.writeUInt32BE(RECORD_MAGIC, 0);
    headerBuf.writeUInt32BE(payloadBuf.length, 4);
    headerBuf.writeUInt32BE(checksum, 8);

    const frame = Buffer.concat([headerBuf, payloadBuf]);
    const stat = await this.walHandle.stat();
    await this.walHandle.write(frame, 0, frame.length, stat.size);
    await this.walHandle.sync();

    this.pendingSinceCompaction++;
    this.dirty = true;
    if (this.pendingSinceCompaction >= this.compactionInterval) {
      await this.writeSnapshotInternal(true);
    }
  }

  private enqueueWalRecord(recordWithoutSeq: any): Promise<void> {
    const op = () => this.appendWalRecordOnDisk(recordWithoutSeq);
    this.writeQueue = this.writeQueue.then(op, op);
    return this.writeQueue;
  }

  // ── Synchronous-Friendly Validated Mutations + Durable WAL Queue ──

  public putFile(file: FileNode): Promise<void> {
    const parsed = FileNodeSchema.safeParse(file);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid FileNode: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }
    if (parsed.data.companyId !== this.companyId) {
      throw new FileValidationError("FileNode companyId mismatch");
    }
    const frozen = cloneFrozen(parsed.data);
    this.indexFile(frozen, this.files.get(frozen.id));
    return this.enqueueWalRecord({ op: "PUT_FILE", file: frozen });
  }

  public deleteFileHard(fileId: string): Promise<void> {
    this.unindexFile(fileId);
    return this.enqueueWalRecord({ op: "DELETE_FILE_HARD", fileId });
  }

  public putFolder(folder: FileFolder): Promise<void> {
    const parsed = FileFolderSchema.safeParse(folder);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid FileFolder: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }
    if (parsed.data.companyId !== this.companyId) {
      throw new FileValidationError("FileFolder companyId mismatch");
    }
    const frozen = cloneFrozen(parsed.data);
    this.indexFolder(frozen, this.folders.get(frozen.id));
    return this.enqueueWalRecord({ op: "PUT_FOLDER", folder: frozen });
  }

  public deleteFolderHard(folderId: string): Promise<void> {
    this.unindexFolder(folderId);
    return this.enqueueWalRecord({ op: "DELETE_FOLDER_HARD", folderId });
  }

  public appendVersion(version: FileVersion): Promise<void> {
    const parsed = FileVersionSchema.safeParse(version);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid FileVersion: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }
    if (parsed.data.companyId !== this.companyId) {
      throw new FileValidationError("FileVersion companyId mismatch");
    }
    const frozen = cloneFrozen(parsed.data);
    this.indexVersion(frozen);
    return this.enqueueWalRecord({ op: "APPEND_VERSION", version: frozen });
  }

  public putShare(share: FileShareGrant): Promise<void> {
    const parsed = FileShareGrantSchema.safeParse(share);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid FileShareGrant: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }
    if (parsed.data.companyId !== this.companyId) {
      throw new FileValidationError("FileShareGrant companyId mismatch");
    }
    const frozen = cloneFrozen(parsed.data);
    this.indexShare(frozen, this.shares.get(frozen.id));
    return this.enqueueWalRecord({ op: "PUT_SHARE", share: frozen });
  }

  public putSource(source: StorageSource): Promise<void> {
    const parsed = StorageSourceSchema.safeParse(source);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid StorageSource: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }
    if (parsed.data.companyId !== this.companyId) {
      throw new FileValidationError("StorageSource companyId mismatch");
    }
    const frozen = cloneFrozen(parsed.data);
    this.sources.set(frozen.id, frozen);
    return this.enqueueWalRecord({ op: "PUT_SOURCE", source: frozen });
  }

  public putDeployment(deployment: DeploymentRecord): Promise<void> {
    const parsed = DeploymentRecordSchema.safeParse(deployment);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid DeploymentRecord: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }
    if (parsed.data.companyId !== this.companyId) {
      throw new FileValidationError("DeploymentRecord companyId mismatch");
    }
    const frozen = cloneFrozen(parsed.data);
    this.deployments.set(frozen.id, frozen);
    return this.enqueueWalRecord({ op: "PUT_DEPLOYMENT", deployment: frozen });
  }

  public putGraphLink(link: EnterpriseGraphLink): Promise<void> {
    const parsed = EnterpriseGraphLinkSchema.safeParse(link);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid EnterpriseGraphLink: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }
    if (parsed.data.companyId !== this.companyId) {
      throw new FileValidationError("EnterpriseGraphLink companyId mismatch");
    }
    const frozen = cloneFrozen(parsed.data);
    this.indexGraphLink(frozen);
    return this.enqueueWalRecord({ op: "PUT_GRAPH_LINK", link: frozen });
  }

  public deleteGraphLink(linkId: string): Promise<void> {
    this.unindexGraphLink(linkId);
    return this.enqueueWalRecord({ op: "DELETE_GRAPH_LINK", linkId });
  }

  public appendAudit(audit: FileOperationAudit): Promise<void> {
    const parsed = FileOperationAuditSchema.safeParse(audit);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid FileOperationAudit: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }
    if (parsed.data.companyId !== this.companyId) {
      throw new FileValidationError("FileOperationAudit companyId mismatch");
    }
    const frozen = cloneFrozen(parsed.data);
    this.indexAudit(frozen);
    return this.enqueueWalRecord({ op: "APPEND_AUDIT", audit: frozen });
  }

  public async load(): Promise<number> {
    if (this.hasLoaded) {
      return this.files.size + this.folders.size + this.deployments.size;
    }
    if (!this.loadPromise) {
      this.loadPromise = this.loadInternal(true).catch((err) => {
        this.loadPromise = null;
        throw err;
      });
    }
    return this.loadPromise;
  }

  private async loadInternal(clearBeforeLoad: boolean): Promise<number> {
    const dir = await this.resolveControlDir(false);
    const snapshotPath = path.join(dir, "snapshot.json");
    const walPath = path.join(dir, "files.wal");

    const hasSnapshot = fs.existsSync(snapshotPath);
    const hasWal = fs.existsSync(walPath);

    if (!hasSnapshot && !hasWal) {
      this.hasLoaded = true;
      return 0;
    }

    // Preserve any in-memory items created prior to load when called implicitly by write
    const preExistingFiles = clearBeforeLoad ? [] : Array.from(this.files.values());
    const preExistingFolders = clearBeforeLoad ? [] : Array.from(this.folders.values());
    const preExistingVersions = clearBeforeLoad ? [] : Array.from(this.versionsByFileId.values()).flat();
    const preExistingShares = clearBeforeLoad ? [] : Array.from(this.shares.values());
    const preExistingSources = clearBeforeLoad ? [] : Array.from(this.sources.values());
    const preExistingDeployments = clearBeforeLoad ? [] : Array.from(this.deployments.values());
    const preExistingLinks = clearBeforeLoad ? [] : Array.from(this.graphLinks.values());
    const preExistingAudits = clearBeforeLoad ? [] : this.audits.slice();

    if (clearBeforeLoad) {
      this.files.clear();
      this.folders.clear();
      this.versionsByFileId.clear();
      this.shares.clear();
      this.sources.clear();
      this.deployments.clear();
      this.graphLinks.clear();
      this.audits.length = 0;
    }

    let snapshotSeq = 0;

    if (hasSnapshot) {
      const snapSt = await this.assertNotSymlinkIfExists(snapshotPath);
      if (snapSt && !snapSt.isFile()) {
        throw new StorageProviderError("snapshot.json is not a regular file", { snapshotPath });
      }
      const raw = await fsp.readFile(snapshotPath, "utf8");
      const snap = JSON.parse(raw) as FileControlPlaneSnapshot;
      if (!snap || snap.companyId !== this.companyId || snap.version !== 1) {
        throw new StorageProviderError("Invalid or cross-tenant control-plane snapshot", {
          snapshotCompanyId: snap?.companyId,
          expectedCompanyId: this.companyId,
        });
      }
      snapshotSeq = Number.isInteger(snap.lastWalSequence) ? snap.lastWalSequence : 0;

      for (const f of snap.files ?? []) {
        this.indexFile(cloneFrozen(FileNodeSchema.parse(f)));
      }
      for (const folder of snap.folders ?? []) {
        this.indexFolder(cloneFrozen(FileFolderSchema.parse(folder)));
      }
      for (const v of snap.versions ?? []) {
        this.indexVersion(cloneFrozen(FileVersionSchema.parse(v)));
      }
      for (const s of snap.shares ?? []) {
        this.indexShare(cloneFrozen(FileShareGrantSchema.parse(s)));
      }
      for (const src of snap.sources ?? []) {
        const parsed = StorageSourceSchema.parse(src);
        this.sources.set(parsed.id, cloneFrozen(parsed));
      }
      for (const dep of snap.deployments ?? []) {
        const parsed = DeploymentRecordSchema.parse(dep);
        this.deployments.set(parsed.id, cloneFrozen(parsed));
      }
      for (const link of snap.graphLinks ?? []) {
        this.indexGraphLink(cloneFrozen(EnterpriseGraphLinkSchema.parse(link)));
      }
      for (const audit of (snap.audits ?? []).slice().reverse()) {
        this.indexAudit(cloneFrozen(FileOperationAuditSchema.parse(audit)));
      }
    }

    let maxSeq = snapshotSeq;

    if (hasWal) {
      await this.assertNotSymlinkIfExists(walPath);
      const fh = await fsp.open(walPath, "r+");
      try {
        const stat = await fh.stat();
        if (stat.size >= FILE_MAGIC.length) {
          const magicBuf = Buffer.alloc(FILE_MAGIC.length);
          await fh.read(magicBuf, 0, FILE_MAGIC.length, 0);
          if (!magicBuf.equals(FILE_MAGIC)) {
            throw new StorageProviderError("Corrupt WAL magic header", { walPath });
          }

          let offset = FILE_MAGIC.length;
          let lastValidOffset = FILE_MAGIC.length;

          while (offset < stat.size) {
            if (offset + 12 > stat.size) break;
            const headerBuf = Buffer.alloc(12);
            const { bytesRead } = await fh.read(headerBuf, 0, 12, offset);
            if (bytesRead < 12) break;

            const magic = headerBuf.readUInt32BE(0);
            const length = headerBuf.readUInt32BE(4);
            const expectedChecksum = headerBuf.readUInt32BE(8);

            if (magic !== RECORD_MAGIC || offset + 12 + length > stat.size) {
              break;
            }

            const payloadBuf = Buffer.alloc(length);
            const { bytesRead: payloadRead } = await fh.read(payloadBuf, 0, length, offset + 12);
            if (payloadRead < length) break;

            const actualChecksum = createHash("sha256").update(payloadBuf).digest().readUInt32BE(0);
            if (actualChecksum !== expectedChecksum) {
              break;
            }

            let record: FileWalRecord;
            try {
              record = JSON.parse(payloadBuf.toString("utf8")) as FileWalRecord;
            } catch {
              break;
            }

            if (record.seq > snapshotSeq) {
              this.applyWalRecordToMemory(record);
            }
            if (record.seq > maxSeq) {
              maxSeq = record.seq;
            }

            offset += 12 + length;
            lastValidOffset = offset;
          }

          if (lastValidOffset < stat.size) {
            await fh.truncate(lastValidOffset);
            await fh.sync();
          }
        } else if (stat.size > 0) {
          // Partial file magic header from interrupted creation
          await fh.truncate(0);
          await fh.write(FILE_MAGIC, 0, FILE_MAGIC.length, 0);
          await fh.sync();
        }
      } finally {
        await fh.close();
      }
    }

    if (!clearBeforeLoad) {
      for (const f of preExistingFiles) this.indexFile(f, this.files.get(f.id));
      for (const folder of preExistingFolders) this.indexFolder(folder, this.folders.get(folder.id));
      for (const v of preExistingVersions) this.indexVersion(v);
      for (const s of preExistingShares) this.indexShare(s, this.shares.get(s.id));
      for (const src of preExistingSources) this.sources.set(src.id, src);
      for (const dep of preExistingDeployments) this.deployments.set(dep.id, dep);
      for (const l of preExistingLinks) this.indexGraphLink(l);
      for (const a of preExistingAudits.reverse()) this.indexAudit(a);
    }

    this.seqCounter = Math.max(this.seqCounter, maxSeq);
    this.rebuildIndexes();
    this.hasLoaded = true;
    return this.files.size + this.folders.size + this.deployments.size;
  }

  public buildSnapshot(): FileControlPlaneSnapshot {
    return {
      version: 1,
      companyId: this.companyId,
      lastWalSequence: this.seqCounter,
      updatedAt: new Date().toISOString(),
      files: Array.from(this.files.values()).map((x) => JSON.parse(JSON.stringify(x))),
      folders: Array.from(this.folders.values()).map((x) => JSON.parse(JSON.stringify(x))),
      versions: Array.from(this.versionsByFileId.values())
        .flat()
        .map((x) => JSON.parse(JSON.stringify(x))),
      shares: Array.from(this.shares.values()).map((x) => JSON.parse(JSON.stringify(x))),
      sources: Array.from(this.sources.values()).map((x) => JSON.parse(JSON.stringify(x))),
      deployments: Array.from(this.deployments.values()).map((x) => JSON.parse(JSON.stringify(x))),
      graphLinks: Array.from(this.graphLinks.values()).map((x) => JSON.parse(JSON.stringify(x))),
      audits: this.audits.map((x) => JSON.parse(JSON.stringify(x))),
    };
  }

  private async writeSnapshotInternal(truncateWal: boolean): Promise<void> {
    const dir = await this.resolveControlDir(true);
    const snapshotPath = path.join(dir, "snapshot.json");
    const tmpPath = path.join(dir, `snapshot.json.tmp.${randomUUID()}`);

    const snapshot = this.buildSnapshot();
    const jsonStr = canonicalJson(snapshot);

    const tmpFh = await fsp.open(tmpPath, "w");
    try {
      await tmpFh.writeFile(jsonStr, "utf8");
      await tmpFh.sync();
    } finally {
      await tmpFh.close();
    }

    await fsp.rename(tmpPath, snapshotPath);

    if (truncateWal && this.walHandle) {
      await this.walHandle.truncate(FILE_MAGIC.length);
      await this.walHandle.sync();
    }

    this.pendingSinceCompaction = 0;
    this.dirty = false;
  }

  public async writeSnapshot(): Promise<void> {
    const op = () => this.writeSnapshotInternal(true);
    this.writeQueue = this.writeQueue.then(op, op);
    return this.writeQueue;
  }

  public async flush(): Promise<void> {
    await this.writeQueue;
    if (this.walHandle) {
      await this.walHandle.sync();
    }
  }

  public async close(): Promise<void> {
    await this.writeQueue;
    if (this.dirty) {
      await this.writeSnapshotInternal(true);
    }
    if (this.walHandle) {
      await this.walHandle.sync();
      await this.walHandle.close();
      this.walHandle = null;
    }
    this.walInitialized = false;
  }

  public reconfigureBaseDirSync(nextBaseDir?: string): boolean {
    const resolved = resolveFilesDataDir(nextBaseDir);
    if (resolved === this.rawBaseDir) return true;
    if (this.walInitialized || this.walHandle) {
      return false;
    }
    this.rawBaseDir = resolved;
    this.realControlDirPromise = null;
    this.loadPromise = null;
    this.hasLoaded = false;
    return true;
  }

  public async reconfigureBaseDir(nextBaseDir?: string): Promise<void> {
    const resolved = resolveFilesDataDir(nextBaseDir);
    if (resolved === this.rawBaseDir) return;
    await this.close();
    this.rawBaseDir = resolved;
    this.realControlDirPromise = null;
    this.loadPromise = null;
    this.hasLoaded = false;
  }
}
