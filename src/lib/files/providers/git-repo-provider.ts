import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { createHash } from "node:crypto";
import git from "isomorphic-git";
import { createTwoFilesPatch, structuredPatch } from "diff";
import { assertNoPathTraversal } from "../../hierarchy/state-paths";
import {
  FileNotFoundError,
  FilePathTraversalError,
  FileValidationError,
  StorageProviderError,
} from "../errors";
import { COMPANY_ID_PATTERN } from "../types";
import type {
  CommitFilesInput,
  CommitFilesResult,
  GitCommitInfo,
  GitFileDiff,
  InitRepoResult,
  IVersionedRepoProvider,
} from "./spi";

const REPO_ID_PATTERN = /^[a-zA-Z0-9._-]+$/;
const OID_PATTERN = /^[a-f0-9]{40,64}$/;

export interface IsomorphicGitRepoProviderOptions {
  baseDir?: string;
}

function resolveDefaultFilesDataDir(): string {
  const filesDir = process.env.ECONARA_FILES_DATA_DIR?.trim();
  if (filesDir) {
    return path.resolve(filesDir);
  }
  const rootDir =
    process.env.ECONARA_DATA_DIR?.trim() || process.env.ECONARA_STORAGE_DIR?.trim();
  if (rootDir) {
    return path.resolve(rootDir, "files");
  }
  return path.resolve(process.cwd(), ".econara-data", "files");
}

function containsTraversalChars(value: string): boolean {
  return (
    value.includes("\0") ||
    value.includes("\\") ||
    value.includes("..")
  );
}

function assertSafeCompanyId(companyId: string): void {
  if (!companyId || typeof companyId !== "string") {
    throw new FileValidationError("companyId must be a non-empty string", { companyId });
  }
  if (containsTraversalChars(companyId) || companyId.includes("/") || companyId === ".") {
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

function assertSafeRepoId(repoId: string): void {
  if (!repoId || typeof repoId !== "string") {
    throw new FileValidationError("repoId must be a non-empty string", { repoId });
  }
  if (
    containsTraversalChars(repoId) ||
    repoId.includes("/") ||
    repoId === "." ||
    repoId === ".." ||
    repoId.startsWith(".") ||
    repoId.endsWith(".")
  ) {
    throw new FilePathTraversalError("Illegal path traversal characters in repoId", { repoId });
  }
  if (!REPO_ID_PATTERN.test(repoId)) {
    throw new FileValidationError(
      "repoId must contain only alphanumeric characters, dots, dashes, or underscores",
      { repoId }
    );
  }
}

function assertSafeBranchName(branch: string): string {
  if (!branch || typeof branch !== "string") {
    throw new FileValidationError("Branch name must be a non-empty string", { branch });
  }
  if (
    branch.toUpperCase() === "HEAD" ||
    branch.toLowerCase().startsWith("refs/") ||
    branch.includes("\0") ||
    branch.includes("..") ||
    branch.includes("~") ||
    branch.includes("^") ||
    branch.includes(":") ||
    branch.includes("\\") ||
    /\s/.test(branch) ||
    branch.startsWith("-") ||
    branch.startsWith("/") ||
    branch.endsWith("/") ||
    branch.endsWith(".lock") ||
    branch === "@" ||
    branch.includes("@{") ||
    branch.includes("//")
  ) {
    throw new FileValidationError(`Invalid Git branch name: "${branch}"`, { branch });
  }
  const segments = branch.split("/");
  if (segments.some((s) => !s || s === "." || s === "..")) {
    throw new FileValidationError(`Invalid Git branch segment in "${branch}"`, { branch });
  }
  return branch;
}

function sanitizeRepoPath(repoPath: string): string {
  if (!repoPath || typeof repoPath !== "string") {
    throw new FileValidationError("repoPath must be a non-empty string", { repoPath });
  }
  try {
    assertNoPathTraversal(repoPath);
  } catch (err) {
    throw new FilePathTraversalError(
      err instanceof Error ? err.message : "Invalid repoPath",
      { repoPath }
    );
  }

  const trimmed = repoPath.replace(/^\/+|\/+$/g, "");
  if (!trimmed) {
    throw new FileValidationError("repoPath cannot be empty after normalization", { repoPath });
  }

  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new FilePathTraversalError(`Illegal segment "${seg}" in repoPath`, { repoPath });
    }
    if (seg.toLowerCase() === ".git") {
      throw new FilePathTraversalError("Access to .git internal metadata path is forbidden", {
        repoPath,
      });
    }
  }

  return trimmed;
}

function isGitUnsafePathError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as any).code;
  const name = (err as any).name;
  return (
    code === "UnsafeFilepathError" ||
    name === "UnsafeFilepathError" ||
    code === "InvalidFilepathError" ||
    name === "InvalidFilepathError"
  );
}

function isBinaryBuffer(buf: Buffer): boolean {
  if (buf.includes(0x00)) {
    return true;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return false;
  } catch {
    return true;
  }
}

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function isGitNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as any).code;
  const name = (err as any).name;
  return code === "NotFoundError" || name === "NotFoundError";
}

/**
 * Git repository provider backed by `isomorphic-git` and `diff`.
 *
 * - Zero shell / child_process spawning (zero shell-injection surface).
 * - Per-repo async write mutex serializing mutations (`.git/index`, `HEAD`).
 * - Pure non-mutating OID reads (`readFileAtRef`, `listFilesAtRef`, `diffRefs`).
 * - Binary diff guard returning structured binary notice instead of garbled output.
 */
export class IsomorphicGitRepoProvider implements IVersionedRepoProvider {
  public readonly kind = "git_repo" as const;
  public readonly implementationStatus = "implemented" as const;

  private readonly rawBaseDir: string;
  private realBaseDirPromise: Promise<string> | null = null;
  private readonly writeLocks = new Map<string, Promise<void>>();

  constructor(options: IsomorphicGitRepoProviderOptions = {}) {
    if (options.baseDir !== undefined) {
      if (typeof options.baseDir !== "string" || !options.baseDir.trim()) {
        throw new FileValidationError("IsomorphicGitRepoProvider requires a non-empty baseDir");
      }
      this.rawBaseDir = path.resolve(options.baseDir);
    } else {
      this.rawBaseDir = resolveDefaultFilesDataDir();
    }
  }

  public getBaseDir(): string {
    return this.rawBaseDir;
  }

  private async getRealBaseDir(): Promise<string> {
    if (!this.realBaseDirPromise) {
      this.realBaseDirPromise = (async () => {
        await fsp.mkdir(this.rawBaseDir, { recursive: true });
        return fsp.realpath(this.rawBaseDir);
      })().catch((err) => {
        this.realBaseDirPromise = null;
        throw err;
      });
    }
    return this.realBaseDirPromise;
  }

  private async withRepoWriteLock<T>(
    companyId: string,
    repoId: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const key = `${companyId}:${repoId}`;
    const prev = this.writeLocks.get(key) ?? Promise.resolve();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const tail = prev.then(() => gate, () => gate);
    this.writeLocks.set(key, tail);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.writeLocks.get(key) === tail) {
        this.writeLocks.delete(key);
      }
    }
  }

  private async resolveRepoDir(
    companyId: string,
    repoId: string,
    createCompanyDir: boolean
  ): Promise<{ companyReposDir: string; repoDir: string }> {
    assertSafeCompanyId(companyId);
    assertSafeRepoId(repoId);

    const realBase = await this.getRealBaseDir();
    const reposRoot = path.join(realBase, "repos");
    const companyReposDir = path.join(reposRoot, companyId);

    if (createCompanyDir) {
      await fsp.mkdir(companyReposDir, { recursive: true });
    }

    if (fs.existsSync(reposRoot)) {
      const st = await fsp.lstat(reposRoot);
      if (st.isSymbolicLink()) {
        throw new FilePathTraversalError("Symlink detected at repos root", { reposRoot });
      }
    }
    if (fs.existsSync(companyReposDir)) {
      const st = await fsp.lstat(companyReposDir);
      if (st.isSymbolicLink()) {
        throw new FilePathTraversalError("Symlink detected at company repos root", {
          companyId,
        });
      }
      const realCompanyDir = await fsp.realpath(companyReposDir);
      if (!realCompanyDir.startsWith(reposRoot + path.sep)) {
        throw new FilePathTraversalError("Company repos directory escapes base root", {
          companyId,
        });
      }
    }

    const repoDir = path.join(companyReposDir, repoId);
    if (fs.existsSync(repoDir)) {
      const st = await fsp.lstat(repoDir);
      if (st.isSymbolicLink()) {
        throw new FilePathTraversalError("Symlink detected at repo directory", {
          companyId,
          repoId,
        });
      }
      const realRepoDir = await fsp.realpath(repoDir);
      if (!realRepoDir.startsWith(companyReposDir + path.sep)) {
        throw new FilePathTraversalError("Repo directory escapes company repos root", {
          companyId,
          repoId,
        });
      }
      return { companyReposDir, repoDir: realRepoDir };
    }

    return { companyReposDir, repoDir };
  }

  private async requireExistingRepo(companyId: string, repoId: string): Promise<string> {
    const { repoDir } = await this.resolveRepoDir(companyId, repoId, false);
    const gitDir = path.join(repoDir, ".git");
    if (!fs.existsSync(gitDir)) {
      throw new FileNotFoundError(`Git repository "${repoId}" not found for company "${companyId}"`, {
        companyId,
        repoId,
      });
    }
    return repoDir;
  }

  private async resolveRefOrOid(repoDir: string, ref: string): Promise<string> {
    if (!ref || typeof ref !== "string") {
      throw new FileValidationError("Git ref must be a non-empty string", { ref });
    }
    if (ref.toUpperCase() !== "HEAD" && !ref.toLowerCase().startsWith("refs/")) {
      try {
        return await git.resolveRef({ fs, dir: repoDir, ref: `refs/heads/${ref}` });
      } catch (err) {
        if (!isGitNotFoundError(err)) {
          throw new StorageProviderError(
            `Failed to resolve Git ref "${ref}": ${err instanceof Error ? err.message : String(err)}`,
            { ref }
          );
        }
      }
    }
    try {
      return await git.resolveRef({ fs, dir: repoDir, ref });
    } catch (err) {
      if (OID_PATTERN.test(ref)) {
        try {
          await git.readCommit({ fs, dir: repoDir, oid: ref });
          return ref;
        } catch {
          throw new FileNotFoundError(`Git commit OID "${ref}" not found`, { ref });
        }
      }
      if (isGitNotFoundError(err)) {
        throw new FileNotFoundError(`Git ref "${ref}" not found`, { ref });
      }
      throw new StorageProviderError(
        `Failed to resolve Git ref "${ref}": ${err instanceof Error ? err.message : String(err)}`,
        { ref }
      );
    }
  }

  private async hasAnyCommits(repoDir: string): Promise<boolean> {
    try {
      await git.resolveRef({ fs, dir: repoDir, ref: "HEAD" });
      return true;
    } catch (err) {
      if (isGitNotFoundError(err)) {
        return false;
      }
      throw err;
    }
  }

  public async initRepo(
    companyId: string,
    repoId: string,
    defaultBranch: string = "main"
  ): Promise<InitRepoResult> {
    const cleanDefaultBranch = assertSafeBranchName(defaultBranch);

    return this.withRepoWriteLock(companyId, repoId, async () => {
      const { repoDir } = await this.resolveRepoDir(companyId, repoId, true);
      const gitDir = path.join(repoDir, ".git");

      if (fs.existsSync(gitDir)) {
        return {
          companyId,
          repoId,
          defaultBranch: cleanDefaultBranch,
          repoDir,
          alreadyInitialized: true,
        };
      }

      await fsp.mkdir(repoDir, { recursive: true });
      await git.init({ fs, dir: repoDir, defaultBranch: cleanDefaultBranch });

      return {
        companyId,
        repoId,
        defaultBranch: cleanDefaultBranch,
        repoDir,
        alreadyInitialized: false,
      };
    });
  }

  public async createBranch(
    companyId: string,
    repoId: string,
    branch: string,
    fromRef?: string
  ): Promise<void> {
    const cleanBranch = assertSafeBranchName(branch);

    return this.withRepoWriteLock(companyId, repoId, async () => {
      const repoDir = await this.requireExistingRepo(companyId, repoId);

      // Fail if branch already exists (check refs/heads/* explicitly so tags cannot collide)
      try {
        await git.resolveRef({ fs, dir: repoDir, ref: `refs/heads/${cleanBranch}` });
        throw new FileValidationError(`Branch "${cleanBranch}" already exists`, {
          companyId,
          repoId,
          branch: cleanBranch,
        });
      } catch (err) {
        if (err instanceof FileValidationError) throw err;
        if (!isGitNotFoundError(err)) throw err;
      }

      const sourceOid = fromRef
        ? await this.resolveRefOrOid(repoDir, fromRef)
        : await this.resolveRefOrOid(repoDir, "HEAD");

      await git.branch({
        fs,
        dir: repoDir,
        ref: cleanBranch,
        object: sourceOid,
        checkout: false,
      });
    });
  }

  public async listBranches(companyId: string, repoId: string): Promise<string[]> {
    const repoDir = await this.requireExistingRepo(companyId, repoId);
    return git.listBranches({ fs, dir: repoDir });
  }

  private async validateRepoTargetPathSafety(repoDir: string, repoPath: string): Promise<void> {
    const segments = repoPath.split("/");
    let current = repoDir;

    // Validate every intermediate directory segment that already exists
    for (let i = 0; i < segments.length - 1; i++) {
      current = path.join(current, segments[i]);
      try {
        const st = await fsp.lstat(current);
        if (st.isSymbolicLink()) {
          throw new FilePathTraversalError("Symlink detected in repository directory path", {
            repoPath,
            segment: segments[i],
          });
        }
        if (!st.isDirectory()) {
          throw new FileValidationError(
            `Parent path segment "${segments[i]}" is not a directory`,
            { repoPath }
          );
        }
        const realCurrent = await fsp.realpath(current);
        if (realCurrent !== repoDir && !realCurrent.startsWith(repoDir + path.sep)) {
          throw new FilePathTraversalError("Target directory path escapes repository root", {
            repoPath,
          });
        }
      } catch (err: any) {
        if (err && err.code === "ENOENT") {
          break;
        }
        throw err;
      }
    }

    // Validate leaf target path if it already exists
    const targetPath = path.join(repoDir, repoPath);
    try {
      const st = await fsp.lstat(targetPath);
      if (st.isSymbolicLink()) {
        throw new FilePathTraversalError("Symlink detected at repository file target", {
          repoPath,
        });
      }
      if (st.isDirectory()) {
        throw new FileValidationError(`Repository target "${repoPath}" is an existing directory`, {
          repoPath,
        });
      }
    } catch (err: any) {
      if (!err || err.code !== "ENOENT") {
        throw err;
      }
    }
  }

  public async writeFilesAndCommit(input: CommitFilesInput): Promise<CommitFilesResult> {
    const cleanBranch = assertSafeBranchName(input.branch);
    if (!input.message || typeof input.message !== "string" || !input.message.trim()) {
      throw new FileValidationError("Commit message must be a non-empty string");
    }
    if (!input.author?.name || !input.author?.email) {
      throw new FileValidationError("Commit author name and email are required");
    }
    if (!Array.isArray(input.files) || input.files.length === 0) {
      throw new FileValidationError("writeFilesAndCommit requires at least one file");
    }

    const sanitizedFiles = input.files.map((f) => ({
      repoPath: sanitizeRepoPath(f.repoPath),
      buffer:
        typeof f.content === "string"
          ? Buffer.from(f.content, "utf8")
          : Buffer.isBuffer(f.content)
          ? f.content
          : Buffer.from(f.content),
    }));

    // Pre-validate intra-batch path uniqueness and ancestor-vs-file disjointness before touching disk or .git/index
    const seenFiles = new Set<string>();
    const seenDirs = new Set<string>();
    for (const file of sanitizedFiles) {
      if (seenFiles.has(file.repoPath)) {
        throw new FileValidationError(
          `Duplicate repository file path in commit batch: "${file.repoPath}"`,
          { repoPath: file.repoPath }
        );
      }
      if (seenDirs.has(file.repoPath)) {
        throw new FileValidationError(
          `Repository file path "${file.repoPath}" collides with a parent directory in the same commit batch`,
          { repoPath: file.repoPath }
        );
      }
      seenFiles.add(file.repoPath);

      const segments = file.repoPath.split("/");
      let prefix = "";
      for (let i = 0; i < segments.length - 1; i++) {
        prefix = prefix ? `${prefix}/${segments[i]}` : segments[i];
        if (seenFiles.has(prefix)) {
          throw new FileValidationError(
            `Repository file path "${file.repoPath}" collides with file "${prefix}" in the same commit batch`,
            { repoPath: file.repoPath, conflictingPath: prefix }
          );
        }
        seenDirs.add(prefix);
      }
    }

    return this.withRepoWriteLock(input.companyId, input.repoId, async () => {
      const repoDir = await this.requireExistingRepo(input.companyId, input.repoId);
      const hasCommits = await this.hasAnyCommits(repoDir);

      // Pre-validate all target paths & symlinks before touching branch/working tree or writing any file
      for (const file of sanitizedFiles) {
        await this.validateRepoTargetPathSafety(repoDir, file.repoPath);
      }

      const branchRef = `refs/heads/${cleanBranch}`;
      let branchExists = false;
      try {
        await git.resolveRef({ fs, dir: repoDir, ref: branchRef });
        branchExists = true;
      } catch (err) {
        if (!isGitNotFoundError(err)) throw err;
      }

      if (branchExists) {
        await git.checkout({ fs, dir: repoDir, ref: branchRef, force: true });
        await git.writeRef({
          fs,
          dir: repoDir,
          ref: "HEAD",
          value: branchRef,
          symbolic: true,
          force: true,
        });
      } else if (!hasCommits) {
        if (input.createBranchIfMissing === false) {
          throw new FileNotFoundError(`Branch "${cleanBranch}" does not exist on unborn repo`, {
            companyId: input.companyId,
            repoId: input.repoId,
            branch: cleanBranch,
          });
        }
        // Point unborn HEAD to requested initial branch
        await fsp.writeFile(path.join(repoDir, ".git", "HEAD"), `ref: ${branchRef}\n`, "utf8");
      } else {
        if (input.createBranchIfMissing === false) {
          throw new FileNotFoundError(`Branch "${cleanBranch}" does not exist`, {
            companyId: input.companyId,
            repoId: input.repoId,
            branch: cleanBranch,
          });
        }
        await git.branch({ fs, dir: repoDir, ref: cleanBranch, checkout: false });
        await git.checkout({ fs, dir: repoDir, ref: branchRef, force: true });
        await git.writeRef({
          fs,
          dir: repoDir,
          ref: "HEAD",
          value: branchRef,
          symbolic: true,
          force: true,
        });
      }

      // Re-validate all target paths after branch checkout and BEFORE any fsp.writeFile
      for (const file of sanitizedFiles) {
        await this.validateRepoTargetPathSafety(repoDir, file.repoPath);
      }

      const committedFiles: CommitFilesResult["files"] = [];
      for (const file of sanitizedFiles) {
        const targetPath = path.join(repoDir, file.repoPath);
        const targetDir = path.dirname(targetPath);
        await fsp.mkdir(targetDir, { recursive: true });

        // Verify resolved directory stays inside repoDir (no symlink escape)
        const realTargetDir = await fsp.realpath(targetDir);
        if (realTargetDir !== repoDir && !realTargetDir.startsWith(repoDir + path.sep)) {
          throw new FilePathTraversalError("Target file path escapes repository root", {
            repoPath: file.repoPath,
          });
        }

        await fsp.writeFile(targetPath, file.buffer);
        try {
          await git.add({ fs, dir: repoDir, filepath: file.repoPath });
        } catch (err) {
          if (isGitUnsafePathError(err)) {
            throw new FilePathTraversalError(
              `Unsafe repository file path "${file.repoPath}"`,
              { repoPath: file.repoPath }
            );
          }
          throw err;
        }

        committedFiles.push({
          repoPath: file.repoPath,
          contentSha256: sha256Hex(file.buffer),
          sizeBytes: file.buffer.byteLength,
        });
      }

      const timestamp = input.author.timestamp ?? Math.floor(Date.now() / 1000);
      const authorMeta = {
        name: input.author.name,
        email: input.author.email,
        timestamp,
        timezoneOffset: 0,
      };

      const commitOid = await git.commit({
        fs,
        dir: repoDir,
        message: input.message,
        author: authorMeta,
        committer: authorMeta,
      });

      return {
        companyId: input.companyId,
        repoId: input.repoId,
        branch: cleanBranch,
        commitOid,
        files: committedFiles,
      };
    });
  }

  public async readFileAtRef(
    companyId: string,
    repoId: string,
    ref: string,
    repoPath: string
  ): Promise<{ content: Buffer; contentSha256: string; commitOid: string; blobOid: string }> {
    const cleanPath = sanitizeRepoPath(repoPath);
    const repoDir = await this.requireExistingRepo(companyId, repoId);
    const commitOid = await this.resolveRefOrOid(repoDir, ref);

    try {
      const { blob, oid: blobOid } = await git.readBlob({
        fs,
        dir: repoDir,
        oid: commitOid,
        filepath: cleanPath,
      });
      const content = Buffer.from(blob);
      return {
        content,
        contentSha256: sha256Hex(content),
        commitOid,
        blobOid,
      };
    } catch (err) {
      if (isGitUnsafePathError(err)) {
        throw new FilePathTraversalError(
          `Unsafe repository file path "${cleanPath}"`,
          { companyId, repoId, ref, repoPath: cleanPath }
        );
      }
      if (isGitNotFoundError(err)) {
        throw new FileNotFoundError(
          `File "${cleanPath}" not found at ref "${ref}" in repo "${repoId}"`,
          { companyId, repoId, ref, repoPath: cleanPath }
        );
      }
      throw new StorageProviderError(
        `Failed to read blob "${cleanPath}" at "${ref}": ${err instanceof Error ? err.message : String(err)}`,
        { companyId, repoId, ref, repoPath: cleanPath }
      );
    }
  }

  public async listFilesAtRef(
    companyId: string,
    repoId: string,
    ref: string = "HEAD"
  ): Promise<string[]> {
    const repoDir = await this.requireExistingRepo(companyId, repoId);
    const hasCommits = await this.hasAnyCommits(repoDir);
    if (!hasCommits) {
      return [];
    }
    const commitOid = await this.resolveRefOrOid(repoDir, ref);
    const files = await git.listFiles({ fs, dir: repoDir, ref: commitOid });
    return [...files].sort();
  }

  public async listCommits(
    companyId: string,
    repoId: string,
    ref: string = "HEAD",
    depth: number = 50
  ): Promise<GitCommitInfo[]> {
    if (depth !== undefined && (!Number.isInteger(depth) || depth <= 0)) {
      throw new FileValidationError("listCommits depth must be a positive integer", { depth });
    }
    const repoDir = await this.requireExistingRepo(companyId, repoId);
    const hasCommits = await this.hasAnyCommits(repoDir);
    if (!hasCommits) {
      return [];
    }

    let commitOid: string;
    try {
      commitOid = await this.resolveRefOrOid(repoDir, ref);
    } catch (err) {
      if (ref === "HEAD" && err instanceof FileNotFoundError) {
        return [];
      }
      throw err;
    }

    const commits = await git.log({ fs, dir: repoDir, ref: commitOid, depth });
    return commits.map((c) => ({
      oid: c.oid,
      message: c.commit.message.replace(/\n$/, ""),
      author: {
        name: c.commit.author.name,
        email: c.commit.author.email,
        timestamp: c.commit.author.timestamp,
      },
      parents: [...c.commit.parent],
      timestampIso: new Date(c.commit.author.timestamp * 1000).toISOString(),
    }));
  }

  public async diffRefs(
    companyId: string,
    repoId: string,
    fromRef: string,
    toRef: string,
    repoPath?: string
  ): Promise<GitFileDiff[]> {
    const repoDir = await this.requireExistingRepo(companyId, repoId);
    const fromOid = await this.resolveRefOrOid(repoDir, fromRef);
    const toOid = await this.resolveRefOrOid(repoDir, toRef);

    const targetPaths: string[] = repoPath
      ? [sanitizeRepoPath(repoPath)]
      : Array.from(
          new Set([
            ...(await git.listFiles({ fs, dir: repoDir, ref: fromOid })),
            ...(await git.listFiles({ fs, dir: repoDir, ref: toOid })),
          ])
        ).sort();

    const readOptionalBlob = async (oid: string, filepath: string): Promise<Buffer | null> => {
      try {
        const { blob } = await git.readBlob({ fs, dir: repoDir, oid, filepath });
        return Buffer.from(blob);
      } catch (err) {
        if (isGitNotFoundError(err)) {
          return null;
        }
        throw err;
      }
    };

    const diffs: GitFileDiff[] = [];

    for (const p of targetPaths) {
      const fromBuf = await readOptionalBlob(fromOid, p);
      const toBuf = await readOptionalBlob(toOid, p);

      if (fromBuf === null && toBuf === null) {
        if (repoPath) {
          throw new FileNotFoundError(
            `File "${p}" does not exist in either "${fromRef}" or "${toRef}"`,
            { companyId, repoId, fromRef, toRef, repoPath: p }
          );
        }
        continue;
      }

      if (fromBuf !== null && toBuf !== null && Buffer.compare(fromBuf, toBuf) === 0) {
        if (repoPath) {
          diffs.push({
            repoPath: p,
            status: "unchanged",
            isBinary: isBinaryBuffer(fromBuf),
            patch: "",
            additions: 0,
            deletions: 0,
            hunks: [],
          });
        }
        continue;
      }

      const status: GitFileDiff["status"] =
        fromBuf === null ? "added" : toBuf === null ? "deleted" : "modified";

      const binary =
        (fromBuf !== null && isBinaryBuffer(fromBuf)) ||
        (toBuf !== null && isBinaryBuffer(toBuf));

      if (binary) {
        diffs.push({
          repoPath: p,
          status,
          isBinary: true,
          patch: "Binary files differ",
          additions: 0,
          deletions: 0,
          hunks: [],
        });
        continue;
      }

      const oldText = fromBuf ? fromBuf.toString("utf8") : "";
      const newText = toBuf ? toBuf.toString("utf8") : "";

      const patch = createTwoFilesPatch(`a/${p}`, `b/${p}`, oldText, newText, fromRef, toRef);
      const parsed = structuredPatch(`a/${p}`, `b/${p}`, oldText, newText, fromRef, toRef);

      let additions = 0;
      let deletions = 0;
      const hunks = parsed.hunks.map((h) => {
        for (const line of h.lines) {
          if (line.startsWith("+")) additions += 1;
          else if (line.startsWith("-")) deletions += 1;
        }
        return {
          oldStart: h.oldStart,
          oldLines: h.oldLines,
          newStart: h.newStart,
          newLines: h.newLines,
          lines: [...h.lines],
        };
      });

      diffs.push({
        repoPath: p,
        status,
        isBinary: false,
        patch,
        additions,
        deletions,
        hunks,
      });
    }

    return diffs;
  }
}
