import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { fileTypeFromBuffer } from "file-type";
import { lookup as mimeLookup } from "mime-types";
import {
  FileIntegrityError,
  FileNotFoundError,
  FilePathTraversalError,
  FileRangeError,
  FileValidationError,
  StorageProviderError,
} from "../errors";
import { COMPANY_ID_PATTERN, SHA256_HEX_PATTERN } from "../types";
import type {
  ByteRange,
  GetObjectStreamResult,
  IFileStorageProvider,
  ObjectHead,
  PutObjectInput,
  PutObjectResult,
} from "./spi";

const MAX_SNIFF_BYTES = 4100;
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export interface LocalManagedCASProviderOptions {
  baseDir?: string;
}

export function resolveDefaultFilesDataDir(): string {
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

function containsTraversalTokens(value: string): boolean {
  return (
    value.includes("\0") ||
    value.includes("\\") ||
    value.includes("/") ||
    value.includes("..") ||
    value === "."
  );
}

function assertSafeCompanyId(companyId: string): void {
  if (!companyId || typeof companyId !== "string") {
    throw new FileValidationError("companyId must be a non-empty string", { companyId });
  }
  if (containsTraversalTokens(companyId)) {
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

function assertValidObjectHash(objectHash: string): string {
  if (!objectHash || typeof objectHash !== "string") {
    throw new FileValidationError("objectHash must be a non-empty string", { objectHash });
  }
  if (containsTraversalTokens(objectHash)) {
    throw new FilePathTraversalError("Illegal path traversal characters in objectHash", {
      objectHash,
    });
  }
  if (!SHA256_HEX_PATTERN.test(objectHash)) {
    throw new FileValidationError(
      "objectHash must be a 64-character lowercase SHA-256 hex digest",
      { objectHash }
    );
  }
  return objectHash;
}

function isUtf8Text(buf: Buffer): boolean {
  if (buf.length === 0) return true;
  if (buf.includes(0x00)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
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

function nodeReadStreamToWeb(readStream: fs.ReadStream): ReadableStream<Uint8Array> {
  let closedOrCancelled = false;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      readStream.on("data", (chunk: Buffer | string) => {
        if (closedOrCancelled) return;
        const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        controller.enqueue(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
        if ((controller.desiredSize ?? 0) <= 0) {
          readStream.pause();
        }
      });

      readStream.once("end", () => {
        if (!closedOrCancelled) {
          closedOrCancelled = true;
          controller.close();
        }
      });

      readStream.once("error", (err) => {
        if (!closedOrCancelled) {
          closedOrCancelled = true;
          controller.error(err);
        }
      });
    },
    pull() {
      if (!closedOrCancelled && readStream.isPaused()) {
        readStream.resume();
      }
    },
    cancel() {
      closedOrCancelled = true;
      readStream.destroy();
    },
  });
}

/**
 * Local Content-Addressed Storage (CAS) object provider.
 *
 * Disk layout: `<realpath(baseDir)>/cas/<companyId>/<sha256[0..1]>/<sha256>`
 * - Zero cloud credentials required.
 * - Isolated from WAL/snapshot files (`ledger.wal`, `snapshot.latest.json`).
 * - Atomic temp-write + fsync + rename with streaming SHA-256 verification.
 * - Strict tenant partitioning, symlink detection, and realpath containment.
 */
export class LocalManagedCASProvider implements IFileStorageProvider {
  public readonly kind = "managed_cas_local" as const;
  public readonly implementationStatus = "implemented" as const;

  private readonly rawBaseDir: string;
  private realBaseDirPromise: Promise<string> | null = null;

  constructor(options: LocalManagedCASProviderOptions = {}) {
    if (options.baseDir !== undefined) {
      if (typeof options.baseDir !== "string" || !options.baseDir.trim()) {
        throw new FileValidationError("LocalManagedCASProvider requires a non-empty baseDir");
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

  private async assertNotSymlinkIfExists(targetPath: string): Promise<fs.Stats | null> {
    try {
      const st = await fsp.lstat(targetPath);
      if (st.isSymbolicLink()) {
        throw new FilePathTraversalError(
          "Symlink detected inside CAS storage directory; refusing access",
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

  private async resolveCompanyCasDir(companyId: string, createIfMissing: boolean): Promise<string> {
    assertSafeCompanyId(companyId);
    const realBase = await this.getRealBaseDir();
    const casRoot = path.join(realBase, "cas");
    const companyCasDir = path.join(casRoot, companyId);

    if (createIfMissing) {
      await fsp.mkdir(casRoot, { recursive: true });
      await this.assertNotSymlinkIfExists(casRoot);
      await fsp.mkdir(companyCasDir, { recursive: true });
    }

    const casSt = await this.assertNotSymlinkIfExists(casRoot);
    if (casSt && !casSt.isDirectory()) {
      throw new StorageProviderError("CAS root path is not a directory", { casRoot });
    }

    const companySt = await this.assertNotSymlinkIfExists(companyCasDir);
    if (!companySt) {
      return companyCasDir;
    }
    if (!companySt.isDirectory()) {
      throw new StorageProviderError("Tenant CAS root path is not a directory", { companyCasDir });
    }

    const realCompanyDir = await fsp.realpath(companyCasDir);
    const expectedPrefix = casRoot + path.sep;
    if (!realCompanyDir.startsWith(expectedPrefix)) {
      throw new FilePathTraversalError("Tenant CAS directory escapes CAS base root", {
        companyId,
      });
    }

    return realCompanyDir;
  }

  private async resolveObjectPath(
    companyId: string,
    objectHash: string
  ): Promise<{ companyCasDir: string; shardDir: string; objectPath: string; storageKey: string }> {
    const cleanHash = assertValidObjectHash(objectHash);
    const companyCasDir = await this.resolveCompanyCasDir(companyId, false);
    const shard = cleanHash.slice(0, 2);
    const shardDir = path.join(companyCasDir, shard);
    const objectPath = path.join(shardDir, cleanHash);
    const storageKey = `cas/${companyId}/${shard}/${cleanHash}`;

    const shardSt = await this.assertNotSymlinkIfExists(shardDir);
    if (shardSt && !shardSt.isDirectory()) {
      throw new StorageProviderError("CAS shard path is not a directory", { shardDir });
    }

    const objSt = await this.assertNotSymlinkIfExists(objectPath);
    if (objSt) {
      if (!objSt.isFile()) {
        throw new StorageProviderError("CAS object path is not a regular file", { objectPath });
      }
      const realTarget = await fsp.realpath(objectPath);
      if (!realTarget.startsWith(companyCasDir + path.sep)) {
        throw new FilePathTraversalError("CAS object path escapes tenant CAS root", {
          companyId,
          objectHash: cleanHash,
        });
      }
    }

    return { companyCasDir, shardDir, objectPath, storageKey };
  }

  private async detectMimeType(
    headBuffer: Buffer,
    keyHint?: string,
    contentType?: string
  ): Promise<string> {
    const explicit =
      contentType && contentType.trim().length > 0 ? contentType.trim() : undefined;

    if (headBuffer.length > 0) {
      const sniffed = await fileTypeFromBuffer(headBuffer);
      if (sniffed?.mime) {
        if (!explicit || explicit === "application/octet-stream") {
          return sniffed.mime;
        }
        return explicit;
      }
    }

    if (explicit && explicit !== "application/octet-stream") {
      return explicit;
    }

    if (keyHint) {
      const fromExt = mimeLookup(keyHint);
      if (typeof fromExt === "string" && fromExt.length > 0) {
        return fromExt;
      }
    }

    if (explicit) {
      return explicit;
    }

    return isUtf8Text(headBuffer) ? "text/plain" : "application/octet-stream";
  }

  public async putObject(companyId: string, input: PutObjectInput): Promise<PutObjectResult> {
    if (!input || input.content === undefined || input.content === null) {
      throw new FileValidationError("putObject requires content");
    }

    if (input.expectedSha256 !== undefined) {
      if (
        typeof input.expectedSha256 !== "string" ||
        !/^[a-fA-F0-9]{64}$/.test(input.expectedSha256)
      ) {
        throw new FileValidationError("expectedSha256 must be a 64-character hex SHA-256 digest", {
          expectedSha256: input.expectedSha256,
        });
      }
    }

    const companyCasDir = await this.resolveCompanyCasDir(companyId, true);
    const tmpDir = path.join(companyCasDir, ".tmp");
    await fsp.mkdir(tmpDir, { recursive: true });
    await this.assertNotSymlinkIfExists(tmpDir);

    const tmpPath = path.join(tmpDir, `${randomUUID()}.tmp`);
    const hash = createHash("sha256");
    const headChunks: Buffer[] = [];
    let headBytes = 0;
    let totalBytes = 0;

    let fh: fsp.FileHandle | null = null;
    let fhClosed = false;
    let promoted = false;

    const recordChunk = async (chunk: Uint8Array) => {
      if (chunk.byteLength === 0) return;
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      hash.update(buf);
      totalBytes += buf.byteLength;

      if (headBytes < MAX_SNIFF_BYTES) {
        const remaining = MAX_SNIFF_BYTES - headBytes;
        const slice = buf.subarray(0, Math.min(buf.byteLength, remaining));
        headChunks.push(Buffer.from(slice));
        headBytes += slice.byteLength;
      }

      if (!fh) {
        throw new StorageProviderError("Temporary CAS file handle is not open");
      }
      await fh.write(buf, 0, buf.byteLength);
    };

    try {
      fh = await fsp.open(tmpPath, "w");

      const content = input.content;
      if (Buffer.isBuffer(content) || content instanceof Uint8Array) {
        await recordChunk(content);
      } else if (isReadableStream(content)) {
        const reader = content.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              await recordChunk(value);
            }
          }
        } finally {
          reader.releaseLock();
        }
      } else if (isNodeReadable(content)) {
        for await (const chunk of content) {
          const bytes =
            typeof chunk === "string"
              ? Buffer.from(chunk, "utf8")
              : (chunk as Uint8Array);
          await recordChunk(bytes);
        }
      } else {
        throw new FileValidationError(
          "Unsupported content type; expected Buffer, Uint8Array, ReadableStream, or Node Readable"
        );
      }

      const objectHash = hash.digest("hex");

      if (input.expectedSha256) {
        const expectedLower = input.expectedSha256.toLowerCase();
        if (objectHash !== expectedLower) {
          throw new FileIntegrityError(
            `SHA-256 integrity mismatch: expected ${expectedLower}, got ${objectHash}`,
            {
              expectedHash: expectedLower,
              actualHash: objectHash,
            }
          );
        }
      }

      await fh.sync();
      await fh.close();
      fhClosed = true;

      const headBuffer = headChunks.length > 0 ? Buffer.concat(headChunks) : Buffer.alloc(0);
      const detectedMimeType = await this.detectMimeType(
        headBuffer,
        input.keyHint,
        input.contentType
      );

      const shard = objectHash.slice(0, 2);
      const shardDir = path.join(companyCasDir, shard);
      await fsp.mkdir(shardDir, { recursive: true });
      await this.assertNotSymlinkIfExists(shardDir);

      const finalPath = path.join(shardDir, objectHash);
      const existingSt = await this.assertNotSymlinkIfExists(finalPath);
      if (existingSt) {
        if (!existingSt.isFile()) {
          throw new StorageProviderError("Existing CAS target is not a regular file", {
            finalPath,
          });
        }
        // Content-addressed identical blob already stored safely; discard temp file
        await fsp.unlink(tmpPath).catch(() => {});
        promoted = true;
      } else {
        await fsp.rename(tmpPath, finalPath);
        promoted = true;
      }

      const realFinal = await fsp.realpath(finalPath);
      if (!realFinal.startsWith(companyCasDir + path.sep)) {
        throw new FilePathTraversalError("Stored CAS object escapes tenant root", {
          companyId,
          objectHash,
        });
      }

      return {
        objectHash,
        sizeBytes: totalBytes,
        detectedMimeType,
        storageKey: `cas/${companyId}/${shard}/${objectHash}`,
      };
    } catch (err) {
      if (err instanceof FileIntegrityError || err instanceof FileValidationError || err instanceof FilePathTraversalError || err instanceof StorageProviderError) {
        throw err;
      }
      throw new StorageProviderError(
        `Failed to store CAS object: ${err instanceof Error ? err.message : String(err)}`,
        { companyId }
      );
    } finally {
      if (fh && !fhClosed) {
        await fh.close().catch(() => {});
      }
      if (!promoted) {
        await fsp.unlink(tmpPath).catch(() => {});
      }
    }
  }

  public async getObjectStream(
    companyId: string,
    objectHash: string,
    range?: ByteRange
  ): Promise<GetObjectStreamResult> {
    const { objectPath } = await this.resolveObjectPath(companyId, objectHash);

    let st: fs.Stats;
    try {
      st = await fsp.lstat(objectPath);
    } catch (err: any) {
      if (err && err.code === "ENOENT") {
        throw new FileNotFoundError(`CAS object "${objectHash}" not found for company "${companyId}"`, {
          companyId,
          objectHash,
        });
      }
      throw new StorageProviderError(
        `Failed to stat CAS object: ${err instanceof Error ? err.message : String(err)}`,
        { companyId, objectHash }
      );
    }

    if (st.isSymbolicLink()) {
      throw new FilePathTraversalError("Symlink detected at CAS object path", {
        companyId,
        objectHash,
      });
    }

    const sizeBytes = st.size;

    if (range !== undefined) {
      if (sizeBytes === 0) {
        throw new FileRangeError("Cannot satisfy byte range on a 0-byte object", {
          companyId,
          objectHash,
          range,
          sizeBytes,
        });
      }

      const start = range.start ?? 0;
      if (!Number.isInteger(start) || start < 0 || start >= sizeBytes) {
        throw new FileRangeError(
          `Invalid range start ${start} for object of size ${sizeBytes}`,
          { companyId, objectHash, start, sizeBytes }
        );
      }

      const requestedEnd = range.end ?? sizeBytes - 1;
      if (!Number.isInteger(requestedEnd) || requestedEnd < start) {
        throw new FileRangeError(
          `Invalid range end ${requestedEnd} (start=${start})`,
          { companyId, objectHash, start, end: requestedEnd, sizeBytes }
        );
      }

      const end = Math.min(requestedEnd, sizeBytes - 1);
      const contentLength = end - start + 1;
      const readStream = fs.createReadStream(objectPath, {
        start,
        end,
        highWaterMark: 64 * 1024,
      });

      return {
        stream: nodeReadStreamToWeb(readStream),
        sizeBytes,
        contentLength,
        rangeStart: start,
        rangeEnd: end,
        isPartial: true,
      };
    }

    if (sizeBytes === 0) {
      return {
        stream: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.close();
          },
        }),
        sizeBytes: 0,
        contentLength: 0,
        rangeStart: 0,
        rangeEnd: 0,
        isPartial: false,
      };
    }

    const readStream = fs.createReadStream(objectPath, {
      highWaterMark: 64 * 1024,
    });

    return {
      stream: nodeReadStreamToWeb(readStream),
      sizeBytes,
      contentLength: sizeBytes,
      rangeStart: 0,
      rangeEnd: sizeBytes - 1,
      isPartial: false,
    };
  }

  public async getObjectBuffer(companyId: string, objectHash: string): Promise<Buffer> {
    const { stream } = await this.getObjectStream(companyId, objectHash);
    const reader = stream.getReader();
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

  public async headObject(companyId: string, objectHash: string): Promise<ObjectHead> {
    const { objectPath, storageKey } = await this.resolveObjectPath(companyId, objectHash);
    const st = await this.assertNotSymlinkIfExists(objectPath);
    if (!st) {
      return {
        objectHash,
        sizeBytes: 0,
        exists: false,
        storageKey,
      };
    }
    return {
      objectHash,
      sizeBytes: st.size,
      exists: true,
      storageKey,
    };
  }

  public async deleteObject(companyId: string, objectHash: string): Promise<boolean> {
    const { objectPath } = await this.resolveObjectPath(companyId, objectHash);
    const st = await this.assertNotSymlinkIfExists(objectPath);
    if (!st) {
      return false;
    }
    await fsp.unlink(objectPath);
    return true;
  }

  public async listObjects(companyId: string): Promise<string[]> {
    const companyCasDir = await this.resolveCompanyCasDir(companyId, false);
    const dirSt = await this.assertNotSymlinkIfExists(companyCasDir);
    if (!dirSt) {
      return [];
    }

    const hashes: string[] = [];
    const shardEntries = await fsp.readdir(companyCasDir, { withFileTypes: true });
    for (const shardEntry of shardEntries) {
      if (shardEntry.name === ".tmp") continue;
      if (!/^[a-f0-9]{2}$/.test(shardEntry.name)) continue;
      if (shardEntry.isSymbolicLink() || !shardEntry.isDirectory()) continue;

      const shardDir = path.join(companyCasDir, shardEntry.name);
      const realShard = await fsp.realpath(shardDir);
      if (!realShard.startsWith(companyCasDir + path.sep)) {
        throw new FilePathTraversalError("CAS shard escapes tenant CAS directory", {
          companyId,
          shard: shardEntry.name,
        });
      }

      const objEntries = await fsp.readdir(shardDir, { withFileTypes: true });
      for (const objEntry of objEntries) {
        if (objEntry.isSymbolicLink() || !objEntry.isFile()) continue;
        if (SHA256_HEX_PATTERN.test(objEntry.name) && objEntry.name.startsWith(shardEntry.name)) {
          hashes.push(objEntry.name);
        }
      }
    }

    return hashes.sort();
  }

  public static readonly EMPTY_BLOB_SHA256 = EMPTY_SHA256;
}
