import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { createTwoFilesPatch, structuredPatch } from "diff";
import type { AuditComplianceSubstrate } from "../compliance/compliance-engine";
import type { CryptographicLedger } from "../crypto/ledger";
import type { ScopedHierarchyEventBus } from "../hierarchy/event-bus";
import { HierarchyValidationError } from "../hierarchy/errors";
import type { HierarchyEngine } from "../hierarchy/hierarchy-engine";
import { assertNoPathTraversal } from "../hierarchy/state-paths";
import type { IdentityAuthorityEngine } from "../identity/identity-authority-engine";
import type { CapBACAuthorityToken } from "../identity/types";
import type { OCCAlertEngine } from "../multiplayer/occ-alerter";
import type { RuntimeEventBus } from "../runtime/events";
import { assertFootprintDisjoint, StateFootprintTracker } from "../runtime/state-footprint";
import type { DeploymentRegistry, PromoteDeploymentInput } from "./deployments";
import {
  DeploymentPinViolationError,
  ExternalSourceNotImplementedError,
  FileAccessDeniedError,
  FileConflictError,
  FileIntegrityError,
  FileNotFoundError,
  FilePathTraversalError,
  FileRangeError,
  FileTenantIsolationError,
  FileValidationError,
} from "./errors";
import type { AttachGraphLinkInput, EnterpriseGraphLinker, ResolvedGraphTarget } from "./graph-linker";
import {
  FileAccessActorContext,
  FileAccessGuard,
  FileAction,
} from "./permissions";
import {
  ExternalSourceConnectorRegistry,
  ProviderDescriptor,
  RegisterStorageSourceInput,
} from "./providers/external-sources";
import { IsomorphicGitRepoProvider } from "./providers/git-repo-provider";
import { LocalManagedCASProvider } from "./providers/local-cas-provider";
import type { ByteRange, GitFileDiff } from "./providers/spi";
import { FileControlPlaneStore } from "./store";
import {
  COMPANY_ID_PATTERN,
  DeploymentRecord,
  DeploymentTargetEnv,
  EnterpriseGraphLink,
  FileActorType,
  FileCategory,
  FileFolder,
  FileFolderSchema,
  FileNode,
  FileNodeSchema,
  FileOperationAudit,
  FilePermission,
  FileProviderRef,
  FileProvenance,
  FileShareGrant,
  FileShareGrantSchema,
  FileVersion,
  FileVersionSchema,
  HierarchyScope,
  HierarchyScopeSchema,
  OrgViewFilter,
  SHA256_HEX_PATTERN,
  StorageProviderKind,
  StorageSource,
} from "./types";

const PLANNED_PROVIDERS = new Set<StorageProviderKind>([
  "s3_compatible",
  "gcs",
  "azure_blob",
  "external_git",
]);

// Git requires an email field. Actor identity is recorded separately and is not a contact address.
const gitRecorderEmail = "noreply@econara.invalid";

export type FileContentInput =
  | Buffer
  | Uint8Array
  | string
  | ReadableStream<Uint8Array>
  | Readable;

export interface FileServiceOptions {
  companyId: string;
  storageDir?: string;
  store?: FileControlPlaneStore;
  casProvider?: LocalManagedCASProvider;
  gitProvider?: IsomorphicGitRepoProvider;
  sourceRegistry?: ExternalSourceConnectorRegistry;
  graphLinker?: EnterpriseGraphLinker;
  deploymentRegistry?: DeploymentRegistry;
  ledger?: CryptographicLedger;
  eventBus?: RuntimeEventBus;
  scopedEventBus?: ScopedHierarchyEventBus;
  footprintTracker?: StateFootprintTracker;
  occAlerts?: OCCAlertEngine;
  identity?: IdentityAuthorityEngine;
  hierarchy?: HierarchyEngine;
  compliance?: AuditComplianceSubstrate;
  accessGuard?: FileAccessGuard;
  requireAuth?: boolean;
}

export interface CreateFileInput {
  companyId?: string;
  scope: HierarchyScope;
  parentFolderId?: string | null;
  name: string;
  category?: FileCategory;
  mimeType?: string;
  content: FileContentInput;
  expectedSha256?: string;
  ownerActorId: string;
  createdByActorType?: FileActorType;
  provider?: StorageProviderKind;
  sourceId?: string;
  repoId?: string;
  branch?: string;
  repoPath?: string;
  commitMessage?: string;
  isGeneratedOutput?: boolean;
  generatedByDeploymentId?: string;
  generatedByCapability?: string;
  provenance?: FileProvenance;
  actor?: FileAccessActorContext;
}

export interface CreateFolderInput {
  companyId?: string;
  scope: HierarchyScope;
  parentFolderId?: string | null;
  name: string;
  ownerActorId: string;
  createdByActorType?: FileActorType;
  actor?: FileAccessActorContext;
}

export interface UpdateFolderInput {
  name?: string;
  parentFolderId?: string | null;
  actorId?: string;
  actor?: FileAccessActorContext;
  expectedVersion?: number;
}

export interface ListFilesFilter {
  companyId?: string;
  scope?: HierarchyScope;
  view?: OrgViewFilter;
  folderId?: string | null;
  category?: FileCategory;
  provider?: StorageProviderKind;
  search?: string;
  q?: string;
  actorId?: string;
  actor?: FileAccessActorContext;
  includeNestedFolders?: boolean;
  includeDeleted?: boolean;
}

export interface ListFoldersFilter {
  companyId?: string;
  scope?: HierarchyScope;
  parentFolderId?: string | null;
  includeDeleted?: boolean;
  search?: string;
  actor?: FileAccessActorContext;
}

export interface UpdateFileInput {
  companyId?: string;
  name?: string;
  parentFolderId?: string | null;
  targetScope?: HierarchyScope;
  category?: FileCategory;
  content?: FileContentInput;
  expectedSha256?: string;
  mimeType?: string;
  actorId: string;
  actorType?: FileActorType;
  message?: string;
  commitMessage?: string;
  branch?: string;
  expectedVersion?: number;
  actor?: FileAccessActorContext;
}

export interface CopyFileOptions {
  targetFolderId?: string | null;
  targetScope?: HierarchyScope;
  newName?: string;
  actorId: string;
  actor?: FileAccessActorContext;
}

export interface ShareFileInput {
  companyId?: string;
  fileId: string;
  granteeActorId?: string;
  granteeRoleId?: string;
  targetWorkspaceId?: string;
  targetProjectId?: string;
  permissions: FilePermission[];
  grantedByActorId: string;
  expiresAt?: string;
  actor?: FileAccessActorContext;
}

export interface FileStats {
  totalFiles: number;
  totalFolders: number;
  totalSizeBytes: number;
  generatedOutputsCount: number;
  sharedCount: number;
  trashCount: number;
  byCategory: Record<string, number>;
}

export interface ReadFileContentResult {
  file: FileNode;
  stream: ReadableStream<Uint8Array>;
  sizeBytes: number;
  contentLength: number;
  rangeStart: number;
  rangeEnd: number;
  isPartial: boolean;
  contentSha256: string;
  mimeType: string;
  commitOid?: string;
  version?: number;
}

export interface FilePreviewMetadata {
  fileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  category: FileCategory;
  provider: StorageProviderKind;
  version: number;
  contentSha256: string;
  isTextPreviewable: boolean;
  isBinary: boolean;
  lineCount?: number;
  encoding?: "utf-8";
  previewSnippet?: string;
}

export interface FileVersionDiff {
  fileId: string;
  fromVersion?: number;
  toVersion?: number;
  fromCommit?: string;
  toCommit?: string;
  status: "added" | "modified" | "deleted" | "unchanged";
  isBinary: boolean;
  patch: string;
  additions: number;
  deletions: number;
  hunks: GitFileDiff["hunks"];
}

export interface FileDetailResult {
  file: FileNode;
  versions: FileVersion[];
  shares: FileShareGrant[];
  graphLinks: Array<{ link: EnterpriseGraphLink; resolved: ResolvedGraphTarget }>;
  deploymentBindings: DeploymentRecord[];
  audits: FileOperationAudit[];
}

function cloneFrozen<T>(value: T): T {
  return Object.freeze(JSON.parse(JSON.stringify(value)));
}

function sanitizeNodeName(name: string): string {
  if (typeof name !== "string") {
    throw new FilePathTraversalError("File or folder name must be a string");
  }
  if (name.includes("\0") || name.includes("\\") || name.includes("/")) {
    throw new FilePathTraversalError(`Illegal path separator or null byte in name: "${name}"`, {
      name,
    });
  }
  const trimmed = name.trim();
  if (!trimmed) {
    throw new FileValidationError(`Invalid empty file or folder name: "${name}"`, { name });
  }
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) {
    throw new FilePathTraversalError(`Path traversal segment in name: "${name}"`, { name });
  }
  return trimmed;
}

function inferCategoryFromName(name: string, mimeType?: string): FileCategory {
  const lower = name.toLowerCase();
  if (/\.(ts|tsx|js|jsx|py|rs|go|sol|sh|sql|css|html|wasm)$/.test(lower)) return "source_code";
  if (/\.(csv|parquet|jsonl|ndjson|tsv|xlsx)$/.test(lower)) return "dataset";
  if (/\.(onnx|safetensors|pt|pth|gguf|bin)$/.test(lower)) return "model";
  if (/\.(pdf|md|txt|docx|rtf)$/.test(lower)) return "document";
  if (/\.(json|yaml|yml|toml)$/.test(lower)) {
    if (lower.includes("telemetry") || lower.includes("sensor")) return "telemetry";
    if (lower.includes("policy") || lower.includes("capbac") || lower.includes("rule")) return "policy";
    if (lower.includes("contract") || lower.includes("sla")) return "contract";
    return "artifact";
  }
  if (mimeType?.startsWith("text/")) return "document";
  return "other";
}

function isReadableStream(val: unknown): val is ReadableStream<Uint8Array> {
  return (
    typeof val === "object" &&
    val !== null &&
    typeof (val as ReadableStream<Uint8Array>).getReader === "function"
  );
}

function isNodeReadable(val: unknown): val is Readable {
  return (
    typeof val === "object" &&
    val !== null &&
    typeof (val as Readable).pipe === "function" &&
    Symbol.asyncIterator in (val as object)
  );
}

async function contentToBuffer(content: FileContentInput): Promise<Buffer> {
  if (Buffer.isBuffer(content)) return content;
  if (typeof content === "string") return Buffer.from(content, "utf8");
  if (content instanceof Uint8Array) {
    return Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  }
  if (isReadableStream(content)) {
    const reader = content.getReader();
    const chunks: Buffer[] = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      }
      return chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks);
    } finally {
      reader.releaseLock();
    }
  }
  if (isNodeReadable(content)) {
    const chunks: Buffer[] = [];
    for await (const chunk of content) {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : Buffer.from(chunk));
    }
    return chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks);
  }
  throw new FileValidationError(
    "Unsupported content type; expected Buffer, Uint8Array, string, ReadableStream, or Node Readable"
  );
}

function bufferToWebStream(buf: Buffer, chunkSize: number = 64 * 1024): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= buf.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(offset + chunkSize, buf.byteLength);
      controller.enqueue(new Uint8Array(buf.subarray(offset, end)));
      offset = end;
    },
  });
}

function verifyStreamSha256(
  stream: ReadableStream<Uint8Array>,
  expectedSha256: string
): ReadableStream<Uint8Array> {
  const hash = createHash("sha256");
  const expectedLower = expectedSha256.toLowerCase();

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      hash.update(chunk);
      controller.enqueue(chunk);
    },
    flush(controller) {
      const actual = hash.digest("hex");
      if (actual !== expectedLower) {
        controller.error(
          new FileIntegrityError(
            `Content stream SHA-256 verification failed: expected ${expectedLower}, got ${actual}`,
            { expectedHash: expectedLower, actualHash: actual }
          )
        );
      }
    },
  });

  return stream.pipeThrough(transform);
}

function isBinaryBuffer(buf: Buffer): boolean {
  if (buf.length === 0) return false;
  if (buf.includes(0x00)) return true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return false;
  } catch {
    return true;
  }
}

function trimIncompleteTrailingUtf8(buf: Buffer): Buffer {
  if (buf.length === 0) return buf;
  let end = buf.length;
  // Walk back at most 3 UTF-8 continuation bytes (10xxxxxx)
  let cont = 0;
  while (end > 0 && cont < 3 && (buf[end - 1] & 0xc0) === 0x80) {
    end--;
    cont++;
  }
  if (end > 0 && (buf[end - 1] & 0x80) !== 0) {
    const lead = buf[end - 1];
    let expectedLen = 1;
    if ((lead & 0xe0) === 0xc0) expectedLen = 2;
    else if ((lead & 0xf0) === 0xe0) expectedLen = 3;
    else if ((lead & 0xf8) === 0xf0) expectedLen = 4;
    if (cont + 1 < expectedLen) {
      return Buffer.from(buf.subarray(0, end - 1));
    }
  }
  return Buffer.from(buf);
}

/**
 * Unified Enterprise File Control Plane Service (F6, F7, F8, F9).
 *
 * Orchestrates metadata, custom folders, per-file OCC concurrency, CapBAC/RoleGraph/Share
 * security, streaming CAS & Git data planes, immutable deployments, enterprise graph links,
 * runtime events, and durable WAL/snapshot persistence.
 */
export class UnifiedFileService {
  public readonly companyId: string;
  private casProvider?: LocalManagedCASProvider;
  private gitProvider?: IsomorphicGitRepoProvider;
  private readonly sourceRegistry: ExternalSourceConnectorRegistry;
  private readonly graphLinker?: EnterpriseGraphLinker;
  private readonly deploymentRegistry?: DeploymentRegistry;
  private readonly ledger?: CryptographicLedger;
  private readonly eventBus?: RuntimeEventBus;
  private readonly scopedEventBus?: ScopedHierarchyEventBus;
  private readonly footprintTracker?: StateFootprintTracker;
  private occAlerts?: OCCAlertEngine;
  private readonly accessGuard?: FileAccessGuard;
  private readonly requireAuth: boolean;
  private store?: FileControlPlaneStore;

  private files: Map<string, FileNode>;
  private folders: Map<string, FileFolder>;
  private versions: Map<string, FileVersion[]>;
  private shares: Map<string, FileShareGrant>;
  private audits: FileOperationAudit[];

  private readonly fileLocks = new Map<string, Promise<void>>();
  private readonly inFlightFootprints = new Map<
    string,
    { readKeys: string[]; writeKeys: string[] }
  >();

  constructor(options: FileServiceOptions) {
    if (!options?.companyId || !COMPANY_ID_PATTERN.test(options.companyId)) {
      throw new FileValidationError("Invalid companyId for UnifiedFileService", {
        companyId: options?.companyId,
      });
    }

    this.companyId = options.companyId;
    this.casProvider = options.casProvider;
    this.gitProvider = options.gitProvider;
    this.sourceRegistry =
      options.sourceRegistry ??
      new ExternalSourceConnectorRegistry({
        casProvider: options.casProvider,
        gitProvider: options.gitProvider,
      });
    this.graphLinker = options.graphLinker;
    this.deploymentRegistry = options.deploymentRegistry;
    this.ledger = options.ledger;
    this.eventBus = options.eventBus;
    this.scopedEventBus = options.scopedEventBus;
    this.footprintTracker = options.footprintTracker;
    this.occAlerts = options.occAlerts;

    if (options.store) {
      this.store = options.store;
    } else if (options.storageDir) {
      this.store = new FileControlPlaneStore(this.companyId, { baseDir: options.storageDir });
    }

    if (this.store) {
      this.files = this.store.files;
      this.folders = this.store.folders;
      this.versions = this.store.versionsByFileId;
      this.shares = this.store.shares;
      this.audits = this.store.audits;
    } else {
      this.files = new Map<string, FileNode>();
      this.folders = new Map<string, FileFolder>();
      this.versions = new Map<string, FileVersion[]>();
      this.shares = new Map<string, FileShareGrant>();
      this.audits = [];
    }

    if (options.accessGuard) {
      this.accessGuard = options.accessGuard;
    } else if (options.identity) {
      this.accessGuard = new FileAccessGuard({
        companyId: this.companyId,
        identity: options.identity,
        hierarchy: options.hierarchy,
        compliance: options.compliance,
        ledger: options.ledger,
        getSharesForFile: (fileId) => this.listSharesForFileInternal(fileId),
      });
    }

    this.requireAuth =
      options.requireAuth !== undefined
        ? options.requireAuth
        : Boolean(this.accessGuard);

    this.registerDefaultSourcesIfNeeded();
  }

  private registerDefaultSourcesIfNeeded(): void {
    const casId = `src_cas_${this.companyId}`;
    const gitId = `src_git_${this.companyId}`;

    if (this.casProvider && !this.sourceRegistry.getSource(this.companyId, casId)) {
      this.sourceRegistry.registerSource({
        id: casId,
        companyId: this.companyId,
        name: "Econara Managed CAS",
        provider: "managed_cas_local",
        createdByActorId: "system",
      });
    }
    if (this.gitProvider && !this.sourceRegistry.getSource(this.companyId, gitId)) {
      this.sourceRegistry.registerSource({
        id: gitId,
        companyId: this.companyId,
        name: "Econara Managed Git",
        provider: "git_repo",
        createdByActorId: "system",
      });
    }
  }

  public setOccAlertEngine(occAlerts?: OCCAlertEngine): void {
    this.occAlerts = occAlerts;
  }

  public getBaseDir(): string | undefined {
    return this.store?.getBaseDir() ?? this.casProvider?.getBaseDir() ?? this.gitProvider?.getBaseDir();
  }

  private bindStoreInstance(store: FileControlPlaneStore): void {
    if (this.store === store) return;
    const prevFiles = Array.from(this.files.values());
    const prevFolders = Array.from(this.folders.values());
    const prevVersions = Array.from(this.versions.values()).flat();
    const prevShares = Array.from(this.shares.values());
    const prevAudits = this.audits.slice().reverse();

    this.store = store;
    this.files = store.files;
    this.folders = store.folders;
    this.versions = store.versionsByFileId;
    this.shares = store.shares;
    this.audits = store.audits;

    for (const f of prevFiles) if (!store.files.has(f.id)) void store.putFile(f);
    for (const folder of prevFolders) if (!store.folders.has(folder.id)) void store.putFolder(folder);
    for (const v of prevVersions) void store.appendVersion(v);
    for (const s of prevShares) if (!store.shares.has(s.id)) void store.putShare(s);
    for (const a of prevAudits) void store.appendAudit(a);
  }

  public configureProvidersSync(opts: {
    baseDir?: string;
    casProvider?: LocalManagedCASProvider;
    gitProvider?: IsomorphicGitRepoProvider;
  }): boolean {
    if (opts.casProvider) {
      this.casProvider = opts.casProvider;
    } else if (opts.baseDir) {
      this.casProvider = new LocalManagedCASProvider({ baseDir: opts.baseDir });
    }
    if (opts.gitProvider) {
      this.gitProvider = opts.gitProvider;
    } else if (opts.baseDir) {
      this.gitProvider = new IsomorphicGitRepoProvider({ baseDir: opts.baseDir });
    }
    this.sourceRegistry.setProviders({
      casProvider: this.casProvider,
      gitProvider: this.gitProvider,
    });
    let syncOk = true;
    if (opts.baseDir) {
      if (this.store) {
        syncOk = this.store.reconfigureBaseDirSync(opts.baseDir);
      } else {
        this.bindStoreInstance(new FileControlPlaneStore(this.companyId, { baseDir: opts.baseDir }));
      }
    }
    this.registerDefaultSourcesIfNeeded();
    return syncOk;
  }

  public async configureProviders(opts: {
    baseDir?: string;
    casProvider?: LocalManagedCASProvider;
    gitProvider?: IsomorphicGitRepoProvider;
  }): Promise<void> {
    if (opts.casProvider) {
      this.casProvider = opts.casProvider;
    } else if (opts.baseDir) {
      this.casProvider = new LocalManagedCASProvider({ baseDir: opts.baseDir });
    }
    if (opts.gitProvider) {
      this.gitProvider = opts.gitProvider;
    } else if (opts.baseDir) {
      this.gitProvider = new IsomorphicGitRepoProvider({ baseDir: opts.baseDir });
    }
    this.sourceRegistry.setProviders({
      casProvider: this.casProvider,
      gitProvider: this.gitProvider,
    });
    if (opts.baseDir) {
      if (this.store) {
        await this.store.reconfigureBaseDir(opts.baseDir);
      } else {
        this.bindStoreInstance(new FileControlPlaneStore(this.companyId, { baseDir: opts.baseDir }));
      }
    }
    this.registerDefaultSourcesIfNeeded();
  }

  public async rehydrateFromStore(): Promise<number> {
    if (!this.store) return 0;
    const count = await this.store.load();

    // Sync persisted sources into sourceRegistry
    for (const src of this.store.sources.values()) {
      const existing = this.sourceRegistry.getSource(this.companyId, src.id);
      if (!existing) {
        this.sourceRegistry.registerSource({
          id: src.id,
          companyId: src.companyId,
          name: src.name,
          provider: src.provider,
          implementationStatus: src.implementationStatus,
          description: src.description,
          credentialRef: src.credentialRef,
          config: src.config,
          createdByActorId: src.createdByActorId,
        });
      }
    }

    // Sync persisted graph links into graphLinker (without target-exists re-rejection)
    if (this.graphLinker) {
      for (const link of this.store.graphLinks.values()) {
        const current = this.graphLinker.getLinksForFile(link.fileId);
        if (!current.some((l) => l.id === link.id)) {
          try {
            this.graphLinker.attachLink(
              {
                id: link.id,
                companyId: link.companyId,
                fileId: link.fileId,
                targetType: link.targetType,
                targetId: link.targetId,
                relation: link.relation,
                metadata: link.metadata,
                createdByActorId: link.createdByActorId,
              },
              { verifyTarget: false }
            );
          } catch {
            // Ignore duplicate link edge if already attached
          }
        }
      }
    }

    // Sync persisted deployments into DeploymentRegistry without appending duplicate ledger entries
    if (this.deploymentRegistry) {
      const depMap = (this.deploymentRegistry as any).deployments as
        | Map<string, DeploymentRecord>
        | undefined;
      if (depMap) {
        let maxOrder = (this.deploymentRegistry as any).seqCounter ?? 0;
        const orderMap = (this.deploymentRegistry as any).insertionOrder as
          | Map<string, number>
          | undefined;
        for (const dep of this.store.deployments.values()) {
          if (!depMap.has(dep.id)) {
            depMap.set(dep.id, cloneFrozen(dep));
            maxOrder += 1;
            orderMap?.set(dep.id, maxOrder);
          }
        }
        (this.deploymentRegistry as any).seqCounter = maxOrder;
      }
    }

    return count;
  }

  public applyRehydratedEntity(kind: string, payload: Record<string, unknown>): boolean {
    if (kind === "file" && payload.file) {
      const parsed = FileNodeSchema.safeParse(payload.file);
      if (parsed.success && parsed.data.companyId === this.companyId && !this.files.has(parsed.data.id)) {
        const frozen = cloneFrozen(parsed.data);
        if (this.store) void this.store.putFile(frozen);
        else this.files.set(frozen.id, frozen);
        return true;
      }
    } else if (kind === "folder" && payload.folder) {
      const parsed = FileFolderSchema.safeParse(payload.folder);
      if (parsed.success && parsed.data.companyId === this.companyId && !this.folders.has(parsed.data.id)) {
        const frozen = cloneFrozen(parsed.data);
        if (this.store) void this.store.putFolder(frozen);
        else this.folders.set(frozen.id, frozen);
        return true;
      }
    } else if (kind === "share" && payload.share) {
      const parsed = FileShareGrantSchema.safeParse(payload.share);
      if (parsed.success && parsed.data.companyId === this.companyId && !this.shares.has(parsed.data.id)) {
        const frozen = cloneFrozen(parsed.data);
        if (this.store) void this.store.putShare(frozen);
        else this.shares.set(frozen.id, frozen);
        return true;
      }
    }
    return false;
  }

  public async flush(): Promise<void> {
    if (this.store) {
      await this.store.flush();
    }
  }

  public async close(): Promise<void> {
    if (this.store) {
      await this.store.close();
    }
  }

  private async withFileLock<T>(fileId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.fileLocks.get(fileId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate, () => gate);
    this.fileLocks.set(fileId, tail);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.fileLocks.get(fileId) === tail) {
        this.fileLocks.delete(fileId);
      }
    }
  }

  private assertTenant(companyId?: string): void {
    if (companyId !== undefined && companyId !== this.companyId) {
      throw new FileTenantIsolationError(
        `Tenant isolation violation: expected "${this.companyId}", got "${companyId}"`,
        { expectedCompanyId: this.companyId, actualCompanyId: companyId }
      );
    }
  }

  private validateScope(scope: HierarchyScope): HierarchyScope {
    const parsed = HierarchyScopeSchema.safeParse(scope);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid HierarchyScope: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }
    this.assertTenant(parsed.data.companyId);
    try {
      assertNoPathTraversal(parsed.data.companyId);
      if (parsed.data.workspaceId) assertNoPathTraversal(parsed.data.workspaceId);
      if (parsed.data.projectId) assertNoPathTraversal(parsed.data.projectId);
    } catch (err) {
      if (err instanceof HierarchyValidationError) {
        throw new FilePathTraversalError(err.message, { scope: parsed.data });
      }
      throw err;
    }
    return parsed.data;
  }

  private isParentScopeCompatible(parentScope: HierarchyScope, childScope: HierarchyScope): boolean {
    if (parentScope.companyId !== childScope.companyId) {
      return false;
    }
    if (parentScope.level === "company") {
      return true;
    }
    if (parentScope.level === "workspace") {
      return (
        childScope.level !== "company" &&
        Boolean(childScope.workspaceId) &&
        childScope.workspaceId === parentScope.workspaceId
      );
    }
    return (
      childScope.level === "project" &&
      Boolean(childScope.workspaceId) &&
      Boolean(childScope.projectId) &&
      childScope.workspaceId === parentScope.workspaceId &&
      childScope.projectId === parentScope.projectId
    );
  }

  private assertParentFolderScopeCompatible(parent: FileFolder, childScope: HierarchyScope): void {
    if (!this.isParentScopeCompatible(parent.scope, childScope)) {
      throw new FileValidationError(
        `Parent folder "${parent.id}" (scope level="${parent.scope.level}", workspace="${parent.scope.workspaceId ?? ""}", project="${parent.scope.projectId ?? ""}") is incompatible with target scope (level="${childScope.level}", workspace="${childScope.workspaceId ?? ""}", project="${childScope.projectId ?? ""}")`,
        {
          parentFolderId: parent.id,
          parentScope: parent.scope,
          childScope,
        }
      );
    }
  }

  public registerDelegableToken(
    token: CapBACAuthorityToken | string,
    tokenChain?: Array<CapBACAuthorityToken | string>
  ): CapBACAuthorityToken | undefined {
    return this.accessGuard?.registerDelegableToken(token, tokenChain);
  }

  public authorizeCapabilityRequest(
    action: FileAction,
    input: Record<string, unknown>,
    actorCtx: FileAccessActorContext
  ): { allowed: boolean; reason?: string } {
    if (!this.accessGuard) {
      return { allowed: false, reason: "FileAccessGuard is not configured on UnifiedFileService" };
    }
    try {
      let scope: HierarchyScope;
      let targetScope: HierarchyScope | undefined;
      let file: FileNode | undefined;
      let resourceId: string | undefined;

      if (action === "files:create") {
        scope = this.validateScope(input.scope as HierarchyScope);
        resourceId = typeof input.name === "string" ? input.name : undefined;
      } else if (action === "deployments:promote") {
        scope = input.workspaceId
          ? {
              level: "project",
              companyId: this.companyId,
              workspaceId: String(input.workspaceId),
              projectId: String(input.projectId),
            }
          : { level: "company", companyId: this.companyId };
        resourceId =
          typeof input.sourceFileId === "string"
            ? input.sourceFileId
            : typeof input.name === "string"
            ? input.name
            : undefined;
      } else {
        const fileId = typeof input.fileId === "string" ? input.fileId : "";
        file = this.getFileRaw(fileId);
        scope = file.scope;
        targetScope = input.targetScope
          ? this.validateScope(input.targetScope as HierarchyScope)
          : undefined;
        resourceId = file.id;
      }

      this.accessGuard.authorizeSync({
        actorCtx,
        action,
        scope,
        file,
        targetScope,
        resourceId,
      });
      return { allowed: true };
    } catch (err: any) {
      return { allowed: false, reason: err?.message || String(err) };
    }
  }

  private authorizeAction(params: {
    actor?: FileAccessActorContext;
    action: FileAction;
    scope: HierarchyScope;
    file?: FileNode;
    targetScope?: HierarchyScope;
    resourceId?: string;
    purpose?: string;
  }): void {
    if (!this.requireAuth || !this.accessGuard) return;
    try {
      this.accessGuard.authorizeSync({
        actorCtx: params.actor,
        action: params.action,
        scope: params.scope,
        file: params.file,
        targetScope: params.targetScope,
        resourceId: params.resourceId,
        purpose: params.purpose,
      });
    } catch (err) {
      if (err instanceof FileAccessDeniedError || err instanceof FileTenantIsolationError) {
        this.recordAudit({
          fileId: params.file?.id,
          actorId: params.actor?.actorId || "anonymous",
          actorType: "system",
          action: params.action,
          scope: params.scope,
          status: "denied",
          reason: err.message,
        });
      }
      throw err;
    }
  }

  private emitFileEvent(params: {
    action: string;
    actorId: string;
    scope: HierarchyScope;
    fileId?: string;
    folderId?: string;
    version?: number;
    file?: FileNode;
    folder?: FileFolder;
    metadata?: Record<string, unknown>;
  }): void {
    const timestamp = new Date().toISOString();
    if (this.eventBus) {
      this.eventBus.emitFileUpdated({
        companyId: this.companyId,
        fileId: params.fileId,
        folderId: params.folderId,
        action: params.action,
        actorId: params.actorId,
        version: params.version,
        scope: params.scope,
        timestamp,
        file: params.file,
        folder: params.folder,
        metadata: params.metadata,
      });
    }
    if (this.scopedEventBus) {
      this.scopedEventBus.emit({
        eventId: `evt-file-${Date.now()}-${randomUUID().slice(0, 6)}`,
        type: "scoped_file_updated",
        companyId: this.companyId,
        workspaceId: params.scope.workspaceId,
        projectId: params.scope.projectId,
        timestamp,
        payload: {
          fileId: params.fileId,
          folderId: params.folderId,
          action: params.action,
          actorId: params.actorId,
          version: params.version,
          metadata: params.metadata,
        },
      });
    }
  }

  private computePath(parentFolderId: string | null, name: string): string {
    const segments: string[] = [name];
    let currentId = parentFolderId;
    const visited = new Set<string>();

    while (currentId) {
      if (visited.has(currentId)) {
        throw new FileConflictError("Cycle detected in folder hierarchy", {
          details: { folderId: currentId },
        });
      }
      visited.add(currentId);
      const folder = this.folders.get(currentId);
      if (!folder) {
        throw new FileNotFoundError(`Parent folder "${currentId}" not found`, {
          companyId: this.companyId,
          folderId: currentId,
        });
      }
      segments.unshift(folder.name);
      currentId = folder.parentFolderId;
    }

    return "/" + segments.join("/");
  }

  private matchesScope(itemScope: HierarchyScope, filterScope?: HierarchyScope): boolean {
    if (!filterScope) return true;
    this.assertTenant(filterScope.companyId);

    if (filterScope.level === "company") {
      return itemScope.companyId === filterScope.companyId;
    }
    if (filterScope.level === "workspace") {
      return (
        itemScope.companyId === filterScope.companyId &&
        itemScope.workspaceId === filterScope.workspaceId
      );
    }
    return (
      itemScope.companyId === filterScope.companyId &&
      itemScope.workspaceId === filterScope.workspaceId &&
      itemScope.projectId === filterScope.projectId
    );
  }

  private recordAudit(params: {
    fileId?: string;
    folderId?: string;
    actorId: string;
    actorType?: FileActorType;
    action: string;
    scope: HierarchyScope;
    status?: "allowed" | "denied" | "error";
    reason?: string;
    metadata?: Record<string, unknown>;
  }): FileOperationAudit {
    let ledgerSequence: number | undefined;
    if (this.ledger) {
      const entry = this.ledger.append(`FILE_${params.action.toUpperCase()}`, {
        companyId: this.companyId,
        fileId: params.fileId,
        folderId: params.folderId,
        actorId: params.actorId,
        scope: params.scope,
        status: params.status ?? "allowed",
        ...params.metadata,
      });
      ledgerSequence = entry.sequence;
    }

    const audit: FileOperationAudit = {
      id: `audit_${randomUUID().slice(0, 12)}`,
      companyId: this.companyId,
      fileId: params.fileId,
      folderId: params.folderId,
      actorId: params.actorId,
      actorType: params.actorType ?? "human",
      action: params.action,
      scope: params.scope,
      status: params.status ?? "allowed",
      reason: params.reason,
      metadata: params.metadata,
      ledgerSequence,
      timestamp: new Date().toISOString(),
    };

    const frozen = cloneFrozen(audit);
    if (this.store) {
      void this.store.appendAudit(frozen);
    } else {
      this.audits.unshift(frozen);
    }
    return frozen;
  }

  private isShareActive(grant: FileShareGrant, nowMs: number): boolean {
    if (grant.revokedAt !== null) return false;
    if (grant.expiresAt) {
      const exp = Date.parse(grant.expiresAt);
      if (!Number.isFinite(exp) || exp <= nowMs) return false;
    }
    return true;
  }

  private listSharesForFileInternal(fileId: string): FileShareGrant[] {
    if (this.store) {
      const ids = this.store.sharesByFileId.get(fileId);
      if (!ids) return [];
      const res: FileShareGrant[] = [];
      for (const sid of ids) {
        const s = this.shares.get(sid);
        if (s) res.push(s);
      }
      return res;
    }
    return Array.from(this.shares.values()).filter((s) => s.fileId === fileId);
  }

  private getFileRaw(fileId: string): FileNode {
    const file = this.files.get(fileId);
    if (!file) {
      throw new FileNotFoundError(`File "${fileId}" not found`, {
        companyId: this.companyId,
        fileId,
      });
    }
    this.assertTenant(file.companyId);
    return file;
  }

  // ── Folder CRUD ──

  public async createFolder(input: CreateFolderInput): Promise<FileFolder> {
    this.assertTenant(input.companyId);
    const scope = this.validateScope(input.scope);
    const name = sanitizeNodeName(input.name);
    const parentFolderId = input.parentFolderId ?? null;

    this.authorizeAction({
      actor: input.actor,
      action: "files:create",
      scope,
      resourceId: name,
    });

    if (parentFolderId) {
      const parent = this.folders.get(parentFolderId);
      if (!parent || parent.deletedAt !== null) {
        throw new FileNotFoundError(`Parent folder "${parentFolderId}" not found`, {
          folderId: parentFolderId,
        });
      }
      this.assertParentFolderScopeCompatible(parent, scope);
    }

    const folderPath = this.computePath(parentFolderId, name);
    for (const existing of this.folders.values()) {
      if (
        existing.deletedAt === null &&
        existing.parentFolderId === parentFolderId &&
        existing.name.toLowerCase() === name.toLowerCase() &&
        existing.scope.workspaceId === scope.workspaceId &&
        existing.scope.projectId === scope.projectId
      ) {
        throw new FileConflictError(`Folder "${name}" already exists in this location`, {
          details: { name, parentFolderId },
        });
      }
    }

    const now = new Date().toISOString();
    const candidate: FileFolder = {
      id: `folder_${randomUUID().slice(0, 12)}`,
      companyId: this.companyId,
      scope,
      parentFolderId,
      path: folderPath,
      name,
      ownerActorId: input.ownerActorId,
      createdByActorType: input.createdByActorType ?? "human",
      version: 1,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const parsed = FileFolderSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new FileValidationError(`Invalid FileFolder: ${parsed.error.issues[0]?.message}`, {
        issues: parsed.error.issues,
      });
    }

    const frozen = cloneFrozen(parsed.data);
    if (this.store) {
      await this.store.putFolder(frozen);
    } else {
      this.folders.set(frozen.id, frozen);
    }

    this.recordAudit({
      folderId: frozen.id,
      actorId: input.ownerActorId,
      actorType: input.createdByActorType,
      action: "create_folder",
      scope,
      metadata: { path: frozen.path },
    });

    if (this.store) {
      await this.store.flush();
    }

    this.emitFileEvent({
      action: "folder_created",
      actorId: input.ownerActorId,
      scope,
      folderId: frozen.id,
      folder: frozen,
      metadata: { path: frozen.path },
    });

    return cloneFrozen(frozen);
  }

  public updateFolder(folderId: string, updates: UpdateFolderInput): FileFolder {
    const existing = this.folders.get(folderId);
    if (!existing || existing.deletedAt !== null) {
      throw new FileNotFoundError(`Folder "${folderId}" not found`, { folderId });
    }
    this.assertTenant(existing.companyId);

    if (updates.expectedVersion !== undefined && existing.version !== updates.expectedVersion) {
      throw new FileConflictError(
        `Optimistic concurrency conflict on folder "${folderId}": expected version ${updates.expectedVersion}, actual version ${existing.version}`,
        { expectedVersion: updates.expectedVersion, actualVersion: existing.version, details: { folderId } }
      );
    }

    const action: FileAction =
      updates.parentFolderId !== undefined ? "files:move" : "files:rename";
    this.authorizeAction({
      actor: updates.actor,
      action,
      scope: existing.scope,
      resourceId: folderId,
    });

    if (updates.parentFolderId !== undefined) {
      const nextParentId = updates.parentFolderId;
      if (nextParentId === folderId) {
        throw new FileConflictError("Cannot set folder as its own parent", {
          details: { folderId, parentFolderId: nextParentId },
        });
      }
      if (nextParentId !== null) {
        const parent = this.folders.get(nextParentId);
        if (!parent || parent.deletedAt !== null) {
          throw new FileNotFoundError(`Target parent folder "${nextParentId}" not found`, {
            folderId: nextParentId,
          });
        }
        this.assertParentFolderScopeCompatible(parent, existing.scope);
        let curr: string | null = nextParentId;
        const visited = new Set<string>();
        while (curr) {
          if (curr === folderId) {
            throw new FileConflictError("Circular folder hierarchy detected", {
              details: { folderId, targetParentFolderId: nextParentId },
            });
          }
          if (visited.has(curr)) break;
          visited.add(curr);
          curr = this.folders.get(curr)?.parentFolderId ?? null;
        }
      }
    }

    const nextName = updates.name !== undefined ? sanitizeNodeName(updates.name) : existing.name;
    const nextParentId =
      updates.parentFolderId !== undefined ? updates.parentFolderId : existing.parentFolderId;

    for (const sibling of this.folders.values()) {
      if (
        sibling.id !== folderId &&
        sibling.deletedAt === null &&
        sibling.parentFolderId === nextParentId &&
        sibling.name.toLowerCase() === nextName.toLowerCase() &&
        sibling.scope.workspaceId === existing.scope.workspaceId &&
        sibling.scope.projectId === existing.scope.projectId
      ) {
        throw new FileConflictError(`Folder "${nextName}" already exists in target location`, {
          details: { name: nextName, parentFolderId: nextParentId },
        });
      }
    }

    const nextPath = this.computePath(nextParentId, nextName);
    const now = new Date().toISOString();

    const updated: FileFolder = cloneFrozen({
      ...JSON.parse(JSON.stringify(existing)),
      name: nextName,
      parentFolderId: nextParentId,
      path: nextPath,
      version: existing.version + 1,
      updatedAt: now,
    });

    if (this.store) {
      void this.store.putFolder(updated);
    } else {
      this.folders.set(folderId, updated);
    }
    this.recomputeFolderDescendantsPaths(folderId);

    const actorId = updates.actorId || updates.actor?.actorId || existing.ownerActorId;
    this.recordAudit({
      folderId,
      actorId,
      action: "update_folder",
      scope: existing.scope,
      metadata: { name: nextName, path: nextPath },
    });

    this.emitFileEvent({
      action: "folder_updated",
      actorId,
      scope: existing.scope,
      folderId,
      folder: updated,
      metadata: { path: nextPath },
    });

    return cloneFrozen(updated);
  }

  private recomputeFolderDescendantsPaths(folderId: string): void {
    const childFolderIds = this.store
      ? Array.from(this.store.foldersByParentId.get(folderId) ?? [])
      : Array.from(this.folders.entries())
          .filter(([, f]) => f.parentFolderId === folderId)
          .map(([id]) => id);

    for (const id of childFolderIds) {
      const f = this.folders.get(id);
      if (!f || f.deletedAt !== null) continue;
      const newPath = this.computePath(f.parentFolderId, f.name);
      const upd: FileFolder = cloneFrozen({
        ...JSON.parse(JSON.stringify(f)),
        path: newPath,
        updatedAt: new Date().toISOString(),
      });
      if (this.store) {
        void this.store.putFolder(upd);
      } else {
        this.folders.set(id, upd);
      }
      this.recomputeFolderDescendantsPaths(id);
    }

    const childFileIds = this.store
      ? Array.from(this.store.filesByFolderId.get(folderId) ?? [])
      : Array.from(this.files.entries())
          .filter(([, file]) => file.parentFolderId === folderId)
          .map(([id]) => id);

    for (const id of childFileIds) {
      const file = this.files.get(id);
      if (!file || file.deletedAt !== null) continue;
      const newPath = this.computePath(file.parentFolderId, file.name);
      const upd: FileNode = cloneFrozen({
        ...JSON.parse(JSON.stringify(file)),
        path: newPath,
        updatedAt: new Date().toISOString(),
      });
      if (this.store) {
        void this.store.putFile(upd);
      } else {
        this.files.set(id, upd);
      }
    }
  }

  public deleteFolder(
    folderId: string,
    actorId: string,
    opts?: { actor?: FileAccessActorContext }
  ): FileFolder {
    const existing = this.folders.get(folderId);
    if (!existing) {
      throw new FileNotFoundError(`Folder "${folderId}" not found`, { folderId });
    }
    this.assertTenant(existing.companyId);

    this.authorizeAction({
      actor: opts?.actor,
      action: "files:delete",
      scope: existing.scope,
      resourceId: folderId,
    });

    if (existing.deletedAt !== null) {
      return cloneFrozen(existing);
    }

    const now = new Date().toISOString();
    const softDeleteSubtree = (fid: string) => {
      const f = this.folders.get(fid);
      if (!f || f.deletedAt !== null) return;
      const deletedFolder: FileFolder = cloneFrozen({
        ...JSON.parse(JSON.stringify(f)),
        deletedAt: now,
        updatedAt: now,
      });
      if (this.store) {
        void this.store.putFolder(deletedFolder);
      } else {
        this.folders.set(fid, deletedFolder);
      }

      const childFiles = this.store
        ? Array.from(this.store.filesByFolderId.get(fid) ?? [])
        : Array.from(this.files.values())
            .filter((x) => x.parentFolderId === fid)
            .map((x) => x.id);

      for (const fileId of childFiles) {
        const file = this.files.get(fileId);
        if (file && file.deletedAt === null) {
          const deletedFile: FileNode = cloneFrozen({
            ...JSON.parse(JSON.stringify(file)),
            deletedAt: now,
            deletedByActorId: actorId,
            updatedAt: now,
          });
          if (this.store) {
            void this.store.putFile(deletedFile);
          } else {
            this.files.set(fileId, deletedFile);
          }
        }
      }

      const childFolders = this.store
        ? Array.from(this.store.foldersByParentId.get(fid) ?? [])
        : Array.from(this.folders.values())
            .filter((x) => x.parentFolderId === fid)
            .map((x) => x.id);

      for (const childId of childFolders) {
        softDeleteSubtree(childId);
      }
    };

    softDeleteSubtree(folderId);
    const updated = this.folders.get(folderId)!;

    this.recordAudit({
      folderId,
      actorId,
      action: "delete_folder",
      scope: existing.scope,
      metadata: { path: existing.path },
    });

    this.emitFileEvent({
      action: "folder_deleted",
      actorId,
      scope: existing.scope,
      folderId,
      folder: updated,
    });

    return cloneFrozen(updated);
  }

  public getFolder(folderId: string, actor?: FileAccessActorContext): FileFolder {
    const folder = this.folders.get(folderId);
    if (!folder) {
      throw new FileNotFoundError(`Folder "${folderId}" not found`, {
        companyId: this.companyId,
        folderId,
      });
    }
    this.assertTenant(folder.companyId);
    this.authorizeAction({
      actor,
      action: "files:read",
      scope: folder.scope,
      resourceId: folderId,
    });
    return cloneFrozen(folder);
  }

  public listFolders(filter: ListFoldersFilter = {}): FileFolder[] {
    this.assertTenant(filter.companyId);
    const queryScope = filter.scope ? this.validateScope(filter.scope) : { level: "company" as const, companyId: this.companyId };
    this.authorizeAction({
      actor: filter.actor,
      action: "files:read",
      scope: queryScope,
    });

    const q = filter.search?.trim().toLowerCase();

    return Array.from(this.folders.values())
      .filter((folder) => {
        if (!filter.includeDeleted && folder.deletedAt !== null) return false;
        if (!this.matchesScope(folder.scope, filter.scope)) return false;
        if (filter.parentFolderId !== undefined && folder.parentFolderId !== filter.parentFolderId) {
          return false;
        }
        if (q && !folder.name.toLowerCase().includes(q) && !folder.path.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => cloneFrozen(f));
  }

  // ── Create / Upload ──

  public async createFileWithVersion(
    input: CreateFileInput
  ): Promise<{ file: FileNode; version: FileVersion }> {
    this.assertTenant(input.companyId);
    const scope = this.validateScope(input.scope);
    const name = sanitizeNodeName(input.name);
    const parentFolderId = input.parentFolderId ?? null;

    this.authorizeAction({
      actor: input.actor,
      action: "files:create",
      scope,
      resourceId: name,
    });

    if (parentFolderId) {
      const parent = this.folders.get(parentFolderId);
      if (!parent || parent.deletedAt !== null) {
        throw new FileNotFoundError(`Parent folder "${parentFolderId}" not found`, {
          folderId: parentFolderId,
        });
      }
      this.assertParentFolderScopeCompatible(parent, scope);
    }

    if (input.expectedSha256 !== undefined) {
      if (
        typeof input.expectedSha256 !== "string" ||
        !SHA256_HEX_PATTERN.test(input.expectedSha256.toLowerCase())
      ) {
        throw new FileValidationError("expectedSha256 must be a 64-character hex SHA-256 digest", {
          expectedSha256: input.expectedSha256,
        });
      }
    }

    // Fail-closed source & planned provider resolution
    let resolvedSource: StorageSource | undefined;
    if (input.sourceId) {
      resolvedSource = this.sourceRegistry.getSource(this.companyId, input.sourceId);
      if (resolvedSource) {
        if (
          resolvedSource.implementationStatus === "planned" ||
          PLANNED_PROVIDERS.has(resolvedSource.provider)
        ) {
          throw new ExternalSourceNotImplementedError(
            `Storage provider "${resolvedSource.provider}" for source "${resolvedSource.name}" is marked as planned and has no live data-plane adapter`,
            {
              sourceId: resolvedSource.id,
              provider: resolvedSource.provider,
              implementationStatus: resolvedSource.implementationStatus,
            }
          );
        }
        if (input.provider && input.provider !== resolvedSource.provider) {
          throw new FileValidationError(
            `Requested provider "${input.provider}" does not match source "${input.sourceId}" provider "${resolvedSource.provider}"`
          );
        }
      } else if (
        input.sourceId !== "src_cas_default" &&
        input.sourceId !== "src_git_default" &&
        input.sourceId !== `src_cas_${this.companyId}` &&
        input.sourceId !== `src_git_${this.companyId}`
      ) {
        throw new FileNotFoundError(`Storage source "${input.sourceId}" not found`, {
          companyId: this.companyId,
          sourceId: input.sourceId,
        });
      }
    }

    const provider: StorageProviderKind =
      resolvedSource?.provider ??
      input.provider ??
      (input.repoId ? "git_repo" : "managed_cas_local");

    if (PLANNED_PROVIDERS.has(provider)) {
      throw new ExternalSourceNotImplementedError(
        `Storage provider "${provider}" is planned and not implemented for data-plane writes`,
        { provider, implementationStatus: "planned" }
      );
    }

    const filePath = this.computePath(parentFolderId, name);
    let providerRef: FileProviderRef = {};
    let detectedMime = input.mimeType || "application/octet-stream";
    let sizeBytes = 0;
    let contentSha256 = "";
    const sourceId =
      input.sourceId ||
      (provider === "git_repo" ? `src_git_${this.companyId}` : `src_cas_${this.companyId}`);

    if (provider === "git_repo") {
      if (!this.gitProvider) {
        throw new FileValidationError("Git provider is not configured on UnifiedFileService");
      }
      if (input.commitMessage !== undefined && !input.commitMessage.trim()) {
        throw new FileValidationError("Git commitMessage cannot be blank or whitespace-only");
      }

      const buffer = await contentToBuffer(input.content);
      contentSha256 = createHash("sha256").update(buffer).digest("hex");
      if (input.expectedSha256 && contentSha256 !== input.expectedSha256.toLowerCase()) {
        throw new FileIntegrityError(
          `SHA-256 integrity mismatch: expected ${input.expectedSha256.toLowerCase()}, got ${contentSha256}`,
          {
            expectedHash: input.expectedSha256.toLowerCase(),
            actualHash: contentSha256,
          }
        );
      }

      const repoId = input.repoId || `repo_${scope.projectId || scope.workspaceId || this.companyId}`;
      const branch = input.branch || "main";
      const repoPath = input.repoPath || filePath.replace(/^\/+/, "");
      await this.gitProvider.initRepo(this.companyId, repoId, branch);
      const commitRes = await this.gitProvider.writeFilesAndCommit({
        companyId: this.companyId,
        repoId,
        branch,
        files: [{ repoPath, content: buffer }],
        message: input.commitMessage || `Create ${name}`,
        author: {
          name: input.ownerActorId,
          email: gitRecorderEmail,
        },
      });
      providerRef = {
        repoId,
        branch,
        commitOid: commitRes.commitOid,
        repoPath,
      };
      sizeBytes = buffer.byteLength;
      if (!input.mimeType) {
        detectedMime = "text/plain";
      }
    } else {
      if (!this.casProvider) {
        throw new FileValidationError("LocalManagedCASProvider is not configured on UnifiedFileService");
      }
      const streamableContent =
        typeof input.content === "string"
          ? Buffer.from(input.content, "utf8")
          : input.content;

      const putResult = await this.casProvider.putObject(this.companyId, {
        keyHint: name,
        content: streamableContent,
        contentType: input.mimeType,
        expectedSha256: input.expectedSha256,
      });
      providerRef = {
        objectHash: putResult.objectHash,
      };
      contentSha256 = putResult.objectHash;
      detectedMime = putResult.detectedMimeType;
      sizeBytes = putResult.sizeBytes;
    }

    const now = new Date().toISOString();
    const fileId = `file_${randomUUID().slice(0, 12)}`;
    const category = input.category ?? inferCategoryFromName(name, detectedMime);

    const audit = this.recordAudit({
      fileId,
      actorId: input.ownerActorId,
      actorType: input.createdByActorType,
      action: "create_file",
      scope,
      metadata: { name, path: filePath, sizeBytes, provider, sha256: contentSha256 },
    });

    const candidate: FileNode = {
      id: fileId,
      companyId: this.companyId,
      scope,
      parentFolderId,
      path: filePath,
      name,
      kind: "file",
      category,
      mimeType: detectedMime,
      sizeBytes,
      provider,
      sourceId,
      providerRef,
      ownerActorId: input.ownerActorId,
      createdByActorType: input.createdByActorType ?? "human",
      generatedByDeploymentId: input.generatedByDeploymentId,
      generatedByCapability: input.generatedByCapability,
      isGeneratedOutput: input.isGeneratedOutput ?? false,
      provenance: {
        ...(input.provenance ?? {}),
        ...(audit.ledgerSequence !== undefined ? { ledgerSequence: audit.ledgerSequence } : {}),
      },
      version: 1,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const parsed = FileNodeSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new FileValidationError(`Invalid FileNode: ${parsed.error.issues[0]?.message}`, {
        issues: parsed.error.issues,
      });
    }

    const frozen = cloneFrozen(parsed.data);

    const opId = `file_op_${randomUUID().slice(0, 8)}`;
    this.footprintTracker?.beginOperation(opId);
    this.footprintTracker?.recordWrite(opId, `files/${fileId}/meta`, {
      before: null,
      after: { version: 1, name, path: filePath },
    });
    this.footprintTracker?.recordWrite(opId, `files/${fileId}/head`, {
      before: null,
      after: { contentSha256, commitOid: providerRef.commitOid },
    });
    try {
      this.footprintTracker?.completeOperation(opId);
    } catch {
      // ignore if tracker unavailable
    }

    const ver: FileVersion = cloneFrozen(
      FileVersionSchema.parse({
        id: `ver_${randomUUID().slice(0, 12)}`,
        fileId,
        companyId: this.companyId,
        version: 1,
        sizeBytes,
        contentSha256,
        commitOid: providerRef.commitOid,
        branch: providerRef.branch,
        authorActorId: input.ownerActorId,
        authorActorType: input.createdByActorType ?? "human",
        message: input.commitMessage || "Initial version",
        ledgerSequence: audit.ledgerSequence,
        createdAt: now,
      })
    );

    if (this.store) {
      await Promise.all([
        this.store.putFile(frozen),
        this.store.appendVersion(ver),
      ]);
      await this.store.flush();
    } else {
      this.files.set(fileId, frozen);
      this.versions.set(fileId, [ver]);
    }

    this.emitFileEvent({
      action: "created",
      actorId: input.ownerActorId,
      scope,
      fileId,
      version: 1,
      file: frozen,
      metadata: { sha256: contentSha256, provider },
    });

    return { file: cloneFrozen(frozen), version: cloneFrozen(ver) };
  }

  public async createFile(input: CreateFileInput): Promise<FileNode> {
    const { file } = await this.createFileWithVersion(input);
    return file;
  }

  // ── Read / Streaming Download / Preview / Diff ──

  public getFile(fileId: string, actor?: FileAccessActorContext): FileNode {
    const file = this.getFileRaw(fileId);
    this.authorizeAction({
      actor,
      action: "files:read",
      scope: file.scope,
      file,
      resourceId: file.id,
    });
    return cloneFrozen(file);
  }

  public getFileDetail(fileId: string, actor?: FileAccessActorContext): FileDetailResult {
    const file = this.getFile(fileId, actor);
    const versions = (this.versions.get(fileId) ?? [])
      .slice()
      .sort((a, b) => b.version - a.version)
      .map((v) => cloneFrozen(v));
    const shares = this.listSharesForFileInternal(fileId).map((s) => cloneFrozen(s));
    const graphLinks = this.graphLinker ? this.graphLinker.resolveLinksForFile(fileId) : [];
    const deploymentBindings = this.listDeployments(file.scope.projectId).filter(
      (d) => d.sourceFileId === fileId
    );
    const audits = this.audits.filter((a) => a.fileId === fileId).map((a) => cloneFrozen(a));

    return {
      file,
      versions,
      shares,
      graphLinks,
      deploymentBindings,
      audits,
    };
  }

  public async openContentStream(
    fileId: string,
    opts?: {
      actor?: FileAccessActorContext;
      version?: number;
      commitOid?: string;
      range?: ByteRange;
      verifyIntegrity?: boolean;
    }
  ): Promise<ReadFileContentResult> {
    const file = this.getFile(fileId, opts?.actor);
    const allVersions = this.versions.get(fileId) ?? [];

    let targetVersion: FileVersion | undefined;
    if (opts?.version !== undefined) {
      targetVersion = allVersions.find((v) => v.version === opts.version);
      if (!targetVersion) {
        throw new FileNotFoundError(`Version ${opts.version} not found for file "${fileId}"`, {
          fileId,
          version: opts.version,
        });
      }
    }

    if (opts?.commitOid) {
      if (file.provider !== "git_repo" || !file.providerRef.repoId || !file.providerRef.repoPath) {
        throw new FileNotFoundError(`File "${fileId}" is not backed by a Git repository`, {
          fileId,
          commitOid: opts.commitOid,
        });
      }
      if (!this.gitProvider) {
        throw new FileValidationError("Git provider is not configured");
      }
      const res = await this.gitProvider.readFileAtRef(
        this.companyId,
        file.providerRef.repoId,
        opts.commitOid,
        file.providerRef.repoPath
      );
      return this.sliceBufferToStreamResult(
        file,
        res.content,
        res.contentSha256,
        opts.range,
        res.commitOid,
        targetVersion?.version
      );
    }

    if (file.provider === "git_repo" && file.providerRef.repoId && file.providerRef.repoPath) {
      if (!this.gitProvider) {
        throw new FileValidationError("Git provider is not configured");
      }
      const ref =
        targetVersion?.commitOid ||
        file.providerRef.commitOid ||
        file.providerRef.branch ||
        "HEAD";
      const res = await this.gitProvider.readFileAtRef(
        this.companyId,
        file.providerRef.repoId,
        ref,
        file.providerRef.repoPath
      );
      if (
        opts?.verifyIntegrity !== false &&
        targetVersion &&
        res.contentSha256 !== targetVersion.contentSha256
      ) {
        throw new FileIntegrityError("Git blob SHA-256 mismatch against recorded FileVersion", {
          expectedHash: targetVersion.contentSha256,
          actualHash: res.contentSha256,
        });
      }
      return this.sliceBufferToStreamResult(
        file,
        res.content,
        res.contentSha256,
        opts?.range,
        res.commitOid,
        targetVersion?.version ?? file.version
      );
    }

    const targetHash = targetVersion?.contentSha256 ?? file.providerRef.objectHash;
    if (targetHash) {
      if (!this.casProvider) {
        throw new FileValidationError("CAS provider is not configured");
      }
      const res = await this.casProvider.getObjectStream(this.companyId, targetHash, opts?.range);
      const stream =
        !opts?.range && opts?.verifyIntegrity !== false
          ? verifyStreamSha256(res.stream, targetHash)
          : res.stream;

      return {
        file,
        stream,
        sizeBytes: res.sizeBytes,
        contentLength: res.contentLength,
        rangeStart: res.rangeStart,
        rangeEnd: res.rangeEnd,
        isPartial: res.isPartial,
        contentSha256: targetHash,
        mimeType: file.mimeType,
        version: targetVersion?.version ?? file.version,
      };
    }

    throw new FileNotFoundError(`No readable content reference for file "${fileId}"`, { fileId });
  }

  private sliceBufferToStreamResult(
    file: FileNode,
    buf: Buffer,
    contentSha256: string,
    range?: ByteRange,
    commitOid?: string,
    version?: number
  ): ReadFileContentResult {
    const sizeBytes = buf.byteLength;
    if (range !== undefined) {
      if (sizeBytes === 0) {
        throw new FileRangeError("Cannot satisfy byte range on a 0-byte object", {
          fileId: file.id,
          range,
          sizeBytes,
        });
      }
      const start = range.start ?? 0;
      if (!Number.isInteger(start) || start < 0 || start >= sizeBytes) {
        throw new FileRangeError(
          `Invalid range start ${start} for object of size ${sizeBytes}`,
          { fileId: file.id, start, sizeBytes }
        );
      }
      const requestedEnd = range.end ?? sizeBytes - 1;
      if (!Number.isInteger(requestedEnd) || requestedEnd < start) {
        throw new FileRangeError(`Invalid range end ${requestedEnd} (start=${start})`, {
          fileId: file.id,
          start,
          end: requestedEnd,
          sizeBytes,
        });
      }
      const end = Math.min(requestedEnd, sizeBytes - 1);
      const slice = buf.subarray(start, end + 1);
      return {
        file,
        stream: bufferToWebStream(slice),
        sizeBytes,
        contentLength: slice.byteLength,
        rangeStart: start,
        rangeEnd: end,
        isPartial: true,
        contentSha256,
        mimeType: file.mimeType,
        commitOid,
        version,
      };
    }

    return {
      file,
      stream: bufferToWebStream(buf),
      sizeBytes,
      contentLength: sizeBytes,
      rangeStart: 0,
      rangeEnd: sizeBytes > 0 ? sizeBytes - 1 : 0,
      isPartial: false,
      contentSha256,
      mimeType: file.mimeType,
      commitOid,
      version,
    };
  }

  public async getFileContent(
    fileId: string,
    opts?: { actor?: FileAccessActorContext; version?: number; commitOid?: string }
  ): Promise<Buffer> {
    const res = await this.openContentStream(fileId, opts);
    const reader = res.stream.getReader();
    const chunks: Buffer[] = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      }
      return chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks);
    } finally {
      reader.releaseLock();
    }
  }

  public async getPreviewMetadata(
    fileId: string,
    actor?: FileAccessActorContext
  ): Promise<FilePreviewMetadata> {
    const file = this.getFile(fileId, actor);
    const allVersions = this.versions.get(fileId) ?? [];
    const latestVer = allVersions.length > 0 ? allVersions[allVersions.length - 1] : undefined;
    const contentSha256 =
      latestVer?.contentSha256 ??
      file.providerRef.objectHash ??
      createHash("sha256").update(fileId).digest("hex");

    if (file.sizeBytes === 0) {
      return {
        fileId: file.id,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: 0,
        category: file.category,
        provider: file.provider,
        version: file.version,
        contentSha256,
        isTextPreviewable: true,
        isBinary: false,
        lineCount: 0,
        encoding: "utf-8",
        previewSnippet: "",
      };
    }

    const maxPreviewBytes = 64 * 1024;
    const res = await this.openContentStream(fileId, {
      actor,
      range: { start: 0, end: Math.min(file.sizeBytes - 1, maxPreviewBytes - 1) },
      verifyIntegrity: false,
    });
    const reader = res.stream.getReader();
    const chunks: Buffer[] = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      }
    } finally {
      reader.releaseLock();
    }

    let head: Buffer = chunks.length === 0 ? Buffer.alloc(0) : (Buffer.concat(chunks) as Buffer);
    if (file.sizeBytes > maxPreviewBytes) {
      head = trimIncompleteTrailingUtf8(head) as Buffer;
    }

    const binary = isBinaryBuffer(head);
    if (binary) {
      return {
        fileId: file.id,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        category: file.category,
        provider: file.provider,
        version: file.version,
        contentSha256,
        isTextPreviewable: false,
        isBinary: true,
      };
    }

    const text = head.toString("utf8");
    const lineCount = text.length === 0 ? 0 : text.split("\n").length;

    return {
      fileId: file.id,
      name: file.name,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      category: file.category,
      provider: file.provider,
      version: file.version,
      contentSha256,
      isTextPreviewable: true,
      isBinary: false,
      lineCount,
      encoding: "utf-8",
      previewSnippet: text,
    };
  }

  public async getVersionDiff(
    fileId: string,
    opts: {
      fromVersion?: number;
      toVersion?: number;
      fromCommit?: string;
      toCommit?: string;
      actor?: FileAccessActorContext;
    }
  ): Promise<FileVersionDiff> {
    const file = this.getFile(fileId, opts.actor);
    const allVersions = this.versions.get(fileId) ?? [];

    if (opts.fromCommit && opts.toCommit) {
      if (file.provider !== "git_repo" || !file.providerRef.repoId || !this.gitProvider) {
        throw new FileNotFoundError("Git repository provider is not available for commit diff", {
          fileId,
        });
      }
      const repoPath = file.providerRef.repoPath || file.path.replace(/^\/+/, "");
      const diffs = await this.gitProvider.diffRefs(
        this.companyId,
        file.providerRef.repoId,
        opts.fromCommit,
        opts.toCommit,
        repoPath
      );
      const first = diffs[0] ?? {
        repoPath,
        status: "unchanged" as const,
        isBinary: false,
        patch: "",
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      return {
        fileId,
        fromCommit: opts.fromCommit,
        toCommit: opts.toCommit,
        status: first.status,
        isBinary: first.isBinary,
        patch: first.patch,
        additions: first.additions,
        deletions: first.deletions,
        hunks: first.hunks,
      };
    }

    if (opts.fromVersion === undefined || opts.toVersion === undefined) {
      throw new FileValidationError("Provide either (fromCommit, toCommit) or (fromVersion, toVersion)");
    }

    const v1 = allVersions.find((v) => v.version === opts.fromVersion);
    const v2 = allVersions.find((v) => v.version === opts.toVersion);
    if (!v1 || !v2) {
      throw new FileNotFoundError(
        `Version ${!v1 ? opts.fromVersion : opts.toVersion} not found for file "${fileId}"`,
        { fileId, fromVersion: opts.fromVersion, toVersion: opts.toVersion }
      );
    }

    if (
      file.provider === "git_repo" &&
      v1.commitOid &&
      v2.commitOid &&
      this.gitProvider &&
      file.providerRef.repoId
    ) {
      const repoPath = file.providerRef.repoPath || file.path.replace(/^\/+/, "");
      const diffs = await this.gitProvider.diffRefs(
        this.companyId,
        file.providerRef.repoId,
        v1.commitOid,
        v2.commitOid,
        repoPath
      );
      const first = diffs[0] ?? {
        repoPath,
        status: "unchanged" as const,
        isBinary: false,
        patch: "",
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      return {
        fileId,
        fromVersion: v1.version,
        toVersion: v2.version,
        fromCommit: v1.commitOid,
        toCommit: v2.commitOid,
        status: first.status,
        isBinary: first.isBinary,
        patch: first.patch,
        additions: first.additions,
        deletions: first.deletions,
        hunks: first.hunks,
      };
    }

    if (!this.casProvider) {
      throw new FileValidationError("CAS provider is not configured for version diff");
    }

    const buf1 = await this.casProvider.getObjectBuffer(this.companyId, v1.contentSha256);
    const buf2 = await this.casProvider.getObjectBuffer(this.companyId, v2.contentSha256);

    if (Buffer.compare(buf1, buf2) === 0) {
      return {
        fileId,
        fromVersion: v1.version,
        toVersion: v2.version,
        status: "unchanged",
        isBinary: isBinaryBuffer(buf1),
        patch: "",
        additions: 0,
        deletions: 0,
        hunks: [],
      };
    }

    if (isBinaryBuffer(buf1) || isBinaryBuffer(buf2)) {
      return {
        fileId,
        fromVersion: v1.version,
        toVersion: v2.version,
        status: "modified",
        isBinary: true,
        patch: "Binary files differ",
        additions: 0,
        deletions: 0,
        hunks: [],
      };
    }

    const text1 = buf1.toString("utf8");
    const text2 = buf2.toString("utf8");
    const patch = createTwoFilesPatch(
      `a/${file.name}`,
      `b/${file.name}`,
      text1,
      text2,
      `v${v1.version}`,
      `v${v2.version}`
    );
    const parsed = structuredPatch(
      `a/${file.name}`,
      `b/${file.name}`,
      text1,
      text2,
      `v${v1.version}`,
      `v${v2.version}`
    );

    let additions = 0;
    let deletions = 0;
    const hunks = parsed.hunks.map((h) => {
      for (const line of h.lines) {
        if (line.startsWith("+")) additions++;
        else if (line.startsWith("-")) deletions++;
      }
      return {
        oldStart: h.oldStart,
        oldLines: h.oldLines,
        newStart: h.newStart,
        newLines: h.newLines,
        lines: [...h.lines],
      };
    });

    return {
      fileId,
      fromVersion: v1.version,
      toVersion: v2.version,
      status: "modified",
      isBinary: false,
      patch,
      additions,
      deletions,
      hunks,
    };
  }

  // ── Queries & Organizational Views ──

  public listFiles(filter: ListFilesFilter = {}): FileNode[] {
    this.assertTenant(filter.companyId);
    const queryScope = filter.scope
      ? this.validateScope(filter.scope)
      : { level: "company" as const, companyId: this.companyId };

    this.authorizeAction({
      actor: filter.actor,
      action: "files:read",
      scope: queryScope,
    });

    const view: OrgViewFilter = filter.view ?? "all";
    const q = (filter.search ?? filter.q)?.trim().toLowerCase();
    const nowMs = Date.now();
    const effectiveActorId = filter.actor?.actorId ?? filter.actorId;

    const sharedGrantMatchedIds = new Set<string>();
    const crossScopeExemptIds = new Set<string>();

    if (view === "shared_with_me") {
      const isAdminOrExec =
        Boolean(effectiveActorId) &&
        Boolean(this.accessGuard?.isAdminOrExecutiveActor(effectiveActorId!));

      for (const grant of this.shares.values()) {
        if (grant.companyId !== this.companyId) continue;
        if (!this.isShareActive(grant, nowMs)) continue;

        if (grant.granteeActorId && effectiveActorId && grant.granteeActorId !== effectiveActorId) {
          continue;
        }

        const scopeMatchesGrant = grant.targetProjectId
          ? Boolean(filter.scope?.level === "project" && filter.scope.projectId === grant.targetProjectId)
          : Boolean(
              grant.targetWorkspaceId &&
                (filter.scope?.level === "workspace" || filter.scope?.level === "project") &&
                filter.scope.workspaceId === grant.targetWorkspaceId
            );

        let roleMatches = false;
        if (grant.granteeRoleId) {
          if (effectiveActorId && this.accessGuard) {
            const targetFile = this.files.get(grant.fileId);
            if (targetFile) {
              try {
                const dec = this.accessGuard.authorizeSync({
                  actorCtx: filter.actor ?? { actorId: effectiveActorId, companyId: this.companyId },
                  action: "files:read",
                  scope: targetFile.scope,
                  file: targetFile,
                  shares: [grant],
                });
                roleMatches = dec.allowed;
              } catch {
                roleMatches = false;
              }
            }
          }
          if (!roleMatches) continue;
        }

        let scopeTargetMatches = false;
        if (!grant.granteeActorId && !grant.granteeRoleId) {
          if (!grant.targetProjectId && !grant.targetWorkspaceId) {
            scopeTargetMatches = true;
          } else if (!effectiveActorId) {
            scopeTargetMatches = true;
          } else if (isAdminOrExec || scopeMatchesGrant) {
            scopeTargetMatches = true;
          } else if (this.accessGuard) {
            const targetFile = this.files.get(grant.fileId);
            const grantTargetScope: HierarchyScope = grant.targetProjectId
              ? {
                  level: "project",
                  companyId: this.companyId,
                  workspaceId:
                    grant.targetWorkspaceId ??
                    targetFile?.scope.workspaceId ??
                    filter.scope?.workspaceId,
                  projectId: grant.targetProjectId,
                }
              : {
                  level: "workspace",
                  companyId: this.companyId,
                  workspaceId: grant.targetWorkspaceId,
                };
            scopeTargetMatches = this.accessGuard.hasScopedBindingForActor(
              effectiveActorId,
              grantTargetScope
            );
          }
        }

        const actorMatches =
          (grant.granteeActorId !== undefined &&
            (!effectiveActorId || grant.granteeActorId === effectiveActorId)) ||
          scopeTargetMatches;

        if (actorMatches || roleMatches) {
          sharedGrantMatchedIds.add(grant.fileId);
          if (
            scopeMatchesGrant ||
            (!grant.targetProjectId &&
              !grant.targetWorkspaceId &&
              (grant.granteeActorId === effectiveActorId || roleMatches))
          ) {
            crossScopeExemptIds.add(grant.fileId);
          }
        }
      }
    }

    return Array.from(this.files.values())
      .filter((file) => {
        // Cross-project share exemption for shared_with_me view
        if (view === "shared_with_me") {
          if (!sharedGrantMatchedIds.has(file.id)) return false;
          if (!this.matchesScope(file.scope, filter.scope) && !crossScopeExemptIds.has(file.id)) {
            return false;
          }
        } else {
          if (!this.matchesScope(file.scope, filter.scope)) return false;
        }

        if (view === "trash") {
          if (file.deletedAt === null) return false;
        } else if (!filter.includeDeleted) {
          if (file.deletedAt !== null) return false;
        }

        if (view === "generated_outputs") {
          if (!file.isGeneratedOutput) return false;
        } else if (view === "workspaces_tree") {
          if (!file.scope.workspaceId) return false;
        }

        if (
          !filter.includeNestedFolders &&
          filter.folderId !== undefined &&
          file.parentFolderId !== filter.folderId &&
          view === "all" &&
          !q
        ) {
          return false;
        }

        if (filter.category && file.category !== filter.category) return false;
        if (filter.provider && file.provider !== filter.provider) return false;

        if (q) {
          const hay = `${file.name} ${file.path} ${file.category} ${file.ownerActorId}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }

        // Enforce per-file read authorization when auth is enabled (prevents viewer metadata leak)
        if (this.requireAuth && this.accessGuard && filter.actor) {
          try {
            this.accessGuard.authorizeSync({
              actorCtx: filter.actor,
              action: "files:read",
              scope: file.scope,
              file,
              resourceId: file.id,
            });
          } catch {
            return false;
          }
        }

        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((f) => cloneFrozen(f));
  }

  public searchFiles(
    query: string,
    scope?: HierarchyScope,
    actor?: FileAccessActorContext
  ): FileNode[] {
    return this.listFiles({ scope, search: query, includeNestedFolders: true, actor });
  }

  // ── Edit / Rename / Move / Copy / OCC ──

  public async updateFile(fileId: string, updates: UpdateFileInput): Promise<FileNode> {
    this.assertTenant(updates.companyId);

    if (updates.expectedVersion !== undefined) {
      if (!Number.isInteger(updates.expectedVersion) || updates.expectedVersion < 1) {
        throw new FileValidationError(
          `expectedVersion must be a positive integer (got ${String(updates.expectedVersion)})`,
          { fileId, expectedVersion: updates.expectedVersion }
        );
      }
    }

    if (updates.expectedSha256 !== undefined) {
      if (
        typeof updates.expectedSha256 !== "string" ||
        !SHA256_HEX_PATTERN.test(updates.expectedSha256.toLowerCase())
      ) {
        throw new FileValidationError("expectedSha256 must be a 64-character hex SHA-256 digest", {
          expectedSha256: updates.expectedSha256,
        });
      }
    }

    return this.withFileLock(fileId, async () => {
      const existing = this.getFileRaw(fileId);
      const nextScope = updates.targetScope ? this.validateScope(updates.targetScope) : existing.scope;

      const action: FileAction =
        updates.content !== undefined
          ? "files:update"
          : updates.parentFolderId !== undefined || updates.targetScope !== undefined
          ? "files:move"
          : updates.name !== undefined
          ? "files:rename"
          : "files:update";

      this.authorizeAction({
        actor: updates.actor,
        action,
        scope: existing.scope,
        targetScope: updates.targetScope ? nextScope : undefined,
        file: existing,
        resourceId: existing.id,
      });

      if (existing.deletedAt !== null) {
        throw new FileConflictError(
          `Cannot edit or update trashed file "${fileId}"; restore it first`,
          { fileId, details: { deletedAt: existing.deletedAt } }
        );
      }

      if (updates.expectedVersion !== undefined && existing.version !== updates.expectedVersion) {
        this.ledger?.append("FILE_OCC_CONFLICT", { ...existing.scope, fileId, actorId: updates.actorId,
          actionName: action, readKeys: [`files/${fileId}/meta`], writeKeys: [`files/${fileId}/head`] });
        this.occAlerts?.recordContention({
          companyId: this.companyId,
          workspaceId: existing.scope.workspaceId,
          projectId: existing.scope.projectId,
          conflictingOperationId: `file:${fileId}:v${existing.version}`,
          currentOperationId: `file:${fileId}:expected_v${updates.expectedVersion}`,
          conflictingKeys: [`files/${fileId}/meta`, `files/${fileId}/head`],
          conflictingActors: {
            primary: existing.ownerActorId,
            secondary: updates.actorId,
          },
          resolution: "aborted",
          compensationStatus: "OCC expectedVersion mismatch rejected cleanly before mutation.",
        });

        throw new FileConflictError(`OCC version conflict on file "${fileId}"`, {
          fileId,
          expectedVersion: updates.expectedVersion,
          actualVersion: existing.version,
        });
      }

      // Check StateFootprintTracker in-flight overlap
      const lockOpId = `file_update_${randomUUID().slice(0, 8)}`;
      const fp = {
        readKeys: [`files/${fileId}/meta`],
        writeKeys: [`files/${fileId}/meta`, `files/${fileId}/head`],
      };
      for (const [activeOpId, activeFp] of this.inFlightFootprints.entries()) {
        assertFootprintDisjoint(activeFp, fp, activeOpId, lockOpId);
      }
      this.inFlightFootprints.set(lockOpId, fp);
      this.footprintTracker?.beginOperation(lockOpId);
      this.footprintTracker?.recordRead(lockOpId, `files/${fileId}/meta`, existing.version);

      let newlyPutCasHash: string | undefined;
      try {
        const nextName =
          updates.name !== undefined ? sanitizeNodeName(updates.name) : existing.name;
        const nextParentFolderId =
          updates.parentFolderId !== undefined ? updates.parentFolderId : existing.parentFolderId;

        if (nextParentFolderId) {
          const parent = this.folders.get(nextParentFolderId);
          if (!parent || parent.deletedAt !== null) {
            throw new FileNotFoundError(`Target folder "${nextParentFolderId}" not found`, {
              folderId: nextParentFolderId,
            });
          }
          this.assertParentFolderScopeCompatible(parent, nextScope);
        }

        const nextPath = this.computePath(nextParentFolderId, nextName);
        const nextVersion = existing.version + 1;
        const now = new Date().toISOString();

        let nextProviderRef: FileProviderRef = { ...existing.providerRef };
        let nextSize = existing.sizeBytes;
        let nextMime = updates.mimeType || existing.mimeType;
        let newSha256: string | undefined;

        if (updates.content !== undefined) {
          if (PLANNED_PROVIDERS.has(existing.provider)) {
            throw new ExternalSourceNotImplementedError(
              `Storage provider "${existing.provider}" is planned and not implemented for data-plane writes`,
              { provider: existing.provider }
            );
          }

          if (existing.provider === "git_repo" && this.gitProvider && existing.providerRef.repoId) {
            if (updates.commitMessage !== undefined && !updates.commitMessage.trim()) {
              throw new FileValidationError("Git commitMessage cannot be blank or whitespace-only");
            }
            const buf = await contentToBuffer(updates.content);
            newSha256 = createHash("sha256").update(buf).digest("hex");
            if (updates.expectedSha256 && newSha256 !== updates.expectedSha256.toLowerCase()) {
              throw new FileIntegrityError(
                `SHA-256 integrity mismatch: expected ${updates.expectedSha256.toLowerCase()}, got ${newSha256}`,
                { expectedHash: updates.expectedSha256.toLowerCase(), actualHash: newSha256 }
              );
            }
            nextSize = buf.byteLength;

            const branch = updates.branch || existing.providerRef.branch || "main";
            const repoPath = existing.providerRef.repoPath || nextPath.replace(/^\/+/, "");
            const commitMsg =
              updates.commitMessage || updates.message || `Update ${nextName} (v${nextVersion})`;

            const commitRes = await this.gitProvider.writeFilesAndCommit({
              companyId: this.companyId,
              repoId: existing.providerRef.repoId,
              branch,
              files: [{ repoPath, content: buf }],
              message: commitMsg,
              author: {
                name: updates.actorId,
                email: gitRecorderEmail,
              },
              createBranchIfMissing: true,
            });
            nextProviderRef = {
              ...nextProviderRef,
              branch,
              commitOid: commitRes.commitOid,
              repoPath,
            };
          } else if (this.casProvider) {
            const streamable =
              typeof updates.content === "string"
                ? Buffer.from(updates.content, "utf8")
                : updates.content;
            const putRes = await this.casProvider.putObject(this.companyId, {
              keyHint: nextName,
              content: streamable,
              contentType: updates.mimeType || existing.mimeType,
              expectedSha256: updates.expectedSha256,
            });
            newSha256 = putRes.objectHash;
            newlyPutCasHash = putRes.objectHash;
            nextProviderRef = {
              ...nextProviderRef,
              objectHash: putRes.objectHash,
            };
            nextMime = putRes.detectedMimeType;
            nextSize = putRes.sizeBytes;
          }
        }

        const latestExisting = this.files.get(fileId);
        if (!latestExisting || latestExisting.deletedAt !== null) {
          throw new FileConflictError(
            `File "${fileId}" was deleted or removed concurrently during update`,
            { fileId }
          );
        }

        const updated: FileNode = cloneFrozen({
          ...JSON.parse(JSON.stringify(existing)),
          scope: nextScope,
          name: nextName,
          parentFolderId: nextParentFolderId,
          path: nextPath,
          category: updates.category ?? existing.category,
          mimeType: nextMime,
          sizeBytes: nextSize,
          providerRef: nextProviderRef,
          version: nextVersion,
          updatedAt: now,
        });

        this.footprintTracker?.recordWrite(lockOpId, `files/${fileId}/meta`, {
          before: { version: existing.version, name: existing.name, path: existing.path },
          after: { version: nextVersion, name: nextName, path: nextPath },
        });
        this.footprintTracker?.recordWrite(lockOpId, `files/${fileId}/head`, {
          before: existing.providerRef,
          after: nextProviderRef,
        });
        try {
          this.footprintTracker?.completeOperation(lockOpId);
        } catch {
          // ignore
        }

        const audit = this.recordAudit({
          fileId,
          actorId: updates.actorId,
          actorType: updates.actorType,
          action: "update_file",
          scope: nextScope,
          metadata: {
            version: nextVersion,
            name: nextName,
            path: nextPath,
            branch: nextProviderRef.branch,
            commitOid: nextProviderRef.commitOid,
            contentUpdated: updates.content !== undefined,
          },
        });

        const prevVersions = this.versions.get(fileId) ?? [];
        const latestSha =
          newSha256 ??
          prevVersions[prevVersions.length - 1]?.contentSha256 ??
          existing.providerRef.objectHash ??
          createHash("sha256").update(fileId).digest("hex");

        const ver: FileVersion = cloneFrozen(
          FileVersionSchema.parse({
            id: `ver_${randomUUID().slice(0, 12)}`,
            fileId,
            companyId: this.companyId,
            version: nextVersion,
            sizeBytes: nextSize,
            contentSha256: latestSha,
            commitOid: nextProviderRef.commitOid,
            branch: nextProviderRef.branch,
            authorActorId: updates.actorId,
            authorActorType: updates.actorType ?? "human",
            message:
              updates.commitMessage || updates.message || `Updated metadata (v${nextVersion})`,
            ledgerSequence: audit.ledgerSequence,
            createdAt: now,
          })
        );

        if (this.store) {
          await Promise.all([
            this.store.putFile(updated),
            this.store.appendVersion(ver),
          ]);
          await this.store.flush();
        } else {
          this.files.set(fileId, updated);
          this.versions.set(fileId, [...prevVersions, ver]);
        }
        newlyPutCasHash = undefined;

        this.emitFileEvent({
          action: "updated",
          actorId: updates.actorId,
          scope: nextScope,
          fileId,
          version: nextVersion,
          file: updated,
          metadata: {
            branch: nextProviderRef.branch,
            commitOid: nextProviderRef.commitOid,
            sha256: latestSha,
          },
        });

        return cloneFrozen(updated);
      } catch (err) {
        if (newlyPutCasHash && this.casProvider && !this.isObjectHashReferenced(newlyPutCasHash)) {
          await this.casProvider.deleteObject(this.companyId, newlyPutCasHash).catch(() => false);
        }
        this.footprintTracker?.abortOperation(lockOpId);
        throw err;
      } finally {
        this.inFlightFootprints.delete(lockOpId);
      }
    });
  }

  public async renameFile(
    fileId: string,
    name: string,
    actorId: string,
    expectedVersion?: number,
    actor?: FileAccessActorContext
  ): Promise<FileNode> {
    const cleanName = sanitizeNodeName(name);
    return this.updateFile(fileId, {
      name: cleanName,
      actorId,
      expectedVersion,
      actor,
      message: `Renamed to ${cleanName}`,
    });
  }

  public async moveFile(
    fileId: string,
    targetFolderId: string | null,
    actorId: string,
    opts?: {
      targetScope?: HierarchyScope;
      expectedVersion?: number;
      actor?: FileAccessActorContext;
    }
  ): Promise<FileNode> {
    return this.updateFile(fileId, {
      parentFolderId: targetFolderId,
      targetScope: opts?.targetScope,
      actorId,
      expectedVersion: opts?.expectedVersion,
      actor: opts?.actor,
      message: targetFolderId ? `Moved to folder ${targetFolderId}` : "Moved to root",
    });
  }

  public async copyFile(
    fileId: string,
    targetFolderIdOrOpts: string | null | CopyFileOptions,
    actorIdArg?: string,
    newNameArg?: string
  ): Promise<FileNode> {
    const opts: CopyFileOptions =
      typeof targetFolderIdOrOpts === "object" && targetFolderIdOrOpts !== null
        ? targetFolderIdOrOpts
        : {
            targetFolderId: targetFolderIdOrOpts,
            actorId: actorIdArg ?? "system",
            newName: newNameArg,
          };

    const source = this.getFile(fileId, opts.actor);
    if (source.deletedAt !== null) {
      throw new FileConflictError(`Cannot copy trashed file "${fileId}"; restore it first`, {
        fileId,
      });
    }

    const targetScope = opts.targetScope ? this.validateScope(opts.targetScope) : source.scope;
    this.authorizeAction({
      actor: opts.actor,
      action: "files:copy",
      scope: source.scope,
      targetScope,
      file: source,
      resourceId: source.id,
    });

    const content = await this.getFileContent(fileId, { actor: opts.actor });
    const copyName = opts.newName ? sanitizeNodeName(opts.newName) : `Copy of ${source.name}`;

    return this.createFile({
      companyId: this.companyId,
      scope: targetScope,
      parentFolderId: opts.targetFolderId ?? null,
      name: copyName,
      category: source.category,
      mimeType: source.mimeType,
      content,
      ownerActorId: opts.actorId,
      provider: source.provider,
      sourceId: source.sourceId,
      repoId: source.providerRef.repoId,
      branch: source.providerRef.branch,
      actor: opts.actor,
    });
  }

  // ── Soft Delete / Restore / Hard Delete ──

  public deleteFile(
    fileId: string,
    actorId: string,
    opts?: { expectedVersion?: number; actor?: FileAccessActorContext }
  ): FileNode {
    const existing = this.getFileRaw(fileId);
    this.authorizeAction({
      actor: opts?.actor,
      action: "files:delete",
      scope: existing.scope,
      file: existing,
      resourceId: existing.id,
    });

    if (opts?.expectedVersion !== undefined && existing.version !== opts.expectedVersion) {
      throw new FileConflictError(`OCC version conflict on delete for file "${fileId}"`, {
        fileId,
        expectedVersion: opts.expectedVersion,
        actualVersion: existing.version,
      });
    }

    if (existing.deletedAt !== null) {
      return cloneFrozen(existing);
    }

    const now = new Date().toISOString();
    const deleted: FileNode = cloneFrozen({
      ...JSON.parse(JSON.stringify(existing)),
      deletedAt: now,
      deletedByActorId: actorId,
      updatedAt: now,
    });

    if (this.store) {
      void this.store.putFile(deleted);
    } else {
      this.files.set(fileId, deleted);
    }

    this.recordAudit({
      fileId,
      actorId,
      action: "delete_file",
      scope: existing.scope,
      metadata: { path: existing.path },
    });

    this.emitFileEvent({
      action: "deleted",
      actorId,
      scope: existing.scope,
      fileId,
      version: deleted.version,
      file: deleted,
    });

    return cloneFrozen(deleted);
  }

  public restoreFile(
    fileId: string,
    actorId: string = "system",
    opts?: { expectedVersion?: number; actor?: FileAccessActorContext }
  ): FileNode {
    const existing = this.getFileRaw(fileId);
    this.authorizeAction({
      actor: opts?.actor,
      action: "files:restore",
      scope: existing.scope,
      file: existing,
      resourceId: existing.id,
    });

    if (opts?.expectedVersion !== undefined && existing.version !== opts.expectedVersion) {
      throw new FileConflictError(`OCC version conflict on restore for file "${fileId}"`, {
        fileId,
        expectedVersion: opts.expectedVersion,
        actualVersion: existing.version,
      });
    }

    if (existing.deletedAt === null) {
      return cloneFrozen(existing);
    }

    const now = new Date().toISOString();
    const copy = JSON.parse(JSON.stringify(existing));
    delete copy.deletedByActorId;

    let nextParentFolderId: string | null = copy.parentFolderId;
    if (nextParentFolderId) {
      const parent = this.folders.get(nextParentFolderId);
      if (!parent || parent.deletedAt !== null || !this.isParentScopeCompatible(parent.scope, existing.scope)) {
        nextParentFolderId = null;
      }
    }
    const nextPath = this.computePath(nextParentFolderId, copy.name);

    const restored: FileNode = cloneFrozen({
      ...copy,
      parentFolderId: nextParentFolderId,
      path: nextPath,
      deletedAt: null,
      updatedAt: now,
    });

    if (this.store) {
      void this.store.putFile(restored);
    } else {
      this.files.set(fileId, restored);
    }

    this.recordAudit({
      fileId,
      actorId,
      action: "restore_file",
      scope: existing.scope,
      metadata: { path: nextPath },
    });

    this.emitFileEvent({
      action: "restored",
      actorId,
      scope: existing.scope,
      fileId,
      version: restored.version,
      file: restored,
    });

    return cloneFrozen(restored);
  }

  public async hardDeleteFile(
    fileId: string,
    actorId: string = "system",
    opts?: { actor?: FileAccessActorContext }
  ): Promise<{ deleted: true; fileId: string }> {
    return this.withFileLock(fileId, async () => {
      const existing = this.getFileRaw(fileId);
      this.authorizeAction({
        actor: opts?.actor,
        action: "files:delete",
        scope: existing.scope,
        file: existing,
        resourceId: existing.id,
      });

      if (existing.deletedAt === null) {
        throw new FileConflictError(
          `Cannot hard-delete active file "${fileId}"; move it to trash first`,
          { fileId }
        );
      }

      const candidateHashes = new Set<string>();
      if (existing.providerRef.objectHash) {
        candidateHashes.add(existing.providerRef.objectHash);
      }
      for (const ver of this.versions.get(fileId) ?? []) {
        candidateHashes.add(ver.contentSha256);
      }

      // Detach graph links in graphLinker
      if (this.graphLinker) {
        for (const { link } of this.graphLinker.getLinksForFile(fileId).map((link) => ({ link }))) {
          this.graphLinker.detachLink(link.id);
        }
      }

      if (this.store) {
        await this.store.deleteFileHard(fileId);
      } else {
        this.files.delete(fileId);
        this.versions.delete(fileId);
        for (const [k, v] of this.shares.entries()) {
          if (v.fileId === fileId) this.shares.delete(k);
        }
      }

      // Dedup-safe CAS GC: only remove object if no remaining file, version, or deployment references it
      if (this.casProvider && existing.provider === "managed_cas_local") {
        for (const hash of candidateHashes) {
          if (!this.isObjectHashReferenced(hash)) {
            await this.casProvider.deleteObject(this.companyId, hash).catch(() => false);
          }
        }
      }

      this.recordAudit({
        fileId,
        actorId,
        action: "hard_delete_file",
        scope: existing.scope,
        metadata: { path: existing.path },
      });

      if (this.store) {
        await this.store.flush();
      }

      this.emitFileEvent({
        action: "hard_deleted",
        actorId,
        scope: existing.scope,
        fileId,
      });

      return { deleted: true, fileId };
    });
  }

  private isObjectHashReferenced(objectHash: string): boolean {
    if (this.store) {
      if (this.store.isObjectHashReferenced(objectHash)) return true;
    } else {
      for (const f of this.files.values()) {
        if (f.providerRef.objectHash === objectHash) return true;
      }
      for (const vers of this.versions.values()) {
        if (vers.some((v) => v.contentSha256 === objectHash)) return true;
      }
    }
    for (const dep of this.listDeployments()) {
      if (dep.pinnedContentSha256 === objectHash) return true;
    }
    return false;
  }

  // ── Sharing & Revocation ──

  public shareFile(input: ShareFileInput): FileShareGrant {
    this.assertTenant(input.companyId);
    const file = this.getFileRaw(input.fileId);

    this.authorizeAction({
      actor: input.actor,
      action: "files:share",
      scope: file.scope,
      file,
      resourceId: file.id,
    });

    if (file.deletedAt !== null) {
      throw new FileConflictError("Cannot share a trashed file", { fileId: input.fileId });
    }

    const now = new Date().toISOString();
    const candidate: FileShareGrant = {
      id: `share_${randomUUID().slice(0, 12)}`,
      companyId: this.companyId,
      fileId: input.fileId,
      granteeActorId: input.granteeActorId,
      granteeRoleId: input.granteeRoleId,
      targetWorkspaceId: input.targetWorkspaceId,
      targetProjectId: input.targetProjectId,
      permissions: input.permissions,
      grantedByActorId: input.grantedByActorId,
      grantedInScope: input.actor?.enforceScopedRoles ? file.scope : undefined,
      expiresAt: input.expiresAt,
      revokedAt: null,
      createdAt: now,
    };

    const parsed = FileShareGrantSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new FileValidationError(`Invalid FileShareGrant: ${parsed.error.issues[0]?.message}`, {
        issues: parsed.error.issues,
      });
    }

    const frozen = cloneFrozen(parsed.data);
    if (this.store) {
      void this.store.putShare(frozen);
    } else {
      this.shares.set(frozen.id, frozen);
    }

    this.recordAudit({
      fileId: file.id,
      actorId: input.grantedByActorId,
      action: "share_file",
      scope: file.scope,
      metadata: {
        grantId: frozen.id,
        granteeActorId: input.granteeActorId,
        granteeRoleId: input.granteeRoleId,
        targetProjectId: input.targetProjectId,
        permissions: input.permissions,
      },
    });

    this.emitFileEvent({
      action: "shared",
      actorId: input.grantedByActorId,
      scope: file.scope,
      fileId: file.id,
      metadata: { grantId: frozen.id, granteeActorId: input.granteeActorId },
    });

    return cloneFrozen(frozen);
  }

  public revokeShare(
    grantId: string,
    actorId: string = "system",
    opts?: { actor?: FileAccessActorContext }
  ): FileShareGrant {
    const existing = this.shares.get(grantId);
    if (!existing) {
      throw new FileNotFoundError(`Share grant "${grantId}" not found`, {
        companyId: this.companyId,
        grantId,
      });
    }
    this.assertTenant(existing.companyId);

    const file = this.getFileRaw(existing.fileId);
    this.authorizeAction({
      actor: opts?.actor,
      action: "files:revoke_share",
      scope: file.scope,
      file,
      resourceId: file.id,
    });

    const updated: FileShareGrant = cloneFrozen({
      ...JSON.parse(JSON.stringify(existing)),
      revokedAt: new Date().toISOString(),
    });

    if (this.store) {
      void this.store.putShare(updated);
    } else {
      this.shares.set(grantId, updated);
    }

    this.recordAudit({
      fileId: file.id,
      actorId,
      action: "revoke_share",
      scope: file.scope,
      metadata: { grantId },
    });

    this.emitFileEvent({
      action: "share_revoked",
      actorId,
      scope: file.scope,
      fileId: file.id,
      metadata: { grantId },
    });

    return cloneFrozen(updated);
  }

  public listSharesForFile(fileId: string, actor?: FileAccessActorContext): FileShareGrant[] {
    this.getFile(fileId, actor);
    return this.listSharesForFileInternal(fileId).map((s) => cloneFrozen(s));
  }

  public getVersionHistory(fileId: string, actor?: FileAccessActorContext): FileVersion[] {
    this.getFile(fileId, actor);
    return (this.versions.get(fileId) ?? [])
      .slice()
      .sort((a, b) => b.version - a.version)
      .map((v) => cloneFrozen(v));
  }

  // ── Enterprise Graph Links ──

  public getGraphLinks(
    fileId: string,
    actor?: FileAccessActorContext
  ): Array<{ link: EnterpriseGraphLink; resolved: ResolvedGraphTarget }> {
    this.getFile(fileId, actor);
    if (!this.graphLinker) return [];
    return this.graphLinker.resolveLinksForFile(fileId);
  }

  public attachGraphLink(
    input: AttachGraphLinkInput,
    options: { verifyTarget?: boolean; actor?: FileAccessActorContext } = {}
  ): EnterpriseGraphLink {
    const file = this.getFileRaw(input.fileId);
    this.authorizeAction({
      actor: options.actor,
      action: "files:link_graph",
      scope: file.scope,
      file,
      resourceId: file.id,
    });

    if (!this.graphLinker) {
      throw new FileValidationError("EnterpriseGraphLinker is not configured on UnifiedFileService");
    }

    const link = this.graphLinker.attachLink(
      { ...input, companyId: this.companyId },
      { verifyTarget: options.verifyTarget }
    );

    if (this.store) {
      void this.store.putGraphLink(link);
    }

    this.recordAudit({
      fileId: file.id,
      actorId: input.createdByActorId,
      action: "attach_graph_link",
      scope: file.scope,
      metadata: {
        linkId: link.id,
        targetType: link.targetType,
        targetId: link.targetId,
        relation: link.relation,
      },
    });

    this.emitFileEvent({
      action: "graph_linked",
      actorId: input.createdByActorId,
      scope: file.scope,
      fileId: file.id,
      metadata: { linkId: link.id, targetType: link.targetType, targetId: link.targetId },
    });

    return link;
  }

  public detachGraphLink(
    linkId: string,
    actorId: string = "system",
    opts?: { actor?: FileAccessActorContext }
  ): boolean {
    if (!this.graphLinker) return false;

    const existingLink = this.store?.graphLinks.get(linkId);
    if (existingLink) {
      const file = this.getFileRaw(existingLink.fileId);
      this.authorizeAction({
        actor: opts?.actor,
        action: "files:link_graph",
        scope: file.scope,
        file,
        resourceId: file.id,
      });
    } else if (this.requireAuth && this.accessGuard) {
      // Find link by scanning graphLinker across files if store wasn't attached
      for (const f of this.files.values()) {
        const match = this.graphLinker.getLinksForFile(f.id).find((l) => l.id === linkId);
        if (match) {
          this.authorizeAction({
            actor: opts?.actor,
            action: "files:link_graph",
            scope: f.scope,
            file: f,
            resourceId: f.id,
          });
          break;
        }
      }
    }

    const detached = this.graphLinker.detachLink(linkId);
    if (detached && this.store) {
      void this.store.deleteGraphLink(linkId);
    }
    if (detached && existingLink) {
      const file = this.files.get(existingLink.fileId);
      if (file) {
        this.recordAudit({
          fileId: file.id,
          actorId,
          action: "detach_graph_link",
          scope: file.scope,
          metadata: { linkId },
        });
      }
    }
    return detached;
  }

  // ── Storage Sources & Deployments ──

  public registerStorageSource(
    input: RegisterStorageSourceInput & { actor?: FileAccessActorContext },
    actor?: FileAccessActorContext
  ): StorageSource {
    const resolvedActor = actor ?? input.actor;
    this.assertTenant(input.companyId);
    this.authorizeAction({
      actor: resolvedActor,
      action: "files:create",
      scope: { level: "company", companyId: this.companyId },
      resourceId: input.id ?? input.name,
    });

    const { actor: _ignoredActor, ...sourceInput } = input;
    const source = this.sourceRegistry.registerSource(sourceInput);
    if (this.store) {
      void this.store.putSource(source);
    }
    return source;
  }

  public listStorageSources(actor?: FileAccessActorContext): StorageSource[] {
    if (actor) {
      this.authorizeAction({
        actor,
        action: "files:read",
        scope: { level: "company", companyId: this.companyId },
      });
    }
    return this.sourceRegistry.listSources(this.companyId);
  }

  public listProviderDescriptors(): ProviderDescriptor[] {
    return this.sourceRegistry.listProviderDescriptors();
  }

  public async promoteDeployment(
    input: Omit<PromoteDeploymentInput, "pinnedContentSha256" | "pinnedVersion"> & {
      pinnedContentSha256?: string;
      pinnedVersion?: number;
      targetEnv: DeploymentTargetEnv;
    },
    actor?: FileAccessActorContext
  ): Promise<DeploymentRecord> {
    const registry = this.deploymentRegistry;
    if (!registry) {
      throw new FileValidationError("DeploymentRegistry is not configured on UnifiedFileService");
    }
    this.assertTenant(input.companyId);

    const scope: HierarchyScope = input.workspaceId
      ? {
          level: "project",
          companyId: this.companyId,
          workspaceId: input.workspaceId,
          projectId: input.projectId,
        }
      : { level: "company", companyId: this.companyId };

    this.authorizeAction({
      actor,
      action: "deployments:promote",
      scope,
      resourceId: input.sourceFileId ?? input.name,
    });

    const sourceId = input.sourceFileId;
    if (!sourceId) throw new DeploymentPinViolationError("Choose a stored file version to promote.");
    return this.withFileLock(sourceId, async () => {
      const sourceFile = this.getFile(sourceId, actor);
      const pinnedVersion = input.pinnedVersion ?? sourceFile.version;
      const targetVer = (this.versions.get(sourceFile.id) ?? []).find(({ version }) => version === pinnedVersion);
      if (!targetVer) throw new DeploymentPinViolationError("The requested source file version does not exist.", { pinnedVersion });
      if ((input.pinnedContentSha256 !== undefined && input.pinnedContentSha256 !== targetVer.contentSha256) ||
          (input.repoId !== undefined && input.repoId !== sourceFile.providerRef.repoId) ||
          (input.repoPath !== undefined && input.repoPath !== sourceFile.providerRef.repoPath) ||
          (input.pinnedCommitOid !== undefined && input.pinnedCommitOid !== targetVer.commitOid) ||
          (input.pinnedBranch !== undefined && input.pinnedBranch !== targetVer.branch)) {
        throw new DeploymentPinViolationError("The pin must match the requested source file version.", { pinnedVersion, sourceFileId: sourceFile.id });
      }

      const fullInput: PromoteDeploymentInput = {
        ...input,
        companyId: this.companyId,
        workspaceId: input.workspaceId ?? sourceFile.scope.workspaceId,
        repoId: sourceFile.providerRef.repoId,
        repoPath: sourceFile.providerRef.repoPath,
        pinnedBranch: targetVer.branch,
        pinnedCommitOid: targetVer.commitOid,
        pinnedContentSha256: targetVer.contentSha256,
        pinnedVersion,
      };

      const dep = await registry.promoteDeploymentVerified(fullInput, {
        casProvider: this.casProvider, gitProvider: this.gitProvider,
      });

      if (this.store) {
        // Also update any previously active records in store that became superseded
        for (const liveDep of registry.listDeployments({
          projectId: dep.projectId,
          targetEnv: dep.targetEnv,
          name: dep.name,
        })) {
          await this.store.putDeployment(liveDep);
        }
        await this.store.flush();
      }
      return dep;
    });
  }

  public listDeployments(projectId?: string, actor?: FileAccessActorContext): DeploymentRecord[] {
    if (actor) {
      this.authorizeAction({
        actor,
        action: "files:read",
        scope: { level: "company", companyId: this.companyId },
      });
    }

    const byId = new Map<string, DeploymentRecord>();
    if (this.store) {
      for (const dep of this.store.deployments.values()) {
        if (!projectId || dep.projectId === projectId) {
          byId.set(dep.id, cloneFrozen(dep));
        }
      }
    }
    if (this.deploymentRegistry) {
      for (const dep of this.deploymentRegistry.listDeployments(
        projectId ? { projectId } : undefined
      )) {
        byId.set(dep.id, cloneFrozen(dep));
      }
    }
    return Array.from(byId.values());
  }

  public listAudits(fileId?: string, actor?: FileAccessActorContext): FileOperationAudit[] {
    if (actor) {
      this.authorizeAction({
        actor,
        action: "files:read",
        scope: { level: "company", companyId: this.companyId },
        resourceId: fileId,
      });
    }
    const items = fileId
      ? this.audits.filter((a) => a.fileId === fileId)
      : this.audits;
    return items.map((a) => cloneFrozen(a));
  }

  public getStats(scope?: HierarchyScope, actor?: FileAccessActorContext): FileStats {
    if (scope) this.assertTenant(scope.companyId);
    const activeFiles = this.listFiles({ scope, view: "all", includeNestedFolders: true, actor });
    const trashFiles = this.listFiles({ scope, view: "trash", includeNestedFolders: true, actor });
    const folders = this.listFolders({ scope, actor });
    const nowMs = Date.now();

    const sharedSet = new Set<string>();
    for (const grant of this.shares.values()) {
      if (this.isShareActive(grant, nowMs)) {
        sharedSet.add(grant.fileId);
      }
    }

    const byCategory: Record<string, number> = {};
    let totalSizeBytes = 0;
    let generatedOutputsCount = 0;
    let sharedCount = 0;

    for (const f of activeFiles) {
      totalSizeBytes += f.sizeBytes;
      byCategory[f.category] = (byCategory[f.category] ?? 0) + 1;
      if (f.isGeneratedOutput) generatedOutputsCount += 1;
      if (sharedSet.has(f.id)) sharedCount += 1;
    }

    return {
      totalFiles: activeFiles.length,
      totalFolders: folders.length,
      totalSizeBytes,
      generatedOutputsCount,
      sharedCount,
      trashCount: trashFiles.length,
      byCategory,
    };
  }

  public getDeploymentRegistry(): DeploymentRegistry | undefined {
    return this.deploymentRegistry;
  }

  public getGraphLinker(): EnterpriseGraphLinker | undefined {
    return this.graphLinker;
  }

  public getCasProvider(): LocalManagedCASProvider | undefined {
    return this.casProvider;
  }

  public getGitProvider(): IsomorphicGitRepoProvider | undefined {
    return this.gitProvider;
  }

  public getSourceRegistry(): ExternalSourceConnectorRegistry {
    return this.sourceRegistry;
  }

  public getStore(): FileControlPlaneStore | undefined {
    return this.store;
  }

  public getAccessGuard(): FileAccessGuard | undefined {
    return this.accessGuard;
  }
}

export { UnifiedFileService as FileService };
