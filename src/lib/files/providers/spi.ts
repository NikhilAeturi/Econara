import type { Readable } from "node:stream";
import type { ImplementationStatus, StorageProviderKind } from "../types";

// ── Object / CAS Storage SPI ──

export interface PutObjectInput {
  keyHint?: string;
  content: Uint8Array | Buffer | ReadableStream<Uint8Array> | Readable;
  contentType?: string;
  expectedSha256?: string;
}

export interface PutObjectResult {
  objectHash: string;
  sizeBytes: number;
  detectedMimeType: string;
  storageKey: string;
}

export interface ObjectHead {
  objectHash: string;
  sizeBytes: number;
  exists: boolean;
  storageKey: string;
}

export interface ByteRange {
  start?: number;
  end?: number;
}

export interface GetObjectStreamResult {
  stream: ReadableStream<Uint8Array>;
  sizeBytes: number;
  contentLength: number;
  rangeStart: number;
  rangeEnd: number;
  isPartial: boolean;
}

export interface IFileStorageProvider {
  readonly kind: StorageProviderKind;
  readonly implementationStatus: ImplementationStatus;

  putObject(companyId: string, input: PutObjectInput): Promise<PutObjectResult>;
  getObjectStream(
    companyId: string,
    objectHash: string,
    range?: ByteRange
  ): Promise<GetObjectStreamResult>;
  getObjectBuffer(companyId: string, objectHash: string): Promise<Buffer>;
  headObject(companyId: string, objectHash: string): Promise<ObjectHead>;
  deleteObject(companyId: string, objectHash: string): Promise<boolean>;
  listObjects(companyId: string): Promise<string[]>;
}

// ── Versioned Git Repository SPI ──

export interface GitAuthor {
  name: string;
  email: string;
  timestamp?: number;
}

export interface GitCommitInfo {
  oid: string;
  message: string;
  author: {
    name: string;
    email: string;
    timestamp: number;
  };
  parents: string[];
  timestampIso: string;
}

export interface GitDiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface GitFileDiff {
  repoPath: string;
  status: "added" | "modified" | "deleted" | "unchanged";
  isBinary: boolean;
  patch: string;
  additions: number;
  deletions: number;
  hunks: GitDiffHunk[];
}

export interface InitRepoResult {
  companyId: string;
  repoId: string;
  defaultBranch: string;
  repoDir: string;
  alreadyInitialized: boolean;
}

export interface CommitFileEntry {
  repoPath: string;
  content: string | Uint8Array | Buffer;
}

export interface CommitFilesInput {
  companyId: string;
  repoId: string;
  branch: string;
  files: CommitFileEntry[];
  message: string;
  author: GitAuthor;
  createBranchIfMissing?: boolean;
}

export interface CommitFilesResult {
  companyId: string;
  repoId: string;
  branch: string;
  commitOid: string;
  files: Array<{
    repoPath: string;
    contentSha256: string;
    sizeBytes: number;
  }>;
}

export interface IVersionedRepoProvider {
  readonly kind: "git_repo";
  readonly implementationStatus: "implemented";

  initRepo(
    companyId: string,
    repoId: string,
    defaultBranch?: string
  ): Promise<InitRepoResult>;
  createBranch(
    companyId: string,
    repoId: string,
    branch: string,
    fromRef?: string
  ): Promise<void>;
  listBranches(companyId: string, repoId: string): Promise<string[]>;
  writeFilesAndCommit(input: CommitFilesInput): Promise<CommitFilesResult>;
  readFileAtRef(
    companyId: string,
    repoId: string,
    ref: string,
    repoPath: string
  ): Promise<{
    content: Buffer;
    contentSha256: string;
    commitOid: string;
    blobOid: string;
  }>;
  listFilesAtRef(companyId: string, repoId: string, ref: string): Promise<string[]>;
  listCommits(
    companyId: string,
    repoId: string,
    ref?: string,
    depth?: number
  ): Promise<GitCommitInfo[]>;
  diffRefs(
    companyId: string,
    repoId: string,
    fromRef: string,
    toRef: string,
    repoPath?: string
  ): Promise<GitFileDiff[]>;
}
