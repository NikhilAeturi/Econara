import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { join } from "node:path";
import {
  type EconaraTestServerHandle,
  getTestActors,
  requestJson,
  requestRaw,
  sha256Hex,
  startEconaraTestServer,
  stopEconaraTestServer,
  type TestActorsBundle,
  uploadMultipart,
} from "./_harness";

interface FileNodeDTO {
  id: string;
  companyId: string;
  name: string;
  sizeBytes: number;
  provider: string;
  version: number;
  providerRef?: {
    objectHash?: string;
    repoId?: string;
    branch?: string;
    commitOid?: string;
    repoPath?: string;
  };
}

interface FileCreateResponse {
  success?: boolean;
  error?: string;
  code?: string;
  file?: FileNodeDTO;
  version?: { version: number; contentSha256: string; commitOid?: string };
}

interface ErrorResponse {
  success?: boolean;
  error?: string;
  code?: string;
  details?: Record<string, unknown>;
}

interface SourceResponse {
  success?: boolean;
  error?: string;
  code?: string;
  source?: {
    id: string;
    provider: string;
    implementationStatus: string;
    status: string;
  };
  sources?: Array<{ id: string; provider: string; implementationStatus: string }>;
}

interface DeploymentDTO {
  id: string;
  companyId: string;
  projectId: string;
  name: string;
  targetEnv: string;
  pinnedCommitOid?: string;
  pinnedContentSha256: string;
  pinnedVersion: number;
  status: string;
}

interface DeploymentsResponse {
  success?: boolean;
  error?: string;
  code?: string;
  deployment?: DeploymentDTO;
  deployments?: DeploymentDTO[];
}

const NIST_EMPTY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

describe("Tier 2 BVA & Security: Storage, Git & Deployments (F1–F4)", () => {
  let server: EconaraTestServerHandle | null = null;
  let actors: TestActorsBundle;

  const baseUrl = (): string => {
    assert.ok(server, "Econara test server must be running");
    return server.baseUrl;
  };

  before(async () => {
    server = await startEconaraTestServer({ seedHistoricalFiles: true });
    actors = await getTestActors(server.baseUrl);
  });

  after(async () => {
    if (server) {
      const h = server;
      server = null;
      await stopEconaraTestServer(h);
      if (!h.external && h.dataDir) {
        await assert.rejects(
          () => fs.stat(h.dataDir),
          /ENOENT/,
          "Temporary isolated server dataDir must be removed after stopEconaraTestServer()"
        );
      }
    }
  });

  // ── F1: Storage Provider SPI & Local Managed CAS ──

  it("[F1-T2-01] handles 0-byte upload with NIST empty SHA-256 and rejects Range on empty file (416)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const filename = `empty-${suffix}.bin`;

    const uploadRes = await uploadMultipart<FileCreateResponse>(baseUrl(), "/api/files", {
      actor: actors.executive,
      fields: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        category: "dataset",
      },
      files: [
        {
          fieldName: "file",
          filename,
          content: Buffer.alloc(0),
          contentType: "application/octet-stream",
        },
      ],
    });

    assert.equal(uploadRes.status, 201, `Expected 201 for 0-byte upload: ${uploadRes.rawText}`);
    assert.ok(uploadRes.data?.file, `Expected file payload: ${uploadRes.rawText}`);
    const file = uploadRes.data.file;
    assert.equal(file.sizeBytes, 0);
    assert.equal(file.provider, "managed_cas_local");
    assert.equal(file.providerRef?.objectHash, NIST_EMPTY_SHA256);

    const fullRes = await requestRaw(baseUrl(), `/api/files/${file.id}/content`, {
      actor: actors.executive,
    });
    assert.equal(fullRes.status, 200);
    assert.equal(fullRes.body.byteLength, 0);
    assert.equal(fullRes.headers.get("x-content-sha256"), NIST_EMPTY_SHA256);

    const rangeRes = await requestRaw(baseUrl(), `/api/files/${file.id}/content`, {
      actor: actors.executive,
      headers: { Range: "bytes=0-0" },
    });
    assert.equal(
      rangeRes.status,
      416,
      `Expected 416 Range Not Satisfiable on 0-byte file, got ${rangeRes.status}`
    );
  });

  it("[F1-T2-02] rejects out-of-bounds and inverted byte Range headers on CAS download (416)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const payload = Buffer.alloc(512, 0x41);

    const uploadRes = await uploadMultipart<FileCreateResponse>(baseUrl(), "/api/files", {
      actor: actors.executive,
      fields: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        category: "artifact",
      },
      files: [
        {
          fieldName: "file",
          filename: `range-bounds-${suffix}.bin`,
          content: payload,
          contentType: "application/octet-stream",
        },
      ],
    });

    assert.equal(uploadRes.status, 201, `Upload failed: ${uploadRes.rawText}`);
    assert.ok(uploadRes.data?.file?.id, "Missing uploaded file id");
    const fileId = uploadRes.data.file.id;

    const oobRange = await requestRaw(baseUrl(), `/api/files/${fileId}/content`, {
      actor: actors.executive,
      headers: { Range: "bytes=5000-6000" },
    });
    assert.equal(oobRange.status, 416, "Out-of-bounds Range must return 416");

    const invertedRange = await requestRaw(baseUrl(), `/api/files/${fileId}/content`, {
      actor: actors.executive,
      headers: { Range: "bytes=200-100" },
    });
    assert.equal(invertedRange.status, 416, "Inverted Range must return 416");
  });

  it("[F1-T2-03] rejects mismatched expectedSha256 checksum (422/400) and empty multipart upload without file (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const wrongHash = "f".repeat(64);

    const badHashRes = await uploadMultipart<ErrorResponse>(baseUrl(), "/api/files", {
      actor: actors.executive,
      fields: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        expectedSha256: wrongHash,
      },
      files: [
        {
          fieldName: "file",
          filename: `bad-sha-${suffix}.txt`,
          content: Buffer.from("authentic-bytes", "utf8"),
          contentType: "text/plain",
        },
      ],
    });
    assert.ok(
      badHashRes.status === 422 || badHashRes.status === 400,
      `Expected 422 or 400 for mismatched expectedSha256, got ${badHashRes.status}: ${badHashRes.rawText}`
    );
    assert.ok(badHashRes.data, `Expected JSON error body: ${badHashRes.rawText}`);
    assert.equal(badHashRes.data.success, false);

    const missingFileRes = await uploadMultipart<ErrorResponse>(baseUrl(), "/api/files", {
      actor: actors.executive,
      fields: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(
      missingFileRes.status,
      400,
      `Expected 400 for multipart upload missing file field, got ${missingFileRes.status}: ${missingFileRes.rawText}`
    );
    assert.ok(missingFileRes.data);
    assert.equal(missingFileRes.data.success, false);
  });

  it("[F1-T2-04] rejects path traversal sequences and null bytes in CAS filenames (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const traversalNames = [
      `../../etc/passwd-${suffix}`,
      `..\\evil-${suffix}.txt`,
      `null\0byte-${suffix}.txt`,
    ];

    for (const badName of traversalNames) {
      const res = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
        method: "POST",
        actor: actors.executive,
        body: {
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          name: badName,
          content: "blocked",
          provider: "managed_cas_local",
        },
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for traversal/null filename '${badName}', got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data, `Expected JSON error response: ${res.rawText}`);
      assert.equal(res.data.success, false);
    }
  });

  it("[F1-T2-05] blocks cross-tenant CAS content access and evaluates conditional If-None-Match ETag headers", async () => {
    const suffix = randomUUID().slice(0, 8);
    const bodyText = `confidential-manifest-${suffix}`;

    const createRes = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `manifest-${suffix}.txt`,
        content: bodyText,
        mimeType: "text/plain",
        provider: "managed_cas_local",
      },
    });
    assert.equal(createRes.status, 201, `Create failed: ${createRes.rawText}`);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const deniedNamedRead = await requestJson<ErrorResponse>(baseUrl(),
      `/api/core/files?companyId=${actors.executive.companyId}&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&download=${fileId}`,
      { headers: { Authorization: `Bearer ${actors.crossCompany.accessKey}` } }
    );
    assert.equal(deniedNamedRead.status, 404, deniedNamedRead.rawText);

    const crossRead = await requestRaw(baseUrl(), `/api/files/${fileId}/content`, {
      headers: actors.crossCompany.headers,
    });
    assert.equal(crossRead.status, 404, crossRead.body.toString("utf8"));
    const scopedError = JSON.parse(crossRead.body.toString("utf8")) as ErrorResponse;
    assert.equal(scopedError.success, false);

    // ETag mismatch must return full 200 with ETag & verified SHA-256
    const mismatchRes = await requestRaw(baseUrl(), `/api/files/${fileId}/content`, {
      actor: actors.executive,
      headers: { "If-None-Match": '"stale-etag-value"' },
    });
    assert.equal(mismatchRes.status, 200);
    assert.equal(sha256Hex(mismatchRes.body), sha256Hex(bodyText));
    const etag = mismatchRes.headers.get("etag");
    assert.ok(etag, "Expected ETag header on CAS download");

    const matchRes = await requestRaw(baseUrl(), `/api/files/${fileId}/content`, {
      actor: actors.executive,
      headers: { "If-None-Match": etag },
    });
    assert.equal(matchRes.status, 304);
    assert.equal(matchRes.body.length, 0);
  });

  // ── F2: Git Repository Provider ──

  it("[F2-T2-01] rejects .git internal metadata paths and traversal in repoPath (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const badRepoPaths = [".git/config", "src/.git/hooks/pre-commit", "../escape.ts", "dir/../../secret.ts"];

    for (const repoPath of badRepoPaths) {
      const res = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
        method: "POST",
        actor: actors.developer,
        body: {
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          name: `bad-git-path-${suffix}.ts`,
          category: "source_code",
          provider: "git_repo",
          repoId: `repo-sec-${suffix}`,
          branch: "main",
          repoPath,
          commitMessage: "should fail",
          content: "export const bad = true;",
        },
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for illegal repoPath '${repoPath}', got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.equal(res.data.success, false);
    }
  });

  it("[F2-T2-02] rejects invalid and injection-like Git branch names (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const badBranches = ["HEAD", "refs/heads/main", "bad..branch", "feat branch", "-leading-dash", "main.lock"];

    for (const branch of badBranches) {
      const res = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
        method: "POST",
        actor: actors.developer,
        body: {
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          name: `branch-guard-${suffix}.ts`,
          category: "source_code",
          provider: "git_repo",
          repoId: `repo-branch-${suffix}`,
          branch,
          repoPath: "src/index.ts",
          commitMessage: "invalid branch",
          content: "export const x = 1;",
        },
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for invalid Git branch '${branch}', got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.equal(res.data.success, false);
    }
  });

  it("[F2-T2-03] rejects unsafe repoId values containing traversal, leading dots, or slashes (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const badRepoIds = ["../repo", ".hidden-repo", "org/subrepo", `bad\\repo-${suffix}`];

    for (const repoId of badRepoIds) {
      const res = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
        method: "POST",
        actor: actors.developer,
        body: {
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          name: `repoid-${suffix}.ts`,
          category: "source_code",
          provider: "git_repo",
          repoId,
          branch: "main",
          repoPath: "src/app.ts",
          commitMessage: "bad repoId",
          content: "export const y = 2;",
        },
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for invalid repoId '${repoId}', got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.equal(res.data.success, false);
    }
  });

  it("[F2-T2-04] returns 404 JSON error for nonexistent Git commit OID on content and diff endpoints", async () => {
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-oid-${suffix}`;
    const missingOid = "0".repeat(40);

    const createRes = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `heuristic-${suffix}.ts`,
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/heuristic.ts",
        commitMessage: "feat: initial commit",
        content: "export const rate = 1.1;",
      },
    });
    assert.equal(createRes.status, 201, `Git file create failed: ${createRes.rawText}`);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;
    const validOid = createRes.data.file.providerRef?.commitOid ?? createRes.data.version?.commitOid;
    assert.ok(validOid, "Expected commitOid from Git file creation");

    const contentMissing = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${fileId}/content?commit=${missingOid}`,
      { actor: actors.developer }
    );
    assert.equal(
      contentMissing.status,
      404,
      `Expected 404 for nonexistent commit OID, got ${contentMissing.status}: ${contentMissing.rawText}`
    );
    assert.ok(contentMissing.data, "Expected JSON 404 body from API handler");
    assert.equal(contentMissing.data.success, false);

    const diffMissing = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${fileId}/versions?fromCommit=${missingOid}&toCommit=${validOid}`,
      { actor: actors.developer }
    );
    assert.equal(
      diffMissing.status,
      404,
      `Expected 404 for diff with nonexistent commit OID, got ${diffMissing.status}: ${diffMissing.rawText}`
    );
    assert.ok(diffMissing.data, "Expected JSON 404 body from versions diff handler");
    assert.equal(diffMissing.data.success, false);
  });

  it("[F2-T2-05] rejects blank commitMessage (400) and guards binary Git diffs without crashing", async () => {
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-bin-${suffix}`;

    const blankCommitRes = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `blank-msg-${suffix}.ts`,
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/blank.ts",
        commitMessage: "   ",
        content: "export const z = 3;",
      },
    });
    assert.equal(
      blankCommitRes.status,
      400,
      `Expected 400 for whitespace commitMessage, got ${blankCommitRes.status}: ${blankCommitRes.rawText}`
    );
    assert.ok(blankCommitRes.data);
    assert.equal(blankCommitRes.data.success, false);

    // Binary Git diff guard via multipart/base64 or binary bytes
    const binV1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0xff]);
    const binV2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x09, 0x0a, 0xfe]);

    const createBin = await uploadMultipart<FileCreateResponse>(baseUrl(), "/api/files", {
      actor: actors.developer,
      fields: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        category: "artifact",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: `assets/logo-${suffix}.png`,
        commitMessage: "chore: add binary asset v1",
      },
      files: [
        {
          fieldName: "file",
          filename: `logo-${suffix}.png`,
          content: binV1,
          contentType: "image/png",
        },
      ],
    });
    assert.equal(createBin.status, 201, `Binary Git commit v1 failed: ${createBin.rawText}`);
    assert.ok(createBin.data?.file?.id);
    const fileId = createBin.data.file.id;

    const patchBin = await requestJson<FileCreateResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        contentBase64: binV2.toString("base64"),
        content: binV2.toString("latin1"),
        commitMessage: "chore: update binary asset v2",
      },
    });
    assert.equal(patchBin.status, 200, `Binary Git commit v2 failed: ${patchBin.rawText}`);

    const diffRes = await requestJson<{
      success?: boolean;
      diffs?: Array<{ isBinary?: boolean; patch?: string }>;
      diff?: { isBinary?: boolean; patch?: string };
    }>(baseUrl(), `/api/files/${fileId}/versions?fromVersion=1&toVersion=2`, {
      actor: actors.developer,
    });
    assert.equal(diffRes.status, 200, `Binary diff fetch failed: ${diffRes.rawText}`);
    assert.ok(diffRes.data);
    const firstDiff = diffRes.data.diffs?.[0] ?? diffRes.data.diff;
    assert.ok(firstDiff, `Expected structured diff payload: ${diffRes.rawText}`);
    assert.equal(firstDiff.isBinary, true, "Binary Git diff must mark isBinary: true");
  });

  // ── F3: External Source Registry & Cloud Extensibility ──

  it("[F3-T2-01] rejects spoofing a planned cloud provider as implemented (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    for (const provider of ["s3_compatible", "external_git"]) {
      const res = await requestJson<ErrorResponse>(baseUrl(), "/api/files/sources", {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `Spoofed ${provider} ${suffix}`,
          provider,
          implementationStatus: "implemented",
          credentialRef: "iam:arn:aws:iam::123456789012:role/econara-spoof",
          config: { bucket: "atlas-spoof" },
        },
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 when spoofing '${provider}' as implemented, got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.equal(res.data.success, false);
    }
  });

  it("[F3-T2-02] rejects plaintext secret keys inside StorageSource config (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const forbiddenConfigs: Array<Record<string, unknown>> = [
      { bucket: "atlas-b", secretAccessKey: "plain-secret-value" },
      { bucket: "atlas-b", nested: { password: "db-password" } },
      { container: "az-c", sas_token: "sv=2024-01-01&sig=abc" },
      { remote: "https://github.com/atlas/repo.git", apiKey: "key-123456" },
    ];

    for (const config of forbiddenConfigs) {
      const res = await requestJson<ErrorResponse>(baseUrl(), "/api/files/sources", {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `BadSecret-${suffix}`,
          provider: "s3_compatible",
          credentialRef: "vault:secret/data/s3",
          config,
        },
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for plaintext secret field in config, got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.equal(res.data.success, false);
    }
  });

  it("[F3-T2-03] rejects embedded URL credentials and known token/key patterns in source config (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const secretPayloads = [
      { endpoint: "https://admin:hunter2@github.com/atlas/ops.git" },
      { note: "ghp_1234567890abcdefghij123456" },
      { note: "AKIAIOSFODNN7EXAMPLE" },
      { pem: "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC\n-----END PRIVATE KEY-----" },
    ];

    for (const config of secretPayloads) {
      const res = await requestJson<ErrorResponse>(baseUrl(), "/api/files/sources", {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `EmbeddedSecret-${suffix}`,
          provider: "external_git",
          credentialRef: "vault:secret/data/git",
          config,
        },
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for embedded credential pattern, got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.equal(res.data.success, false);
    }
  });

  it("[F3-T2-04] rejects invalid non-symbolic credentialRef schemes (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const badRefs = ["plaintext:my-secret", "raw-secret-123", "http://vault.internal/token"];

    for (const credentialRef of badRefs) {
      const res = await requestJson<ErrorResponse>(baseUrl(), "/api/files/sources", {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `BadCredRef-${suffix}`,
          provider: "gcs",
          credentialRef,
          config: { bucket: "atlas-gcs-eu" },
        },
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for invalid credentialRef '${credentialRef}', got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.equal(res.data.success, false);
    }
  });

  it("[F3-T2-05] fails closed with 501 when attempting file creation on a planned external source", async () => {
    const suffix = randomUUID().slice(0, 8);
    const registerRes = await requestJson<SourceResponse>(baseUrl(), "/api/files/sources", {
      method: "POST",
      actor: actors.executive,
      body: {
        name: `Planned S3 ${suffix}`,
        provider: "s3_compatible",
        credentialRef: "iam:arn:aws:iam::123456789012:role/econara-planned",
        config: { bucket: `atlas-planned-${suffix}`, region: "us-east-1" },
      },
    });
    assert.equal(registerRes.status, 201, `Planned source registration failed: ${registerRes.rawText}`);
    assert.ok(registerRes.data?.source?.id);
    assert.equal(registerRes.data.source.implementationStatus, "planned");

    const uploadToPlanned = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `planned-write-${suffix}.txt`,
        content: "must not silently succeed locally",
        provider: "s3_compatible",
        sourceId: registerRes.data.source.id,
      },
    });
    assert.equal(
      uploadToPlanned.status,
      501,
      `Expected 501 Not Implemented for planned provider write, got ${uploadToPlanned.status}: ${uploadToPlanned.rawText}`
    );
    assert.ok(uploadToPlanned.data);
    assert.equal(uploadToPlanned.data.success, false);
  });

  // ── F4: Immutable Deployment Snapshot Isolation ──

  it("[F4-T2-01] forbids Git-backed deployment without immutable pinnedCommitOid (409/400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const fakeSha = sha256Hex(`branch-only-pin-${suffix}`);

    const res = await requestJson<ErrorResponse>(baseUrl(), "/api/deployments", {
      method: "POST",
      actor: actors.executive,
      body: {
        projectId: "proj-contract-settlement",
        workspaceId: "ws-fleet-ops",
        name: `mutable-branch-pin-${suffix}`,
        targetEnv: "production",
        repoId: `repo-pin-${suffix}`,
        pinnedBranch: "main",
        pinnedContentSha256: fakeSha,
        pinnedVersion: 1,
      },
    });
    assert.ok(
      res.status === 409 || res.status === 400,
      `Expected 409 or 400 for branch-only deployment pin without commitOid, got ${res.status}: ${res.rawText}`
    );
    assert.ok(res.data);
    assert.equal(res.data.success, false);
  });

  it("[F4-T2-02] requires the exact stored version, content digest, and Git commit for a promotion", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `deploy-artifact-${suffix}.ts`,
        category: "source_code",
        provider: "git_repo",
        repoId: `repo-dep-${suffix}`,
        branch: "main",
        repoPath: "src/deploy-target.ts",
        commitMessage: "feat: deploy candidate v1",
        content: `export const version = "${suffix}";`,
      },
    });
    assert.equal(createRes.status, 201, `Create failed: ${createRes.rawText}`);
    assert.ok(createRes.data?.file);
    const file = createRes.data.file;
    const commitOid = file.providerRef?.commitOid ?? createRes.data.version?.commitOid;
    const contentSha256 = createRes.data.version?.contentSha256;
    assert.ok(commitOid);
    assert.ok(contentSha256);
    const changedFirstDigit = (hex: string) => `${hex[0] === "0" ? "1" : "0"}${hex.slice(1)}`;
    const promotion = {
      projectId: "proj-contract-settlement", workspaceId: "ws-fleet-ops", name: `version-pin-${suffix}`,
      targetEnv: "production", sourceFileId: file.id, repoId: `repo-dep-${suffix}`, repoPath: "src/deploy-target.ts",
      pinnedBranch: "main", pinnedCommitOid: commitOid, pinnedContentSha256: contentSha256, pinnedVersion: 1,
    };
    for (const change of [
      { pinnedContentSha256: changedFirstDigit(contentSha256) },
      { pinnedVersion: 2 },
      { pinnedCommitOid: changedFirstDigit(commitOid) },
      { pinnedCommitOid: undefined },
      { pinnedBranch: "other-branch" },
      { repoId: "other-repo" },
      { repoPath: "src/other.ts" },
    ]) {
      const result = await requestJson<ErrorResponse>(baseUrl(), "/api/deployments", {
        method: "POST", actor: actors.executive, body: { ...promotion, ...change },
      });
      assert.equal(result.status, 409, `${JSON.stringify(change)}: ${result.rawText}`);
      assert.equal(result.data?.code, "ERR_DEPLOYMENT_PIN_VIOLATION");
    }
    const list = await requestJson<DeploymentsResponse>(baseUrl(), `/api/deployments?name=${promotion.name}`, {
      actor: actors.executive,
    });
    assert.equal(list.status, 200);
    assert.deepEqual(list.data?.deployments, []);

    const nextVersion = await requestJson<FileCreateResponse>(baseUrl(), `/api/files/${file.id}`, {
      method: "PATCH", actor: actors.developer,
      body: {
        action: "edit", expectedVersion: 1, branch: "release-candidate",
        content: `export const version = "${suffix}-v2";`, commitMessage: "Create another candidate",
      },
    });
    assert.equal(nextVersion.status, 200, nextVersion.rawText);
    assert.equal(nextVersion.data?.file?.version, 2);
    const historical = await requestJson<DeploymentsResponse>(baseUrl(), "/api/deployments", {
      method: "POST", actor: actors.executive, body: promotion,
    });
    assert.equal(historical.status, 201, historical.rawText);
    assert.equal(historical.data?.deployment?.pinnedVersion, 1);
    assert.equal(historical.data?.deployment?.pinnedCommitOid, commitOid);
  });

  it("[F4-T2-03] denies unauthorized viewer from promoting production deployments (403)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const content = `cas-deploy-${suffix}`;
    const contentSha = sha256Hex(content);

    const createRes = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `cas-model-${suffix}.json`,
        category: "model",
        provider: "managed_cas_local",
        content,
      },
    });
    assert.equal(createRes.status, 201, `Create failed: ${createRes.rawText}`);
    assert.ok(createRes.data?.file?.id);

    const forbiddenPromote = await requestJson<ErrorResponse>(baseUrl(), "/api/deployments", {
      method: "POST",
      headers: { Authorization: `Bearer ${actors.viewer.accessKey}` },
      body: {
        projectId: "proj-contract-settlement",
        workspaceId: "ws-fleet-ops",
        name: `viewer-promote-${suffix}`,
        targetEnv: "production",
        sourceFileId: createRes.data.file.id,
        pinnedContentSha256: contentSha,
        pinnedVersion: 1,
      },
    });
    assert.equal(
      forbiddenPromote.status,
      403,
      `Expected 403 Forbidden for viewer promoting deployment, got ${forbiddenPromote.status}: ${forbiddenPromote.rawText}`
    );
    assert.equal(forbiddenPromote.data?.error, "This endpoint requires instance access.");
  });

  it("checks stored CAS bytes before changing the active deployment snapshot", async () => {
    assert.ok(server && !server.external);
    const suffix = randomUUID().slice(0, 8);
    const initialBytes = `First artifact ${suffix}`;
    const digest = sha256Hex(initialBytes);
    const identity = { actor: actors.executive, method: "POST" };
    const promote = (pin: Record<string, unknown>) => requestJson<DeploymentsResponse>(baseUrl(), "/api/deployments", {
      ...identity,
      body: { projectId: "proj-contract-settlement", name: `verified-cas-${suffix}`, pinnedVersion: 1, pinnedContentSha256: digest, ...pin },
    });
    const absent = await promote({});
    assert.equal(absent.status, 409, absent.rawText);
    const created = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      ...identity, body: { name: `verified-cas-${suffix}.txt`, content: initialBytes },
    });
    assert.equal(created.status, 201, created.rawText);
    const sourceFileId = created.data?.file?.id;
    assert.ok(sourceFileId);
    const promoted = await promote({ sourceFileId });
    assert.equal(promoted.status, 201, promoted.rawText);
    assert.ok(promoted.data?.deployment?.id);

    const nextBytes = `Next artifact ${suffix}`;
    const updated = await requestJson<FileCreateResponse>(baseUrl(), `/api/files/${sourceFileId}`, {
      ...identity, method: "PATCH", body: { action: "edit", expectedVersion: 1, content: nextBytes },
    });
    assert.equal(updated.status, 200, updated.rawText);
    const replacement = await promote({ sourceFileId, pinnedVersion: 2, pinnedContentSha256: sha256Hex(nextBytes) });
    assert.equal(replacement.status, 201, replacement.rawText);
    assert.ok(replacement.data?.deployment?.id);

    const casPath = join(server.dataDir, "files", "cas", actors.executive.companyId, digest.slice(0, 2), digest);
    try {
      assert.equal(await fs.readFile(casPath, "utf8"), initialBytes);
      await fs.writeFile(casPath, `Corrupted artifact ${suffix}`);
      const wrongBytes = await promote({ sourceFileId });
      assert.equal(wrongBytes.status, 409, wrongBytes.rawText);
      const rollback = await requestJson<DeploymentsResponse>(baseUrl(), "/api/deployments", {
        ...identity, body: { action: "rollback", deploymentId: replacement.data.deployment.id,
          targetDeploymentId: promoted.data.deployment.id },
      });
      assert.equal(rollback.status, 409, rollback.rawText);
      const listed = await requestJson<DeploymentsResponse>(baseUrl(), `/api/deployments?name=verified-cas-${suffix}`, { actor: actors.executive });
      assert.deepEqual(listed.data?.deployments?.filter(({ status }) => status === "active").map(({ id }) => id), [replacement.data.deployment.id]);
    } finally {
      await fs.writeFile(casPath, initialBytes);
    }
  });

  it("[F4-T2-04] rejects invalid pinnedVersion <= 0 and non-hex pinnedContentSha256 (400/409)", async () => {
    const suffix = randomUUID().slice(0, 8);

    const badVersion = await requestJson<ErrorResponse>(baseUrl(), "/api/deployments", {
      method: "POST",
      actor: actors.executive,
      body: {
        projectId: "proj-contract-settlement",
        workspaceId: "ws-fleet-ops",
        name: `bad-ver-${suffix}`,
        targetEnv: "staging",
        pinnedContentSha256: sha256Hex("valid-sha"),
        pinnedVersion: 0,
      },
    });
    assert.ok(
      badVersion.status === 400 || badVersion.status === 409,
      `Expected 400 or 409 for pinnedVersion=0, got ${badVersion.status}: ${badVersion.rawText}`
    );
    assert.ok(badVersion.data);
    assert.equal(badVersion.data.success, false);

    const badHex = await requestJson<ErrorResponse>(baseUrl(), "/api/deployments", {
      method: "POST",
      actor: actors.executive,
      body: {
        projectId: "proj-contract-settlement",
        workspaceId: "ws-fleet-ops",
        name: `bad-hex-${suffix}`,
        targetEnv: "staging",
        pinnedContentSha256: "not-a-64-char-hex-digest",
        pinnedVersion: 1,
      },
    });
    assert.ok(
      badHex.status === 400 || badHex.status === 409,
      `Expected 400 or 409 for malformed SHA-256, got ${badHex.status}: ${badHex.rawText}`
    );
    assert.ok(badHex.data);
    assert.equal(badHex.data.success, false);
  });

  it("[F4-T2-05] isolates deployments across tenants and rejects cross-company promotion or rollback", async () => {
    const suffix = randomUUID().slice(0, 8);
    const content = `tenant-dep-${suffix}`;
    const sha = sha256Hex(content);

    const createRes = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `atlas-deploy-${suffix}.bin`,
        category: "artifact",
        provider: "managed_cas_local",
        content,
      },
    });
    assert.equal(createRes.status, 201, `Create failed: ${createRes.rawText}`);
    assert.ok(createRes.data?.file?.id);

    const depRes = await requestJson<DeploymentsResponse>(baseUrl(), "/api/deployments", {
      method: "POST",
      actor: actors.executive,
      body: {
        projectId: "proj-contract-settlement",
        workspaceId: "ws-fleet-ops",
        name: `atlas-prod-${suffix}`,
        targetEnv: "production",
        sourceFileId: createRes.data.file.id,
        pinnedContentSha256: sha,
        pinnedVersion: 1,
      },
    });
    assert.equal(depRes.status, 201, `Deployment create failed: ${depRes.rawText}`);
    assert.ok(depRes.data?.deployment?.id);
    const atlasDepId = depRes.data.deployment.id;

    const rivalList = await requestJson<DeploymentsResponse>(
      baseUrl(),
      "/api/deployments?projectId=proj-contract-settlement",
      { headers: actors.crossCompany.headers }
    );
    assert.equal(rivalList.status, 200, rivalList.rawText);
    assert.deepEqual(rivalList.data?.deployments, []);

    const rivalPromote = await requestJson<ErrorResponse>(baseUrl(), "/api/deployments", {
      method: "POST",
      headers: actors.crossCompany.headers,
      body: {
        projectId: actors.crossCompany.projectId,
        workspaceId: actors.crossCompany.workspaceId,
        name: `rival-prod-${suffix}`,
        targetEnv: "production",
        sourceFileId: createRes.data.file.id,
        pinnedContentSha256: sha,
        pinnedVersion: 1,
      },
    });
    assert.equal(rivalPromote.status, 404, rivalPromote.rawText);
    assert.equal(rivalPromote.data?.success, false);

    const rivalRollback = await requestJson<ErrorResponse>(baseUrl(), "/api/deployments", {
      method: "POST",
      headers: actors.crossCompany.headers,
      body: {
        action: "rollback",
        deploymentId: atlasDepId,
      },
    });
    assert.equal(rivalRollback.status, 404, rivalRollback.rawText);
    assert.equal(rivalRollback.data?.success, false);
  });
});
