import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import git from "isomorphic-git";
import { z } from "zod";

import { EconaraDomainError } from "../../src/lib/kernel/errors";
import { generateKeyPair } from "../../src/lib/crypto/keys";
import { CryptographicLedger } from "../../src/lib/crypto/ledger";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { ValueflowsManager } from "../../src/lib/network/valueflows";
import type { Actor } from "../../src/lib/kernel/types";

import {
  DeploymentImmutableError,
  DeploymentPinViolationError,
  ExternalSourceNotImplementedError,
  FileAccessDeniedError,
  FileConflictError,
  FileDomainError,
  FileForbiddenError,
  FileIntegrityError,
  FileNotFoundError,
  FilePathTraversalError,
  FileRangeError,
  FileTenantIsolationError,
  FileValidationError,
  StorageProviderError,
} from "../../src/lib/files/errors";
import {
  DeploymentRecordSchema,
  EnterpriseGraphLinkSchema,
  FileNodeSchema,
  FileShareGrantSchema,
  HierarchyScopeSchema,
} from "../../src/lib/files/types";
import { LocalManagedCASProvider } from "../../src/lib/files/providers/local-cas-provider";
import { IsomorphicGitRepoProvider } from "../../src/lib/files/providers/git-repo-provider";
import { ExternalSourceConnectorRegistry } from "../../src/lib/files/providers/external-sources";
import { DeploymentRegistry } from "../../src/lib/files/deployments";
import { EnterpriseGraphLinker } from "../../src/lib/files/graph-linker";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = path.join(os.tmpdir(), `${prefix}-${randomUUID()}`);
  await fsp.mkdir(dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

after(async () => {
  for (const dir of tempDirs) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("M1: Core Errors & Zod v4 Schemas", () => {
  it("errors extend EconaraDomainError and FileDomainError with proper HTTP statuses", () => {
    const cases: Array<[FileDomainError, number, string]> = [
      [new FileValidationError("bad input"), 400, "ERR_FILE_VALIDATION"],
      [new FilePathTraversalError("traversal"), 400, "ERR_FILE_PATH_TRAVERSAL"],
      [new FileRangeError("bad range"), 416, "ERR_FILE_RANGE"],
      [new FileIntegrityError("hash mismatch", { expectedHash: "a", actualHash: "b" }), 422, "ERR_FILE_INTEGRITY"],
      [new FileNotFoundError("missing"), 404, "ERR_FILE_NOT_FOUND"],
      [new FileForbiddenError("forbidden"), 403, "ERR_FILE_FORBIDDEN"],
      [new FileAccessDeniedError("denied"), 403, "ERR_FILE_ACCESS_DENIED"],
      [new FileTenantIsolationError("tenant mismatch"), 403, "ERR_FILE_TENANT_ISOLATION"],
      [new FileConflictError("occ", { fileId: "f1", expectedVersion: 1, actualVersion: 2 }), 409, "ERR_FILE_CONFLICT"],
      [new DeploymentImmutableError("immutable"), 409, "ERR_DEPLOYMENT_IMMUTABLE"],
      [new DeploymentPinViolationError("pin violation"), 409, "ERR_DEPLOYMENT_PIN_VIOLATION"],
      [new StorageProviderError("io error"), 502, "ERR_STORAGE_PROVIDER"],
      [new ExternalSourceNotImplementedError("planned"), 501, "ERR_EXTERNAL_SOURCE_NOT_IMPLEMENTED"],
    ];

    for (const [err, expectedStatus, expectedCode] of cases) {
      assert.ok(err instanceof EconaraDomainError);
      assert.ok(err instanceof FileDomainError);
      assert.equal(err.httpStatus, expectedStatus);
      assert.equal(err.code, expectedCode);
      const json = err.toJSON();
      assert.equal(json.httpStatus, expectedStatus);
      assert.equal(json.code, expectedCode);
    }
  });

  it("validates HierarchyScope, FileNode, FileShareGrant, DeploymentRecord, and EnterpriseGraphLink schemas", () => {
    const validScope = HierarchyScopeSchema.safeParse({
      level: "project",
      companyId: "acme_corp",
      workspaceId: "ws-eng",
      projectId: "proj-core",
    });
    assert.equal(validScope.success, true);

    const missingProject = HierarchyScopeSchema.safeParse({
      level: "project",
      companyId: "acme_corp",
      workspaceId: "ws-eng",
    });
    assert.equal(missingProject.success, false);

    const now = new Date().toISOString();
    const validHash = sha256Hex("hello world");

    const invalidFile = FileNodeSchema.safeParse({
      id: "file_1",
      companyId: "acme_corp",
      scope: { level: "company", companyId: "acme_corp" },
      parentFolderId: null,
      path: "/readme.md",
      name: "readme.md",
      kind: "file",
      category: "document",
      mimeType: "text/markdown",
      sizeBytes: -5,
      provider: "managed_cas_local",
      sourceId: "src_1",
      providerRef: { objectHash: validHash },
      ownerActorId: "actor:human:1",
      createdByActorType: "human",
      isGeneratedOutput: false,
      provenance: {},
      version: 1,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    assert.equal(invalidFile.success, false);

    const emptyGrant = FileShareGrantSchema.safeParse({
      id: "share_1",
      companyId: "acme_corp",
      fileId: "file_1",
      permissions: ["read"],
      grantedByActorId: "actor:human:1",
      revokedAt: null,
      createdAt: now,
    });
    assert.equal(emptyGrant.success, false);

    const branchOnlyDeployment = DeploymentRecordSchema.safeParse({
      id: "dep_1",
      companyId: "acme_corp",
      projectId: "proj-core",
      name: "pricing-engine",
      targetEnv: "production",
      repoId: "repo-pricing",
      pinnedBranch: "main",
      pinnedContentSha256: validHash,
      pinnedVersion: 1,
      status: "active",
      promotedByActorId: "actor:human:1",
      promotedAt: now,
    });
    assert.equal(branchOnlyDeployment.success, false);

    const validGraphLink = EnterpriseGraphLinkSchema.safeParse({
      id: "link_1",
      companyId: "acme_corp",
      fileId: "file_1",
      targetType: "capability",
      targetId: "cap:invoice:issue",
      relation: "GENERATED_BY_CAPABILITY",
      metadata: { confidence: 1.0 },
      createdByActorId: "actor:agent:1",
      createdAt: now,
    });
    assert.equal(validGraphLink.success, true);
  });
});

describe("M1: LocalManagedCASProvider", () => {
  it("supports content-addressed persistence, deduplication, head, delete, list, and MIME detection", async () => {
    const baseDir = await makeTempDir("cas-basic");
    const cas = new LocalManagedCASProvider({ baseDir });

    const payload = Buffer.from('{"hello":"econara"}\n', "utf8");
    const expectedHash = sha256Hex(payload);

    const put1 = await cas.putObject("company-a", {
      keyHint: "config.json",
      content: payload,
    });
    assert.equal(put1.objectHash, expectedHash);
    assert.equal(put1.sizeBytes, payload.byteLength);
    assert.equal(put1.detectedMimeType, "application/json");

    // Deduplication check
    const put2 = await cas.putObject("company-a", {
      keyHint: "duplicate.json",
      content: payload,
    });
    assert.equal(put2.objectHash, expectedHash);

    // Binary magic byte sniffing (valid 1x1 PNG)
    const pngHeader = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "base64"
    );
    const putPng = await cas.putObject("company-a", {
      content: pngHeader,
    });
    assert.equal(putPng.detectedMimeType, "image/png");

    // Tenant isolation: company-b cannot see company-a objects
    const headA = await cas.headObject("company-a", expectedHash);
    const headB = await cas.headObject("company-b", expectedHash);
    assert.equal(headA.exists, true);
    assert.equal(headA.sizeBytes, payload.byteLength);
    assert.equal(headB.exists, false);

    const listA = await cas.listObjects("company-a");
    assert.deepEqual(listA.sort(), [expectedHash, putPng.objectHash].sort());

    const readBack = await cas.getObjectBuffer("company-a", expectedHash);
    assert.deepEqual(readBack, payload);

    assert.equal(await cas.deleteObject("company-a", expectedHash), true);
    assert.equal(await cas.deleteObject("company-a", expectedHash), false);
    assert.equal((await cas.headObject("company-a", expectedHash)).exists, false);
  });

  it("streams large (>5 MB) blobs, supports 0-byte blobs, byte ranges, stream cancel, and rejects hash mismatch", async () => {
    const baseDir = await makeTempDir("cas-stream");
    const cas = new LocalManagedCASProvider({ baseDir });

    // 1. 0-byte blob
    const emptyPut = await cas.putObject("comp1", {
      content: Buffer.alloc(0),
      keyHint: "empty.txt",
    });
    assert.equal(emptyPut.sizeBytes, 0);
    assert.equal(emptyPut.objectHash, LocalManagedCASProvider.EMPTY_BLOB_SHA256);
    const emptyBuf = await cas.getObjectBuffer("comp1", emptyPut.objectHash);
    assert.equal(emptyBuf.byteLength, 0);
    await assert.rejects(
      () => cas.getObjectStream("comp1", emptyPut.objectHash, { start: 0, end: 0 }),
      FileRangeError
    );

    // 2. Large >5 MB stream via Web ReadableStream
    const totalSize = 5 * 1024 * 1024 + 137;
    const chunkSize = 64 * 1024;
    const sourceBuffer = Buffer.allocUnsafe(totalSize);
    for (let i = 0; i < totalSize; i++) {
      sourceBuffer[i] = (i * 31) & 0xff;
    }
    const expectedHash = sha256Hex(sourceBuffer);

    let offset = 0;
    const webStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= totalSize) {
          controller.close();
          return;
        }
        const end = Math.min(offset + chunkSize, totalSize);
        controller.enqueue(sourceBuffer.subarray(offset, end));
        offset = end;
      },
    });

    const largePut = await cas.putObject("comp1", {
      content: webStream,
      expectedSha256: expectedHash,
      keyHint: "weights.bin",
    });
    assert.equal(largePut.sizeBytes, totalSize);
    assert.equal(largePut.objectHash, expectedHash);

    // ByteRange read + clamping
    const rangeRes = await cas.getObjectStream("comp1", expectedHash, {
      start: 1000,
      end: 2023,
    });
    assert.equal(rangeRes.isPartial, true);
    assert.equal(rangeRes.contentLength, 1024);
    const reader = rangeRes.stream.getReader();
    const parts: Buffer[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) parts.push(Buffer.from(value));
    }
    reader.releaseLock();
    assert.deepEqual(Buffer.concat(parts), sourceBuffer.subarray(1000, 2024));

    // Clamp end >= sizeBytes
    const tailRes = await cas.getObjectStream("comp1", expectedHash, {
      start: totalSize - 50,
      end: totalSize + 500,
    });
    assert.equal(tailRes.contentLength, 50);
    await tailRes.stream.cancel();

    // Invalid ranges
    await assert.rejects(
      () => cas.getObjectStream("comp1", expectedHash, { start: -1, end: 10 }),
      FileRangeError
    );
    await assert.rejects(
      () => cas.getObjectStream("comp1", expectedHash, { start: 100, end: 50 }),
      FileRangeError
    );
    await assert.rejects(
      () => cas.getObjectStream("comp1", expectedHash, { start: totalSize }),
      FileRangeError
    );

    // Hash mismatch cleans up .tmp and throws FileIntegrityError
    await assert.rejects(
      () =>
        cas.putObject("comp1", {
          content: Readable.from([Buffer.from("tampered-data")]),
          expectedSha256: "0".repeat(64),
        }),
      FileIntegrityError
    );
    const tmpEntries = await fsp.readdir(path.join(baseDir, "cas", "comp1", ".tmp"));
    assert.equal(tmpEntries.length, 0);
  });

  it("blocks path traversal, symlinks, and coexists cleanly with FileWALStorageAdapter", async () => {
    const storageDir = await makeTempDir("cas-wal-coexist");
    const runtime = new ManagedCompanyRuntime("coexist_co", { storageDir });
    const cas = new LocalManagedCASProvider({ baseDir: storageDir });

    await runtime.ledger.appendDurable("FILE_TEST_EVENT", { ok: true });
    const putRes = await cas.putObject("coexist_co", {
      content: Buffer.from("cas-artifact"),
      keyHint: "artifact.txt",
    });

    assert.equal(fs.existsSync(path.join(storageDir, "ledger.wal")), true);
    assert.equal((await cas.headObject("coexist_co", putRes.objectHash)).exists, true);
    assert.equal(runtime.ledger.verifyIntegrity().isValid, true);
    await runtime.close();

    // Traversal & invalid hash checks
    await assert.rejects(
      () => cas.putObject("../escape", { content: Buffer.from("x") }),
      FilePathTraversalError
    );
    await assert.rejects(
      () => cas.headObject("coexist_co", "../etc/passwd"),
      FilePathTraversalError
    );
    await assert.rejects(
      () => cas.headObject("coexist_co", "not-a-sha256"),
      FileValidationError
    );

    // Symlink escape detection
    const outsideFile = path.join(storageDir, "secret.txt");
    await fsp.writeFile(outsideFile, "secret", "utf8");
    const fakeHash = "a".repeat(64);
    const shardDir = path.join(storageDir, "cas", "coexist_co", "aa");
    await fsp.mkdir(shardDir, { recursive: true });
    await fsp.symlink(outsideFile, path.join(shardDir, fakeHash));

    await assert.rejects(
      () => cas.getObjectBuffer("coexist_co", fakeHash),
      FilePathTraversalError
    );
  });
});

describe("M1: IsomorphicGitRepoProvider", () => {
  it("supports init, branches, commits, concurrent writes, non-mutating OID reads, diffs, and binary guard", async () => {
    const baseDir = await makeTempDir("git-provider");
    const gitProvider = new IsomorphicGitRepoProvider({ baseDir });

    const init1 = await gitProvider.initRepo("acme", "core-engine", "main");
    assert.equal(init1.alreadyInitialized, false);
    const init2 = await gitProvider.initRepo("acme", "core-engine", "main");
    assert.equal(init2.alreadyInitialized, true);

    // Unborn HEAD returns empty commit list and file list
    assert.deepEqual(await gitProvider.listCommits("acme", "core-engine"), []);
    assert.deepEqual(await gitProvider.listFilesAtRef("acme", "core-engine", "HEAD"), []);

    const author = { name: "Elena Vance", email: "elena@econara.io", timestamp: 1700000000 };

    const c1 = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "core-engine",
      branch: "main",
      message: "feat: initial pricing rules",
      author,
      files: [
        { repoPath: "src/pricing.ts", content: "export const rate = 1.0;\n" },
        { repoPath: "README.md", content: "# Core Engine\n" },
      ],
    });
    assert.match(c1.commitOid, /^[a-f0-9]{40}$/);

    await gitProvider.createBranch("acme", "core-engine", "feature/pricing-v2", "main");

    const c2 = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "core-engine",
      branch: "feature/pricing-v2",
      message: "feat: dynamic surge pricing",
      author: { ...author, timestamp: 1700000100 },
      files: [
        { repoPath: "src/pricing.ts", content: "export const rate = 1.25;\nexport const surge = true;\n" },
        { repoPath: "src/new-module.ts", content: "export const enabled = true;\n" },
      ],
    });

    // Concurrent writes on different files serialized cleanly without .git/index corruption
    const [p1, p2] = await Promise.all([
      gitProvider.writeFilesAndCommit({
        companyId: "acme",
        repoId: "core-engine",
        branch: "main",
        message: "chore: add file a",
        author: { ...author, timestamp: 1700000200 },
        files: [{ repoPath: "docs/a.md", content: "A\n" }],
      }),
      gitProvider.writeFilesAndCommit({
        companyId: "acme",
        repoId: "core-engine",
        branch: "main",
        message: "chore: add file b",
        author: { ...author, timestamp: 1700000300 },
        files: [{ repoPath: "docs/b.md", content: "B\n" }],
      }),
    ]);
    assert.notEqual(p1.commitOid, p2.commitOid);

    // Historical OID read remains immutable regardless of current checked-out branch
    const oldRead = await gitProvider.readFileAtRef("acme", "core-engine", c1.commitOid, "src/pricing.ts");
    assert.equal(oldRead.content.toString("utf8"), "export const rate = 1.0;\n");
    assert.equal(oldRead.commitOid, c1.commitOid);

    const newRead = await gitProvider.readFileAtRef("acme", "core-engine", "feature/pricing-v2", "src/pricing.ts");
    assert.equal(newRead.content.toString("utf8"), "export const rate = 1.25;\nexport const surge = true;\n");

    const commitsFeature = await gitProvider.listCommits("acme", "core-engine", "feature/pricing-v2");
    assert.equal(commitsFeature.length, 2);
    assert.equal(commitsFeature[0].oid, c2.commitOid);
    assert.equal(commitsFeature[1].oid, c1.commitOid);

    // Unified diff between c1 and feature/pricing-v2
    const diffs = await gitProvider.diffRefs("acme", "core-engine", c1.commitOid, "feature/pricing-v2");
    const pricingDiff = diffs.find((d) => d.repoPath === "src/pricing.ts");
    assert.ok(pricingDiff);
    assert.equal(pricingDiff.status, "modified");
    assert.equal(pricingDiff.isBinary, false);
    assert.ok(pricingDiff.additions >= 2);
    assert.ok(pricingDiff.deletions >= 1);
    assert.ok(pricingDiff.patch.includes("+export const rate = 1.25;"));

    const addedDiff = diffs.find((d) => d.repoPath === "src/new-module.ts");
    assert.ok(addedDiff);
    assert.equal(addedDiff.status, "added");

    // Binary file & binary diff guard
    const bin1 = Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe]);
    const bin2 = Buffer.from([0x00, 0x01, 0x02, 0xaa, 0xbb]);
    const binCommit1 = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "core-engine",
      branch: "main",
      message: "add binary asset",
      author,
      files: [{ repoPath: "assets/model.bin", content: bin1 }],
    });
    const binCommit2 = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "core-engine",
      branch: "main",
      message: "update binary asset",
      author,
      files: [{ repoPath: "assets/model.bin", content: bin2 }],
    });

    const binRead = await gitProvider.readFileAtRef("acme", "core-engine", binCommit1.commitOid, "assets/model.bin");
    assert.deepEqual(binRead.content, bin1);

    const binDiff = await gitProvider.diffRefs(
      "acme",
      "core-engine",
      binCommit1.commitOid,
      binCommit2.commitOid,
      "assets/model.bin"
    );
    assert.equal(binDiff.length, 1);
    assert.equal(binDiff[0].isBinary, true);
    assert.equal(binDiff[0].patch, "Binary files differ");
    assert.deepEqual(binDiff[0].hunks, []);

    // Traversal & .git guard
    await assert.rejects(
      () =>
        gitProvider.writeFilesAndCommit({
          companyId: "acme",
          repoId: "core-engine",
          branch: "main",
          message: "bad path",
          author,
          files: [{ repoPath: "../escape.txt", content: "bad" }],
        }),
      FilePathTraversalError
    );
    await assert.rejects(
      () =>
        gitProvider.writeFilesAndCommit({
          companyId: "acme",
          repoId: "core-engine",
          branch: "main",
          message: "git internal",
          author,
          files: [{ repoPath: ".git/config", content: "bad" }],
        }),
      FilePathTraversalError
    );
  });
});

describe("M1: ExternalSourceConnectorRegistry", () => {
  it("distinguishes implemented vs planned adapters, blocks plaintext secrets, and enforces tenant isolation", async () => {
    const baseDir = await makeTempDir("ext-sources");
    const cas = new LocalManagedCASProvider({ baseDir });
    const gitProvider = new IsomorphicGitRepoProvider({ baseDir });
    const registry = new ExternalSourceConnectorRegistry({ casProvider: cas, gitProvider });

    const descriptors = registry.listProviderDescriptors();
    assert.equal(
      descriptors.find((d) => d.provider === "managed_cas_local")?.implementationStatus,
      "implemented"
    );
    assert.equal(
      descriptors.find((d) => d.provider === "git_repo")?.implementationStatus,
      "implemented"
    );
    for (const plannedKind of ["s3_compatible", "gcs", "azure_blob", "external_git"] as const) {
      assert.equal(
        descriptors.find((d) => d.provider === plannedKind)?.implementationStatus,
        "planned"
      );
    }

    const casSource = registry.registerSource({
      companyId: "acme",
      name: "Primary Managed Storage",
      provider: "managed_cas_local",
      createdByActorId: "actor:human:admin",
    });
    assert.equal(casSource.implementationStatus, "implemented");
    const resolvedCas = registry.resolveStorageProvider("acme", casSource.id);
    assert.equal(resolvedCas.kind, "object_storage");

    // Cannot falsely claim a planned provider is implemented
    assert.throws(
      () =>
        registry.registerSource({
          companyId: "acme",
          name: "Fake S3",
          provider: "s3_compatible",
          implementationStatus: "implemented",
          createdByActorId: "actor:human:admin",
        }),
      FileValidationError
    );

    // Reject plaintext secret fields, embedded userinfo, and token prefixes
    assert.throws(
      () =>
        registry.registerSource({
          companyId: "acme",
          name: "Bad S3",
          provider: "s3_compatible",
          config: { bucket: "b1", secretAccessKey: "plaintext-secret" },
          createdByActorId: "actor:human:admin",
        }),
      FileValidationError
    );
    assert.throws(
      () =>
        registry.registerSource({
          companyId: "acme",
          name: "Bad Git URL",
          provider: "external_git",
          config: { remoteUrl: "https://user:supersecret@github.com/org/repo.git" },
          createdByActorId: "actor:human:admin",
        }),
      FileValidationError
    );
    assert.throws(
      () =>
        registry.registerSource({
          companyId: "acme",
          name: "Bad Token Value",
          provider: "external_git",
          config: { endpoint: "ghp_1234567890abcdefghij123456" },
          createdByActorId: "actor:human:admin",
        }),
      FileValidationError
    );

    // Valid planned registration with symbolic credentialRef
    const plannedS3 = registry.registerSource({
      companyId: "acme",
      name: "Archive S3 Bucket",
      provider: "s3_compatible",
      credentialRef: "vault:prod/aws/s3-archive",
      config: { bucket: "econara-archive", region: "us-east-1" },
      createdByActorId: "actor:human:admin",
    });
    assert.equal(plannedS3.implementationStatus, "planned");
    assert.equal(plannedS3.status, "planned");

    // Data-plane resolution on planned source throws 501 ExternalSourceNotImplementedError
    assert.throws(
      () => registry.resolveStorageProvider("acme", plannedS3.id),
      ExternalSourceNotImplementedError
    );

    // Cross-tenant isolation
    assert.throws(
      () => registry.getSource("other-company", casSource.id),
      FileTenantIsolationError
    );
  });
});

describe("M1: DeploymentRegistry Immutable Snapshot Isolation", () => {
  it("prevents working-branch Git edits and CAS uploads from altering active production deployments", async () => {
    const baseDir = await makeTempDir("deploy-isolation");
    const cas = new LocalManagedCASProvider({ baseDir });
    const gitProvider = new IsomorphicGitRepoProvider({ baseDir });
    const ledger = new CryptographicLedger();
    const deployments = new DeploymentRegistry("acme", { ledger });

    // Reject mutable branch-only pins
    assert.throws(
      () =>
        deployments.createDeployment({
          projectId: "proj-1",
          name: "dispatch-service",
          targetEnv: "production",
          repoId: "repo-dispatch",
          pinnedBranch: "main",
          pinnedContentSha256: sha256Hex("v1"),
          pinnedVersion: 1,
          promotedByActorId: "actor:human:ops",
        }),
      DeploymentImmutableError
    );

    // 1. Commit v1 to Git & store CAS artifact v1
    await gitProvider.initRepo("acme", "repo-dispatch", "main");
    const author = { name: "Ops Bot", email: "ops@econara.io", timestamp: 1700001000 };
    const c1 = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "repo-dispatch",
      branch: "main",
      message: "release v1",
      author,
      files: [{ repoPath: "handler.ts", content: "export const version = 1;\n" }],
    });
    const h1 = c1.files[0].contentSha256;

    const casV1 = await cas.putObject("acme", {
      content: Buffer.from("model-weights-v1"),
      keyHint: "model.bin",
    });

    const prodGitV1 = deployments.createDeployment({
      workspaceId: "ws-1",
      projectId: "proj-1",
      name: "dispatch-service",
      targetEnv: "production",
      repoId: "repo-dispatch",
      repoPath: "handler.ts",
      pinnedBranch: "main",
      pinnedCommitOid: c1.commitOid,
      pinnedContentSha256: h1,
      pinnedVersion: 1,
      promotedByActorId: "actor:human:ops",
    });

    const prodCasV1 = deployments.createDeployment({
      workspaceId: "ws-1",
      projectId: "proj-1",
      name: "model-weights",
      targetEnv: "production",
      sourceFileId: "file_model",
      pinnedContentSha256: casV1.objectHash,
      pinnedVersion: 1,
      promotedByActorId: "actor:human:ops",
    });

    assert.equal(Object.isFrozen(prodGitV1), true);

    // 2. Edit working branch `main` (commit C2) and upload CAS v2
    const c2 = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "repo-dispatch",
      branch: "main",
      message: "wip v2 breaking change on main",
      author: { ...author, timestamp: 1700002000 },
      files: [{ repoPath: "handler.ts", content: "export const version = 2;\n" }],
    });
    const h2 = c2.files[0].contentSha256;
    await cas.putObject("acme", {
      content: Buffer.from("model-weights-v2"),
      keyHint: "model.bin",
    });

    // Active production deployments MUST remain pinned to v1!
    const currentGitActive = deployments.getActiveDeployment("proj-1", "production", "dispatch-service")!;
    assert.equal(currentGitActive.pinnedCommitOid, c1.commitOid);
    assert.equal(currentGitActive.pinnedContentSha256, h1);
    assert.equal(currentGitActive.pinnedVersion, 1);

    const currentCasActive = deployments.getActiveDeployment("proj-1", "production", "model-weights")!;
    assert.equal(currentCasActive.pinnedContentSha256, casV1.objectHash);

    // Working branch main has C2, while verified production pin still resolves C1/H1
    const mainNow = await gitProvider.readFileAtRef("acme", "repo-dispatch", "main", "handler.ts");
    assert.equal(mainNow.commitOid, c2.commitOid);
    assert.equal(mainNow.content.toString("utf8"), "export const version = 2;\n");

    const pinCheck1 = await deployments.verifyDeploymentPin(currentGitActive.id, {
      gitProvider,
    });
    assert.equal(pinCheck1.valid, true);
    assert.equal(pinCheck1.actualCommitOid, c1.commitOid);

    const casPinCheck = await deployments.verifyDeploymentPin(currentCasActive.id, {
      casProvider: cas,
    });
    assert.equal(casPinCheck.valid, true);

    // 3. Explicit promotion rejects mismatched SHA-256
    await assert.rejects(
      () =>
        deployments.promoteDeploymentVerified(
          {
            workspaceId: "ws-1",
            projectId: "proj-1",
            name: "dispatch-service",
            targetEnv: "production",
            repoId: "repo-dispatch",
            repoPath: "handler.ts",
            pinnedBranch: "main",
            pinnedCommitOid: c2.commitOid,
            pinnedContentSha256: h1, // wrong hash for c2!
            pinnedVersion: 2,
            promotedByActorId: "actor:human:ops",
          },
          { gitProvider }
        ),
      DeploymentPinViolationError
    );

    // Valid explicit promotion activates v2 and supersedes v1 without mutating v1
    const prodGitV2 = await deployments.promoteDeploymentVerified(
      {
        workspaceId: "ws-1",
        projectId: "proj-1",
        name: "dispatch-service",
        targetEnv: "production",
        repoId: "repo-dispatch",
        repoPath: "handler.ts",
        pinnedBranch: "main",
        pinnedCommitOid: c2.commitOid,
        pinnedContentSha256: h2,
        pinnedVersion: 2,
        promotedByActorId: "actor:human:ops",
      },
      { gitProvider }
    );
    assert.equal(prodGitV2.status, "active");
    assert.equal(prodGitV2.pinnedCommitOid, c2.commitOid);

    const v1AfterPromote = deployments.getDeployment(prodGitV1.id)!;
    assert.equal(v1AfterPromote.status, "superseded");
    assert.equal(v1AfterPromote.pinnedCommitOid, c1.commitOid);
    assert.equal(v1AfterPromote.pinnedContentSha256, h1);

    // 4. Rollback restores v1 snapshot
    const rolledBack = deployments.rollbackDeployment(prodGitV2.id, "actor:human:ops");
    assert.equal(rolledBack.status, "active");
    assert.equal(rolledBack.pinnedCommitOid, c1.commitOid);
    assert.equal(rolledBack.pinnedContentSha256, h1);
    assert.equal(rolledBack.pinnedVersion, 1);
    assert.equal(deployments.getDeployment(prodGitV2.id)?.status, "rolled_back");

    assert.equal(ledger.verifyIntegrity().isValid, true);
    const ledgerTypes = ledger.getEntries().map((e) => e.type);
    assert.ok(ledgerTypes.includes("DEPLOYMENT_CREATED"));
    assert.ok(ledgerTypes.includes("DEPLOYMENT_PROMOTED"));
    assert.ok(ledgerTypes.includes("DEPLOYMENT_ROLLED_BACK"));
  });
});

describe("M1: EnterpriseGraphLinker against Real Econara Engines", () => {
  it("resolves and links files across all real Econara substrates and fails closed on missing targets", async () => {
    const storageDir = await makeTempDir("graph-linker");
    const runtime = new ManagedCompanyRuntime("acme_graph", { storageDir });
    const valueflows = new ValueflowsManager();
    const deployments = new DeploymentRegistry("acme_graph", { ledger: runtime.ledger });

    // 1. Register Ontology Unit + Dynamic Resource + WorldModel-only Resource
    runtime.ontology.registerUnit({
      symbol: "TEU_HR",
      name: "Container Berth Hours",
      dimension: "custom",
      isFractional: true,
      precision: 2,
    });
    runtime.registerDynamicResource({
      id: "res_dyn_berth",
      name: "Berth 4 Capacity",
      type: "custom",
      unit: "TEU_HR",
      totalCapacity: 100,
    });
    runtime.registerResource({
      id: "res_wm_budget",
      name: "Operating USD Budget",
      type: "currency",
      unit: "USD",
      totalCapacity: 50000,
      availableCapacity: 50000,
    });

    // 2. Register Capability + Execute Operation
    runtime.registerAction({
      name: "file:verify_manifest",
      version: "1.0.0",
      description: "Verify shipping manifest",
      schema: z.object({ manifestId: z.string() }),
      policy: { whoMayRequest: { requiredRoles: ["operator"] } },
      execute: async (input) => ({ verified: true, manifestId: input.manifestId }),
    });

    const operator: Actor = {
      id: "actor:human:elena",
      type: "human",
      name: "Elena",
      companyId: "acme_graph",
      roles: ["operator"],
    };
    const opRecord = await runtime.executeOperation("file:verify_manifest", operator, {
      manifestId: "mf-101",
    });
    assert.equal(opRecord.state, "verified");

    // 3. Register real BYOC module
    const byocMod = await runtime.byoc.registerModule({
      name: "custom_tariff_calc",
      version: "1.0.0",
      category: "compliance",
      description: "Tariff calculator",
      author: "actor:human:elena",
      sourceCode: "return { tariff: input.value * 0.05 };",
    });

    // 4. Draft real Contract + Valueflows Commitment
    const kp1 = generateKeyPair();
    const kp2 = generateKeyPair();
    const contract = runtime.contracts.draftContract({
      parties: [
        {
          companyId: "acme_graph",
          role: "proposer",
          actorId: "actor:human:elena",
          publicKeyHex: kp1.publicKey,
        },
        {
          companyId: "partner_co",
          role: "counterparty",
          actorId: "actor:human:bob",
          publicKeyHex: kp2.publicKey,
        },
      ],
      commitments: [
        {
          id: "bilateral_commit_1",
          contractId: "temp",
          providerCompanyId: "acme_graph",
          receiverCompanyId: "partner_co",
          action: "deliver",
          resourceSpecification: "Container Freight",
          quantity: { amount: 10, unit: "TEU" },
          dueDate: new Date(Date.now() + 86400_000).toISOString(),
          status: "pending",
        },
      ],
      slaTerms: [],
    });

    const vfCommitment = valueflows.createCommitment({
      action: "deliver",
      providerCompanyId: "acme_graph",
      receiverCompanyId: "partner_co",
      resourceSpecification: "Telemetry Report",
      quantity: { amount: 1, unit: "units" },
    });

    // 5. Knowledge Node in WorldModel state + DeploymentRecord
    runtime.worldModel.setState("knowledge/kn_port_policy", {
      id: "kn_port_policy",
      title: "Port Rotterdam Customs Policy",
    });

    const deployment = deployments.createDeployment({
      projectId: "proj-maritime",
      name: "tariff-engine",
      targetEnv: "production",
      pinnedContentSha256: sha256Hex("tariff-artifact"),
      pinnedVersion: 1,
      promotedByActorId: "actor:human:elena",
    });

    const latestLedger = runtime.ledger.getLatestEntry();

    // Wire EnterpriseGraphLinker directly from runtime
    const linker = EnterpriseGraphLinker.fromRuntime(runtime, deployments, { valueflows });

    const fileId = "file_manifest_001";
    const linkSpecs: Array<{
      targetType: Parameters<typeof linker.attachLink>[0]["targetType"];
      targetId: string;
      relation: Parameters<typeof linker.attachLink>[0]["relation"];
    }> = [
      { targetType: "ontology_unit", targetId: "TEU_HR", relation: "GOVERNED_BY_ONTOLOGY" },
      { targetType: "ontology_resource_type", targetId: "currency", relation: "GOVERNED_BY_ONTOLOGY" },
      { targetType: "ontology_resource", targetId: "res_dyn_berth", relation: "GOVERNED_BY_ONTOLOGY" },
      { targetType: "ontology_resource", targetId: "res_wm_budget", relation: "GOVERNED_BY_ONTOLOGY" },
      { targetType: "knowledge_node", targetId: "kn_port_policy", relation: "REFERENCES" },
      { targetType: "capability", targetId: "file:verify_manifest", relation: "GENERATED_BY_CAPABILITY" },
      { targetType: "byoc_module", targetId: byocMod.id, relation: "IMPLEMENTED_BY_BYOC" },
      { targetType: "deployment", targetId: deployment.id, relation: "DEPLOYED_AS" },
      { targetType: "commitment", targetId: contract.id, relation: "EVIDENCES_COMMITMENT" },
      { targetType: "commitment", targetId: "bilateral_commit_1", relation: "EVIDENCES_COMMITMENT" },
      { targetType: "commitment", targetId: vfCommitment.id, relation: "EVIDENCES_COMMITMENT" },
      { targetType: "operation", targetId: opRecord.id, relation: "BELONGS_TO_WORKFLOW" },
      { targetType: "ledger_entry", targetId: String(latestLedger.sequence), relation: "RECORDED_IN_LEDGER" },
    ];

    for (const spec of linkSpecs) {
      linker.attachLink({
        fileId,
        targetType: spec.targetType,
        targetId: spec.targetId,
        relation: spec.relation,
        createdByActorId: "actor:human:elena",
      });
    }

    const resolvedAll = linker.resolveLinksForFile(fileId);
    assert.equal(resolvedAll.length, linkSpecs.length);
    for (const item of resolvedAll) {
      assert.equal(item.resolved.exists, true, `Expected ${item.link.targetType}:${item.link.targetId} to exist`);
      assert.ok(item.resolved.entity !== undefined);
    }

    // Reverse lookup
    const byDeployment = linker.getFilesForTarget("deployment", deployment.id);
    assert.equal(byDeployment.length, 1);
    assert.equal(byDeployment[0].fileId, fileId);

    // Duplicate edge prevention
    assert.throws(
      () =>
        linker.attachLink({
          fileId,
          targetType: "deployment",
          targetId: deployment.id,
          relation: "DEPLOYED_AS",
          createdByActorId: "actor:human:elena",
        }),
      FileConflictError
    );

    // Fail-closed on missing target
    assert.throws(
      () =>
        linker.attachLink({
          fileId,
          targetType: "capability",
          targetId: "nonexistent:cap",
          relation: "GENERATED_BY_CAPABILITY",
          createdByActorId: "actor:human:elena",
        }),
      FileNotFoundError
    );

    // Detach link
    const firstLinkId = resolvedAll[0].link.id;
    assert.equal(linker.detachLink(firstLinkId), true);
    assert.equal(linker.detachLink(firstLinkId), false);
    assert.equal(linker.getLinksForFile(fileId).length, linkSpecs.length - 1);

    await runtime.close();
  });
});

describe("M1: Iteration 2 Remediation Regressions & Storage Env Contract", () => {
  it("rejects mixed-case .GIT paths before disk writes, guards batch symlinks, rejects HEAD/refs/ branches, and avoids tag collision in createBranch", async () => {
    const baseDir = await makeTempDir("git-remediation");
    const gitProvider = new IsomorphicGitRepoProvider({ baseDir });
    const init = await gitProvider.initRepo("acme", "sec-repo", "main");
    const author = { name: "Sec Tester", email: "sec@econara.io", timestamp: 1700005000 };

    // Capture exact .git/config bytes before adversarial .GIT/config attempt
    const gitConfigPath = path.join(init.repoDir, ".git", "config");
    const configBefore = await fsp.readFile(gitConfigPath);

    await assert.rejects(
      () =>
        gitProvider.writeFilesAndCommit({
          companyId: "acme",
          repoId: "sec-repo",
          branch: "main",
          message: "case bypass .GIT/config",
          author,
          files: [{ repoPath: ".GIT/config", content: "[core]\n\tpwned = true\n" }],
        }),
      FilePathTraversalError
    );

    await assert.rejects(
      () =>
        gitProvider.writeFilesAndCommit({
          companyId: "acme",
          repoId: "sec-repo",
          branch: "main",
          message: "nested mixed-case .Git",
          author,
          files: [{ repoPath: "sub/.Git/HEAD", content: "ref: refs/heads/evil\n" }],
        }),
      FilePathTraversalError
    );

    // .git/config must remain untouched byte-for-byte
    const configAfter = await fsp.readFile(gitConfigPath);
    assert.deepEqual(configAfter, configBefore);

    // Multi-file batch atomicity: if a later file is a symlink, earlier file must NOT be written
    const seed = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "sec-repo",
      branch: "main",
      message: "seed commit",
      author,
      files: [{ repoPath: "README.md", content: "# Seed\n" }],
    });
    const outsideTarget = path.join(baseDir, "outside.txt");
    await fsp.writeFile(outsideTarget, "outside", "utf8");
    await fsp.symlink(outsideTarget, path.join(init.repoDir, "evil-link.txt"));

    await assert.rejects(
      () =>
        gitProvider.writeFilesAndCommit({
          companyId: "acme",
          repoId: "sec-repo",
          branch: "main",
          message: "atomic batch check",
          author,
          files: [
            { repoPath: "never-written.txt", content: "should not exist on disk" },
            { repoPath: "evil-link.txt", content: "overwrite symlink" },
          ],
        }),
      FilePathTraversalError
    );
    assert.equal(fs.existsSync(path.join(init.repoDir, "never-written.txt")), false);

    // Reject reserved branch names ("HEAD", "head", "refs/heads/foo")
    await assert.rejects(
      () => gitProvider.initRepo("acme", "head-repo", "HEAD"),
      FileValidationError
    );
    await assert.rejects(
      () => gitProvider.createBranch("acme", "sec-repo", "HEAD", "main"),
      FileValidationError
    );
    await assert.rejects(
      () => gitProvider.createBranch("acme", "sec-repo", "refs/heads/other", "main"),
      FileValidationError
    );

    // createBranch checks refs/heads/<branch> so an identically named tag does not block branch creation
    await git.tag({ fs, dir: init.repoDir, ref: "v1.0.0", object: seed.commitOid });
    await gitProvider.createBranch("acme", "sec-repo", "v1.0.0", "main");
    const branches = await gitProvider.listBranches("acme", "sec-repo");
    assert.ok(branches.includes("v1.0.0"));

    // Creating the same branch a second time still fails
    await assert.rejects(
      () => gitProvider.createBranch("acme", "sec-repo", "v1.0.0", "main"),
      FileValidationError
    );
  });

  it("blocks all 3 secret-smuggling bypasses in ExternalSourceConnectorRegistry", () => {
    const registry = new ExternalSourceConnectorRegistry();

    // 1. Modern OpenAI/service keys (sk-proj-, sk-svcacct-, sk-admin-)
    for (const token of [
      "sk-proj-1234567890abcdef_xyz9876543210",
      "sk-svcacct-1234567890abcdef_xyz9876543210",
      "sk-admin-1234567890abcdef_xyz9876543210",
    ]) {
      assert.throws(
        () =>
          registry.registerSource({
            companyId: "acme",
            name: "Leak OpenAI Key",
            provider: "s3_compatible",
            config: { note: token },
            createdByActorId: "actor:human:admin",
          }),
        FileValidationError
      );
    }

    // 2. credentialRefFake, CREDENTIALREF, and credentialRef anywhere inside config (outside top-level field)
    for (const badConfig of [
      { credentialRefFake: "raw-secret-value-not-a-ref" },
      { CREDENTIALREF: "raw-secret-case-bypass" },
      { credentialRef: "vault:prod/inside-config" },
      { nested: { credentialRef: "env:NESTED_SECRET" } },
    ] as Record<string, unknown>[]) {
      assert.throws(
        () =>
          registry.registerSource({
            companyId: "acme",
            name: "Leak Credential Key",
            provider: "s3_compatible",
            config: badConfig,
            createdByActorId: "actor:human:admin",
          }),
        FileValidationError
      );
    }

    // 3. Single-token URL userinfo (https://token@github.com/org/repo)
    assert.throws(
      () =>
        registry.registerSource({
          companyId: "acme",
          name: "Leak Single Token URL",
          provider: "external_git",
          config: { remoteUrl: "https://mysecrettoken@github.com/org/repo.git" },
          createdByActorId: "actor:human:admin",
        }),
      FileValidationError
    );

    // Top-level symbolic credentialRef still succeeds cleanly
    const valid = registry.registerSource({
      companyId: "acme",
      name: "Valid S3",
      provider: "s3_compatible",
      credentialRef: "vault:prod/s3/credentials",
      config: { bucket: "econara-prod", endpoint: "https://s3.us-east-1.amazonaws.com" },
      createdByActorId: "actor:human:admin",
    });
    assert.equal(valid.credentialRef, "vault:prod/s3/credentials");
  });

  it("selects v2 on same-millisecond rollback and keeps state/ledger atomic on DeploymentRecordSchema failure", () => {
    const ledger = new CryptographicLedger();
    const deployments = new DeploymentRegistry("acme", { ledger });
    const h1 = sha256Hex("v1");
    const h2 = sha256Hex("v2");
    const h3 = sha256Hex("v3");

    // Force identical millisecond timestamps across v1 -> v2 -> v3
    const fixedIso = "2026-11-26T06:00:00.000Z";
    const origToIso = Date.prototype.toISOString;
    Date.prototype.toISOString = () => fixedIso;
    let v1Id = "";
    let v3Id = "";
    try {
      const v1 = deployments.createDeployment({
        projectId: "proj-1",
        name: "pricing-svc",
        targetEnv: "production",
        pinnedContentSha256: h1,
        pinnedVersion: 1,
        promotedByActorId: "actor:human:ops",
      });
      const v2 = deployments.promoteDeployment({
        projectId: "proj-1",
        name: "pricing-svc",
        targetEnv: "production",
        pinnedContentSha256: h2,
        pinnedVersion: 2,
        promotedByActorId: "actor:human:ops",
      });
      const v3 = deployments.promoteDeployment({
        projectId: "proj-1",
        name: "pricing-svc",
        targetEnv: "production",
        pinnedContentSha256: h3,
        pinnedVersion: 3,
        promotedByActorId: "actor:human:ops",
      });
      assert.equal(v1.promotedAt, fixedIso);
      assert.equal(v2.promotedAt, fixedIso);
      assert.equal(v3.promotedAt, fixedIso);
      v1Id = v1.id;
      v3Id = v3.id;
    } finally {
      Date.prototype.toISOString = origToIso;
    }

    const rolled = deployments.rollbackDeployment(v3Id, "actor:human:ops");
    assert.equal(rolled.pinnedVersion, 2);
    assert.equal(rolled.pinnedContentSha256, h2);
    assert.equal(deployments.getDeployment(v1Id)?.status, "superseded");

    // Schema validation failure (e.g. empty workspaceId) MUST NOT supersede active deployment or append to ledger
    const ledgerLenBefore = ledger.getEntries().length;
    assert.throws(
      () =>
        deployments.promoteDeployment({
          workspaceId: "",
          projectId: "proj-1",
          name: "pricing-svc",
          targetEnv: "production",
          pinnedContentSha256: sha256Hex("v4"),
          pinnedVersion: 4,
          promotedByActorId: "actor:human:ops",
        }),
      FileValidationError
    );
    assert.equal(deployments.getDeployment(rolled.id)?.status, "active");
    assert.equal(deployments.getActiveDeployment("proj-1", "production", "pricing-svc")?.id, rolled.id);
    assert.equal(ledger.getEntries().length, ledgerLenBefore);
  });

  it("rejects explicit link id collisions in EnterpriseGraphLinker.attachLink without overwriting", () => {
    const linker = new EnterpriseGraphLinker("acme");
    linker.attachLink(
      {
        id: "link_explicit_1",
        fileId: "file_1",
        targetType: "capability",
        targetId: "cap:alpha",
        relation: "GENERATED_BY_CAPABILITY",
        createdByActorId: "actor:human:ops",
      },
      { verifyTarget: false }
    );

    assert.throws(
      () =>
        linker.attachLink(
          {
            id: "link_explicit_1",
            fileId: "file_2",
            targetType: "capability",
            targetId: "cap:beta",
            relation: "GENERATED_BY_CAPABILITY",
            createdByActorId: "actor:human:ops",
          },
          { verifyTarget: false }
        ),
      FileConflictError
    );

    assert.equal(linker.getLinksForFile("file_1").length, 1);
    assert.equal(linker.getLinksForFile("file_2").length, 0);
  });

  it("honors ECONARA_FILES_DATA_DIR, ECONARA_DATA_DIR, and ECONARA_STORAGE_DIR when baseDir is omitted", async () => {
    const filesOverrideDir = await makeTempDir("env-files-override");
    const dataRootDir = await makeTempDir("env-data-root");
    const storageRootDir = await makeTempDir("env-storage-root");

    const prevFilesDir = process.env.ECONARA_FILES_DATA_DIR;
    const prevDataDir = process.env.ECONARA_DATA_DIR;
    const prevStorageDir = process.env.ECONARA_STORAGE_DIR;

    const restoreEnv = () => {
      if (prevFilesDir === undefined) delete process.env.ECONARA_FILES_DATA_DIR;
      else process.env.ECONARA_FILES_DATA_DIR = prevFilesDir;
      if (prevDataDir === undefined) delete process.env.ECONARA_DATA_DIR;
      else process.env.ECONARA_DATA_DIR = prevDataDir;
      if (prevStorageDir === undefined) delete process.env.ECONARA_STORAGE_DIR;
      else process.env.ECONARA_STORAGE_DIR = prevStorageDir;
    };

    try {
      // 1. ECONARA_FILES_DATA_DIR wins over ECONARA_DATA_DIR and ECONARA_STORAGE_DIR
      process.env.ECONARA_FILES_DATA_DIR = filesOverrideDir;
      process.env.ECONARA_DATA_DIR = dataRootDir;
      process.env.ECONARA_STORAGE_DIR = storageRootDir;

      const cas1 = new LocalManagedCASProvider();
      const git1 = new IsomorphicGitRepoProvider();
      assert.equal(cas1.getBaseDir(), path.resolve(filesOverrideDir));
      assert.equal(git1.getBaseDir(), path.resolve(filesOverrideDir));

      const putRes = await cas1.putObject("acme", { content: Buffer.from("env-isolated") });
      assert.equal(
        fs.existsSync(
          path.join(filesOverrideDir, "cas", "acme", putRes.objectHash.slice(0, 2), putRes.objectHash)
        ),
        true
      );
      const repoInit = await git1.initRepo("acme", "env-repo", "main");
      assert.ok(repoInit.repoDir.startsWith(await fsp.realpath(filesOverrideDir)));

      // 2. Fallback to ECONARA_DATA_DIR/files when ECONARA_FILES_DATA_DIR is unset
      delete process.env.ECONARA_FILES_DATA_DIR;
      const cas2 = new LocalManagedCASProvider();
      const git2 = new IsomorphicGitRepoProvider();
      assert.equal(cas2.getBaseDir(), path.resolve(dataRootDir, "files"));
      assert.equal(git2.getBaseDir(), path.resolve(dataRootDir, "files"));

      // 3. Fallback to ECONARA_STORAGE_DIR/files when both ECONARA_FILES_DATA_DIR & ECONARA_DATA_DIR are unset
      delete process.env.ECONARA_DATA_DIR;
      const cas3 = new LocalManagedCASProvider();
      const git3 = new IsomorphicGitRepoProvider();
      assert.equal(cas3.getBaseDir(), path.resolve(storageRootDir, "files"));
      assert.equal(git3.getBaseDir(), path.resolve(storageRootDir, "files"));
    } finally {
      restoreEnv();
    }
  });
});

describe("M1: Iteration 3 Remediation Regressions", () => {
  it("commits cleanly to tag-colliding branches without detaching HEAD and prefers branch refs on read/log/diff", async () => {
    const baseDir = await makeTempDir("git-tag-branch-collision");
    const gitProvider = new IsomorphicGitRepoProvider({ baseDir });
    const init = await gitProvider.initRepo("acme", "release-repo", "main");
    const author = { name: "Release Bot", email: "release@econara.io", timestamp: 1700006000 };

    const seed = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "release-repo",
      branch: "main",
      message: "seed v1",
      author,
      files: [{ repoPath: "a.txt", content: "v1\n" }],
    });

    // Create tag release-1.0 at seed, then create branch release-1.0 from main
    await git.tag({ fs, dir: init.repoDir, ref: "release-1.0", object: seed.commitOid });
    await gitProvider.createBranch("acme", "release-repo", "release-1.0", "main");

    // Commit to branch release-1.0; must update refs/heads/release-1.0 and keep HEAD symbolic
    const c2 = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "release-repo",
      branch: "release-1.0",
      message: "commit on release-1.0 branch",
      author: { ...author, timestamp: 1700006100 },
      files: [
        { repoPath: "a.txt", content: "v2\n" },
        { repoPath: "branch-only.txt", content: "on-branch\n" },
      ],
    });

    const headContent = await fsp.readFile(path.join(init.repoDir, ".git", "HEAD"), "utf8");
    assert.equal(headContent.trim(), "ref: refs/heads/release-1.0");
    assert.equal(
      await git.resolveRef({ fs, dir: init.repoDir, ref: "refs/heads/release-1.0" }),
      c2.commitOid
    );
    assert.equal(
      await git.resolveRef({ fs, dir: init.repoDir, ref: "refs/tags/release-1.0" }),
      seed.commitOid
    );

    // readFileAtRef, listFilesAtRef, listCommits, diffRefs prefer branch over tag for short ref
    const readViaBranchRef = await gitProvider.readFileAtRef(
      "acme",
      "release-repo",
      "refs/heads/release-1.0",
      "a.txt"
    );
    const readViaShortRef = await gitProvider.readFileAtRef(
      "acme",
      "release-repo",
      "release-1.0",
      "a.txt"
    );
    const readViaTagRef = await gitProvider.readFileAtRef(
      "acme",
      "release-repo",
      "refs/tags/release-1.0",
      "a.txt"
    );
    assert.equal(readViaBranchRef.content.toString("utf8"), "v2\n");
    assert.equal(readViaShortRef.content.toString("utf8"), "v2\n");
    assert.equal(readViaShortRef.commitOid, c2.commitOid);
    assert.equal(readViaTagRef.content.toString("utf8"), "v1\n");
    assert.equal(readViaTagRef.commitOid, seed.commitOid);

    const filesOnBranch = await gitProvider.listFilesAtRef("acme", "release-repo", "release-1.0");
    assert.deepEqual(filesOnBranch, ["a.txt", "branch-only.txt"]);
    const commitsOnBranch = await gitProvider.listCommits("acme", "release-repo", "release-1.0");
    assert.equal(commitsOnBranch.length, 2);
    assert.equal(commitsOnBranch[0].oid, c2.commitOid);

    const diffTagToBranch = await gitProvider.diffRefs(
      "acme",
      "release-repo",
      "refs/tags/release-1.0",
      "release-1.0"
    );
    assert.equal(diffTagToBranch.some((d) => d.repoPath === "a.txt" && d.status === "modified"), true);

    // Also verify writeFilesAndCommit auto-creating a new branch that collides with an existing tag
    await git.tag({ fs, dir: init.repoDir, ref: "release-2.0", object: seed.commitOid });
    const c3 = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "release-repo",
      branch: "release-2.0",
      message: "auto-create branch colliding with tag",
      author: { ...author, timestamp: 1700006200 },
      files: [{ repoPath: "a.txt", content: "v3\n" }],
    });
    const headAfterAuto = await fsp.readFile(path.join(init.repoDir, ".git", "HEAD"), "utf8");
    assert.equal(headAfterAuto.trim(), "ref: refs/heads/release-2.0");
    assert.equal(
      await git.resolveRef({ fs, dir: init.repoDir, ref: "refs/heads/release-2.0" }),
      c3.commitOid
    );
  });

  it("rejects *CredentialRef suffix keys inside StorageSource.config while preserving top-level credentialRef", () => {
    const registry = new ExternalSourceConnectorRegistry();

    for (const badConfig of [
      { myCredentialRef: "raw-plaintext-secret" },
      { aws_credentialRef: "raw-plaintext-secret" },
      { backup_credentialRef: "vault:prod/backup" },
      { nested: [{ awsCredentialRef: "raw-secret" }] },
    ] as Record<string, unknown>[]) {
      assert.throws(
        () =>
          registry.registerSource({
            companyId: "acme",
            name: "Suffix CredentialRef Bypass",
            provider: "s3_compatible",
            config: badConfig,
            createdByActorId: "actor:human:admin",
          }),
        FileValidationError
      );
    }

    const valid = registry.registerSource({
      companyId: "acme",
      name: "Top-level CredentialRef Valid",
      provider: "s3_compatible",
      credentialRef: "kms:prod/s3-key",
      config: { bucket: "econara-bucket", region: "us-west-2" },
      createdByActorId: "actor:human:admin",
    });
    assert.equal(valid.credentialRef, "kms:prod/s3-key");
  });

  it("rejects intra-batch duplicate and file/directory prefix collisions before touching disk or .git/index", async () => {
    const baseDir = await makeTempDir("git-batch-collisions");
    const gitProvider = new IsomorphicGitRepoProvider({ baseDir });
    const init = await gitProvider.initRepo("acme", "batch-repo", "main");
    const author = { name: "Batch Tester", email: "batch@econara.io", timestamp: 1700007000 };

    await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "batch-repo",
      branch: "main",
      message: "initial seed",
      author,
      files: [{ repoPath: "init.txt", content: "init\n" }],
    });

    const badBatches = [
      [
        { repoPath: "ok-before.txt", content: "1" },
        { repoPath: "coll", content: "file" },
        { repoPath: "coll/sub.txt", content: "nested" },
      ],
      [
        { repoPath: "ok-before.txt", content: "1" },
        { repoPath: "coll/sub.txt", content: "nested" },
        { repoPath: "coll", content: "file" },
      ],
      [
        { repoPath: "ok-before.txt", content: "1" },
        { repoPath: "a/b", content: "file" },
        { repoPath: "a/b/c.txt", content: "nested" },
      ],
      [
        { repoPath: "ok-before.txt", content: "1" },
        { repoPath: "dup.txt", content: "first" },
        { repoPath: "dup.txt", content: "second" },
      ],
    ];

    for (const files of badBatches) {
      await assert.rejects(
        () =>
          gitProvider.writeFilesAndCommit({
            companyId: "acme",
            repoId: "batch-repo",
            branch: "main",
            message: "should fail pre-validation",
            author,
            files,
          }),
        FileValidationError
      );
      assert.equal(fs.existsSync(path.join(init.repoDir, "ok-before.txt")), false);
      assert.equal(fs.existsSync(path.join(init.repoDir, "coll")), false);
      assert.equal(fs.existsSync(path.join(init.repoDir, "a")), false);
      assert.equal(fs.existsSync(path.join(init.repoDir, "dup.txt")), false);

      const matrix = await git.statusMatrix({ fs, dir: init.repoDir });
      assert.deepEqual(matrix, [["init.txt", 1, 1, 1]]);
    }

    // Sibling path sharing only string prefix (not directory segment) must succeed
    const ok = await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "batch-repo",
      branch: "main",
      message: "non-colliding prefix",
      author,
      files: [
        { repoPath: "coll", content: "file" },
        { repoPath: "coll2/sub.txt", content: "sibling" },
      ],
    });
    assert.equal(ok.files.length, 2);
  });

  it("prevents ledger_entry leading-zero/64-char numeric coercion and treats falsy knowledge_node lookups as missing", async () => {
    const ledger = new CryptographicLedger();
    await ledger.appendDurable("EVT_ONE", { ok: true });

    for (const falsyReturn of [undefined, null, false, "", 0]) {
      const linker = new EnterpriseGraphLinker("acme", {
        ledger,
        knowledgeNodeLookup: () => falsyReturn,
      });

      // Canonical sequences still resolve
      assert.equal(linker.resolveTarget("ledger_entry", "0").exists, true);
      assert.equal(linker.resolveTarget("ledger_entry", "1").exists, true);

      // 64-zero hash or leading-zero integer strings must NOT coerce to seq 0 or 1
      assert.equal(linker.resolveTarget("ledger_entry", "0".repeat(64)).exists, false);
      assert.equal(linker.resolveTarget("ledger_entry", "0001").exists, false);
      assert.equal(linker.resolveTarget("ledger_entry", "00").exists, false);

      // Falsy knowledge_node return values must report exists: false and fail attachLink
      assert.equal(linker.resolveTarget("knowledge_node", "missing-node").exists, false);
      assert.throws(
        () =>
          linker.attachLink({
            fileId: "file_1",
            targetType: "knowledge_node",
            targetId: "missing-node",
            relation: "REFERENCES",
            createdByActorId: "actor:human:ops",
          }),
        FileNotFoundError
      );
    }
  });

  it("rejects case-insensitive refs/ branch names and invalid listCommits depth <= 0 or non-integer", async () => {
    const baseDir = await makeTempDir("git-branch-depth-validation");
    const gitProvider = new IsomorphicGitRepoProvider({ baseDir });
    await gitProvider.initRepo("acme", "val-repo", "main");
    const author = { name: "Val Tester", email: "val@econara.io", timestamp: 1700008000 };

    await gitProvider.writeFilesAndCommit({
      companyId: "acme",
      repoId: "val-repo",
      branch: "main",
      message: "seed",
      author,
      files: [{ repoPath: "README.md", content: "# Hi\n" }],
    });

    for (const badBranch of ["REFS/heads/main", "Refs/tags/v1", "rEfS/custom"]) {
      await assert.rejects(
        () => gitProvider.createBranch("acme", "val-repo", badBranch, "main"),
        FileValidationError
      );
      await assert.rejects(
        () =>
          gitProvider.writeFilesAndCommit({
            companyId: "acme",
            repoId: "val-repo",
            branch: badBranch,
            message: "bad branch",
            author,
            files: [{ repoPath: "a.txt", content: "x" }],
          }),
        FileValidationError
      );
    }

    for (const badDepth of [0, -1, -50, Number.NaN, 1.5, Number.POSITIVE_INFINITY]) {
      await assert.rejects(
        () => gitProvider.listCommits("acme", "val-repo", "main", badDepth),
        FileValidationError
      );
    }

    const validOne = await gitProvider.listCommits("acme", "val-repo", "main", 1);
    assert.equal(validOne.length, 1);
  });
});
