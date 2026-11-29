import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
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

interface FileNodeDto {
  id: string;
  companyId: string;
  scope: {
    level: "company" | "workspace" | "project";
    companyId: string;
    workspaceId?: string;
    projectId?: string;
  };
  parentFolderId: string | null;
  path: string;
  name: string;
  kind: "file" | "folder" | "repo_mount";
  category: string;
  mimeType: string;
  sizeBytes: number;
  provider: string;
  sourceId: string;
  providerRef: {
    objectHash?: string;
    repoId?: string;
    branch?: string;
    commitOid?: string;
    repoPath?: string;
    externalUri?: string;
  };
  ownerActorId: string;
  version: number;
  deletedAt: string | null;
}

interface FileVersionDto {
  id: string;
  fileId: string;
  version: number;
  sizeBytes: number;
  contentSha256: string;
  commitOid?: string;
  branch?: string;
  authorActorId: string;
  message?: string;
}

interface FileMutationResponse {
  success?: boolean;
  file: FileNodeDto;
  version?: FileVersionDto;
}

interface VersionsResponse {
  success?: boolean;
  versions: FileVersionDto[];
  diffs?: Array<{
    fromCommit?: string;
    toCommit?: string;
    fromVersion?: number;
    toVersion?: number;
    patch?: string;
    additions?: number;
    deletions?: number;
    isBinary?: boolean;
  }>;
  diff?: {
    fromCommit?: string;
    toCommit?: string;
    patch?: string;
    additions?: number;
    deletions?: number;
    isBinary?: boolean;
  };
}

interface StorageSourceDto {
  id: string;
  name: string;
  provider: string;
  implementationStatus: "implemented" | "planned";
  status: string;
  credentialRef?: string;
  config?: Record<string, unknown>;
}

interface SourcesResponse {
  success?: boolean;
  sources: StorageSourceDto[];
  providerDescriptors?: Array<{
    provider: string;
    implementationStatus: "implemented" | "planned";
  }>;
}

interface DeploymentRecordDto {
  id: string;
  companyId: string;
  workspaceId?: string;
  projectId: string;
  name: string;
  targetEnv: "production" | "staging";
  sourceFileId?: string;
  repoId?: string;
  pinnedBranch?: string;
  pinnedCommitOid?: string;
  pinnedContentSha256: string;
  pinnedVersion: number;
  status: "active" | "superseded" | "rolled_back";
  supersededByDeploymentId?: string;
  promotedByActorId: string;
  promotedAt: string;
}

describe("Tier 1 (F1-F4): Storage SPI, Git Repos, External Sources & Immutable Deployments", () => {
  let server: EconaraTestServerHandle | null = null;
  let actors: TestActorsBundle;

  const getServer = (): EconaraTestServerHandle => {
    assert.ok(server, "Test server must be running");
    return server;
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

  // =========================================================================
  // F1: Storage Provider SPI & Local Managed CAS
  // =========================================================================

  it("[F1-T1-01] uploads binary PDF via multipart, verifies CAS SHA-256 objectHash and byte-for-byte download", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const filename = `freight-contract-${suffix}.pdf`;
    const pdfBytes = Buffer.concat([
      Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n", "utf8"),
      Buffer.from([0x00, 0x01, 0xfe, 0xff, 0x10, 0x20, 0x30, 0x40]),
      Buffer.from(`\n%%EOF-${suffix}\n`, "utf8"),
    ]);
    const expectedHash = sha256Hex(pdfBytes);

    const uploadRes = await uploadMultipart<FileMutationResponse>(srv.baseUrl, "/api/files", {
      actor: actors.executive,
      fields: {
        name: filename,
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        category: "contract",
        provider: "managed_cas_local",
      },
      files: [
        {
          fieldName: "file",
          filename,
          content: pdfBytes,
          contentType: "application/pdf",
        },
      ],
    });

    assert.equal(uploadRes.status, 201, `Expected 201 upload, got ${uploadRes.status}: ${uploadRes.rawText}`);
    assert.ok(uploadRes.data, `Expected JSON response: ${uploadRes.rawText}`);
    const file = uploadRes.data.file;
    assert.equal(file.name, filename);
    assert.equal(file.provider, "managed_cas_local");
    assert.equal(file.sizeBytes, pdfBytes.length);
    assert.equal(file.providerRef.objectHash, expectedHash);

    const dlRes = await requestRaw(srv.baseUrl, `/api/files/${file.id}/content`, {
      actor: actors.executive,
    });
    assert.equal(dlRes.status, 200, `Expected 200 download, got ${dlRes.status}`);
    assert.equal(sha256Hex(dlRes.body), expectedHash);
    assert.equal(dlRes.body.equals(pdfBytes), true);
    assert.equal(dlRes.headers.get("x-content-sha256"), expectedHash);
    assert.ok(dlRes.headers.get("etag"), "Expected ETag header on content download");
  });

  it("[F1-T1-02] streams large (~2.5 MiB) binary upload via multipart and downloads losslessly with SHA-256 parity", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const filename = `telemetry-dump-${suffix}.bin`;
    const byteLength = 2_621_440; // 2.5 MiB
    const largeBuf = Buffer.allocUnsafe(byteLength);
    for (let i = 0; i < byteLength; i++) {
      largeBuf[i] = (i * 31 + 17) & 0xff;
    }
    const expectedHash = sha256Hex(largeBuf);

    const uploadRes = await uploadMultipart<FileMutationResponse>(srv.baseUrl, "/api/files", {
      actor: actors.executive,
      fields: {
        name: filename,
        level: "workspace",
        workspaceId: "ws-fleet-ops",
        category: "telemetry",
        provider: "managed_cas_local",
      },
      files: [
        {
          fieldName: "file",
          filename,
          content: largeBuf,
          contentType: "application/octet-stream",
        },
      ],
      timeoutMs: 60_000,
    });

    assert.equal(uploadRes.status, 201, `Large upload failed: ${uploadRes.rawText}`);
    assert.ok(uploadRes.data, `Expected JSON response: ${uploadRes.rawText}`);
    assert.equal(uploadRes.data.file.sizeBytes, byteLength);
    assert.equal(uploadRes.data.file.providerRef.objectHash, expectedHash);

    const dlRes = await requestRaw(srv.baseUrl, `/api/files/${uploadRes.data.file.id}/content`, {
      actor: actors.executive,
      timeoutMs: 60_000,
    });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.body.length, byteLength);
    assert.equal(sha256Hex(dlRes.body), expectedHash);
  });

  it("[F1-T1-03] deduplicates identical CAS blobs across distinct file identities and preserves surviving file after soft-delete", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const payload = Buffer.from(`identical-cas-payload-${suffix}-0123456789`, "utf8");
    const expectedHash = sha256Hex(payload);

    const uploadA = await uploadMultipart<FileMutationResponse>(srv.baseUrl, "/api/files", {
      actor: actors.collaborator,
      fields: {
        name: `dedup-a-${suffix}.dat`,
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        category: "artifact",
        provider: "managed_cas_local",
      },
      files: [{ fieldName: "file", filename: `dedup-a-${suffix}.dat`, content: payload }],
    });
    assert.equal(uploadA.status, 201, uploadA.rawText);
    assert.ok(uploadA.data);

    const uploadB = await uploadMultipart<FileMutationResponse>(srv.baseUrl, "/api/files", {
      actor: actors.collaborator,
      fields: {
        name: `dedup-b-${suffix}.dat`,
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        category: "artifact",
        provider: "managed_cas_local",
      },
      files: [{ fieldName: "file", filename: `dedup-b-${suffix}.dat`, content: payload }],
    });
    assert.equal(uploadB.status, 201, uploadB.rawText);
    assert.ok(uploadB.data);

    assert.notEqual(uploadA.data.file.id, uploadB.data.file.id);
    assert.equal(uploadA.data.file.providerRef.objectHash, expectedHash);
    assert.equal(uploadB.data.file.providerRef.objectHash, expectedHash);

    const delRes = await requestJson<FileMutationResponse>(
      srv.baseUrl,
      `/api/files/${uploadA.data.file.id}`,
      { method: "DELETE", actor: actors.collaborator }
    );
    assert.equal(delRes.status, 200, delRes.rawText);

    const dlB = await requestRaw(srv.baseUrl, `/api/files/${uploadB.data.file.id}/content`, {
      actor: actors.collaborator,
    });
    assert.equal(dlB.status, 200);
    assert.equal(sha256Hex(dlB.body), expectedHash);
  });

  it("[F1-T1-04] creates UTF-8 JSON/text file via application/json and preserves exact multi-byte length and round-trip content", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const utf8Text = JSON.stringify({
      route: "上海-Rotterdam",
      cargo: "🔋 Lithium Packs",
      reference: suffix,
    });
    const expectedBytes = Buffer.byteLength(utf8Text, "utf8");
    const expectedHash = sha256Hex(utf8Text);

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        name: `manifest-${suffix}.json`,
        content: utf8Text,
        mimeType: "application/json",
        category: "dataset",
        provider: "managed_cas_local",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });

    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    assert.equal(createRes.data.file.sizeBytes, expectedBytes);
    assert.equal(createRes.data.file.providerRef.objectHash, expectedHash);

    const dlRes = await requestRaw(srv.baseUrl, `/api/files/${createRes.data.file.id}/content`, {
      actor: actors.collaborator,
    });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.body.toString("utf8"), utf8Text);
    assert.equal(sha256Hex(dlRes.body), expectedHash);
  });

  it("[F1-T1-05] serves HTTP Range 206 Partial Content slices accurately on CAS files", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const rawBytes = Buffer.alloc(1024);
    for (let i = 0; i < 1024; i++) {
      rawBytes[i] = i & 0xff;
    }

    const uploadRes = await uploadMultipart<FileMutationResponse>(srv.baseUrl, "/api/files", {
      actor: actors.executive,
      fields: {
        name: `range-probe-${suffix}.bin`,
        level: "company",
        category: "dataset",
        provider: "managed_cas_local",
      },
      files: [{ fieldName: "file", filename: `range-probe-${suffix}.bin`, content: rawBytes }],
    });
    assert.equal(uploadRes.status, 201, uploadRes.rawText);
    assert.ok(uploadRes.data);
    const fileId = uploadRes.data.file.id;

    const range1 = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.executive,
      headers: { Range: "bytes=0-63" },
    });
    assert.equal(range1.status, 206, `Expected 206 Partial Content, got ${range1.status}`);
    assert.equal(range1.headers.get("content-range"), "bytes 0-63/1024");
    assert.equal(range1.body.equals(rawBytes.subarray(0, 64)), true);

    const range2 = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.executive,
      headers: { Range: "bytes=100-199" },
    });
    assert.equal(range2.status, 206);
    assert.equal(range2.headers.get("content-range"), "bytes 100-199/1024");
    assert.equal(range2.body.equals(rawBytes.subarray(100, 200)), true);
  });

  // =========================================================================
  // F2: Git Repository Provider
  // =========================================================================

  it("[F2-T1-01] creates Git-backed source file on main branch with valid 40-char lowercase hex commitOid", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-pricing-${suffix}`;
    const sourceCode = `export function priceTeu(base: number): number {\n  return base * 1.1;\n}\n`;

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "pricing.ts",
        content: sourceCode,
        mimeType: "text/typescript",
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/pricing.ts",
        commitMessage: "feat: initial pricing heuristic",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });

    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const file = createRes.data.file;
    assert.equal(file.provider, "git_repo");
    assert.equal(file.providerRef.repoId, repoId);
    assert.equal(file.providerRef.branch, "main");
    assert.equal(file.providerRef.repoPath, "src/pricing.ts");
    assert.match(file.providerRef.commitOid ?? "", /^[0-9a-f]{40}$/);
  });

  it("[F2-T1-02] edits Git-backed file producing v2 commitOid and full commit history via /versions", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-edit-${suffix}`;

    const v1Res = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "tariff.ts",
        content: "export const TARIFF = 100;\n",
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/tariff.ts",
        commitMessage: "feat: base tariff",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(v1Res.status, 201, v1Res.rawText);
    assert.ok(v1Res.data);
    const fileId = v1Res.data.file.id;
    const oid1 = v1Res.data.file.providerRef.commitOid;
    assert.match(oid1 ?? "", /^[0-9a-f]{40}$/);

    const v2Res = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: "export const TARIFF = 125;\nexport const SURCHARGE = 15;\n",
        commitMessage: "feat: add fuel surcharge",
      },
    });
    assert.equal(v2Res.status, 200, v2Res.rawText);
    assert.ok(v2Res.data);
    assert.equal(v2Res.data.file.version, 2);
    const oid2 = v2Res.data.file.providerRef.commitOid;
    assert.match(oid2 ?? "", /^[0-9a-f]{40}$/);
    assert.notEqual(oid2, oid1);

    const histRes = await requestJson<VersionsResponse>(
      srv.baseUrl,
      `/api/files/${fileId}/versions`,
      { actor: actors.developer }
    );
    assert.equal(histRes.status, 200, histRes.rawText);
    assert.ok(histRes.data);
    assert.ok(histRes.data.versions.length >= 2);
    const oids = histRes.data.versions.map((v) => v.commitOid);
    assert.ok(oids.includes(oid1), "Version history must include v1 commitOid");
    assert.ok(oids.includes(oid2), "Version history must include v2 commitOid");
  });

  it("[F2-T1-03] computes real unified diffs across Git commits and FileVersions", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-diff-${suffix}`;

    const v1Res = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "dispatch.ts",
        content: "const mode = 'sea';\nconst speedKnots = 18;\n",
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/dispatch.ts",
        commitMessage: "chore: initial dispatch",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(v1Res.status, 201, v1Res.rawText);
    assert.ok(v1Res.data);
    const fileId = v1Res.data.file.id;
    const oid1 = v1Res.data.file.providerRef.commitOid ?? "";

    const v2Res = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: "const mode = 'sea';\nconst speedKnots = 21;\nconst ecoMode = true;\n",
        commitMessage: "perf: bump cruising speed and enable ecoMode",
      },
    });
    assert.equal(v2Res.status, 200, v2Res.rawText);
    assert.ok(v2Res.data);
    const oid2 = v2Res.data.file.providerRef.commitOid ?? "";

    const diffByCommit = await requestJson<VersionsResponse>(
      srv.baseUrl,
      `/api/files/${fileId}/versions?fromCommit=${oid1}&toCommit=${oid2}`,
      { actor: actors.developer }
    );
    assert.equal(diffByCommit.status, 200, diffByCommit.rawText);
    assert.ok(diffByCommit.data);
    const d1 = diffByCommit.data.diff ?? diffByCommit.data.diffs?.[0];
    assert.ok(d1 && typeof d1.patch === "string", `Expected diff patch: ${diffByCommit.rawText}`);
    assert.ok(d1.patch.includes("-const speedKnots = 18;"), `Missing removal hunk in ${d1.patch}`);
    assert.ok(d1.patch.includes("+const speedKnots = 21;"), `Missing addition hunk in ${d1.patch}`);

    const diffByVersion = await requestJson<VersionsResponse>(
      srv.baseUrl,
      `/api/files/${fileId}/versions?fromVersion=1&toVersion=2`,
      { actor: actors.developer }
    );
    assert.equal(diffByVersion.status, 200, diffByVersion.rawText);
    assert.ok(diffByVersion.data);
    const d2 = diffByVersion.data.diff ?? diffByVersion.data.diffs?.[0];
    assert.ok(d2 && typeof d2.patch === "string");
    assert.ok(d2.patch.includes("+const ecoMode = true;"));
  });

  it("[F2-T1-04] reads immutable historical Git content via ?commit= and ?version= after newer commits", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-hist-${suffix}`;
    const v1Text = "export const VERSION = 'v1-immutable';\n";
    const v2Text = "export const VERSION = 'v2-latest';\n";

    const v1Res = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "versioned.ts",
        content: v1Text,
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/versioned.ts",
        commitMessage: "v1 commit",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(v1Res.status, 201, v1Res.rawText);
    assert.ok(v1Res.data);
    const fileId = v1Res.data.file.id;
    const oid1 = v1Res.data.file.providerRef.commitOid ?? "";

    const v2Res = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: v2Text,
        commitMessage: "v2 commit",
      },
    });
    assert.equal(v2Res.status, 200, v2Res.rawText);

    const byCommit = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content?commit=${oid1}`, {
      actor: actors.developer,
    });
    assert.equal(byCommit.status, 200);
    assert.equal(byCommit.body.toString("utf8"), v1Text);

    const byVersion = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content?version=1`, {
      actor: actors.developer,
    });
    assert.equal(byVersion.status, 200);
    assert.equal(byVersion.body.toString("utf8"), v1Text);

    const latest = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.developer,
    });
    assert.equal(latest.status, 200);
    assert.equal(latest.body.toString("utf8"), v2Text);
  });

  it("[F2-T1-05] isolates feature branch commits from main branch content", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-branch-${suffix}`;
    const mainContent = "export const RATE = 1.0;\n";
    const featureContent = "export const RATE = 2.5;\n";

    const mainRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "rate.ts",
        content: mainContent,
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/rate.ts",
        commitMessage: "init main",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(mainRes.status, 201, mainRes.rawText);
    assert.ok(mainRes.data);
    const mainFileId = mainRes.data.file.id;
    const mainCommit = mainRes.data.file.providerRef.commitOid ?? "";

    const featRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${mainFileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        branch: `feature/surge-${suffix}`,
        content: featureContent,
        commitMessage: "feat: surge pricing branch",
      },
    });
    assert.equal(featRes.status, 200, featRes.rawText);
    assert.ok(featRes.data);
    const featCommit = featRes.data.file.providerRef.commitOid ?? "";
    assert.notEqual(featCommit, mainCommit);

    const mainRead = await requestRaw(
      srv.baseUrl,
      `/api/files/${mainFileId}/content?commit=${mainCommit}`,
      { actor: actors.developer }
    );
    assert.equal(mainRead.status, 200);
    assert.equal(mainRead.body.toString("utf8"), mainContent);

    const featRead = await requestRaw(
      srv.baseUrl,
      `/api/files/${mainFileId}/content?commit=${featCommit}`,
      { actor: actors.developer }
    );
    assert.equal(featRead.status, 200);
    assert.equal(featRead.body.toString("utf8"), featureContent);
  });

  // =========================================================================
  // F3: External Source Registry & Cloud Extensibility
  // =========================================================================

  it("[F3-T1-01] lists default tenant CAS and Git sources with implemented status and providerDescriptors", async () => {
    const srv = getServer();
    const res = await requestJson<SourcesResponse>(srv.baseUrl, "/api/files/sources", {
      actor: actors.executive,
    });

    assert.equal(res.status, 200, res.rawText);
    assert.ok(res.data);
    assert.ok(Array.isArray(res.data.sources) && res.data.sources.length >= 2);

    const cas = res.data.sources.find((s) => s.provider === "managed_cas_local");
    const git = res.data.sources.find((s) => s.provider === "git_repo");
    assert.ok(cas, "Expected default managed_cas_local source");
    assert.ok(git, "Expected default git_repo source");
    assert.equal(cas.implementationStatus, "implemented");
    assert.equal(git.implementationStatus, "implemented");
    assert.ok(Array.isArray(res.data.providerDescriptors), "Expected providerDescriptors metadata");
  });

  it("[F3-T1-02] registers an additional implemented managed_cas_local storage source", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const res = await requestJson<{ success?: boolean; source: StorageSourceDto }>(
      srv.baseUrl,
      "/api/files/sources",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `E2E Archive CAS ${suffix}`,
          provider: "managed_cas_local",
          config: { tier: "warm-archive", suffix },
        },
      }
    );

    assert.equal(res.status, 201, res.rawText);
    assert.ok(res.data);
    assert.equal(res.data.source.provider, "managed_cas_local");
    assert.equal(res.data.source.implementationStatus, "implemented");
    assert.equal(res.data.source.status, "active");
  });

  it("[F3-T1-03] registers planned s3_compatible source with symbolic IAM credentialRef", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const res = await requestJson<{ success?: boolean; source: StorageSourceDto }>(
      srv.baseUrl,
      "/api/files/sources",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `Atlas S3 Archive ${suffix}`,
          provider: "s3_compatible",
          credentialRef: "iam:arn:aws:iam::123456789012:role/econara-files",
          config: { bucket: `atlas-archive-${suffix}`, region: "us-east-1" },
        },
      }
    );

    assert.equal(res.status, 201, res.rawText);
    assert.ok(res.data);
    assert.equal(res.data.source.provider, "s3_compatible");
    assert.equal(res.data.source.implementationStatus, "planned");
    assert.equal(res.data.source.status, "planned");
  });

  it("[F3-T1-04] registers planned gcs, azure_blob, and external_git sources with symbolic secret references", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const specs = [
      {
        name: `GCS Lake ${suffix}`,
        provider: "gcs",
        credentialRef: "kms:projects/atlas/locations/global/keyRings/files/cryptoKeys/gcs",
        config: { bucket: `atlas-gcs-${suffix}` },
      },
      {
        name: `Azure Blob ${suffix}`,
        provider: "azure_blob",
        credentialRef: "vault:secret/data/econara/azure-blob",
        config: { container: `atlas-blob-${suffix}`, account: "atlasprod" },
      },
      {
        name: `External Git ${suffix}`,
        provider: "external_git",
        credentialRef: "env:ECONARA_EXT_GIT_DEPLOY_KEY",
        config: { remoteUrl: "https://github.com/econara-org/fleet-policies.git" },
      },
    ];

    for (const spec of specs) {
      const res = await requestJson<{ success?: boolean; source: StorageSourceDto }>(
        srv.baseUrl,
        "/api/files/sources",
        { method: "POST", actor: actors.executive, body: spec }
      );
      assert.equal(res.status, 201, `Failed registering ${spec.provider}: ${res.rawText}`);
      assert.ok(res.data);
      assert.equal(res.data.source.provider, spec.provider);
      assert.equal(res.data.source.implementationStatus, "planned");
    }
  });

  it("[F3-T1-05] lists implemented vs planned sources distinctly with zero plaintext credentials", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const createPlanned = await requestJson<{ success?: boolean; source: StorageSourceDto }>(
      srv.baseUrl,
      "/api/files/sources",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `Audit S3 ${suffix}`,
          provider: "s3_compatible",
          credentialRef: "vault:secret/data/econara/s3-audit",
          config: { bucket: `audit-${suffix}`, region: "eu-west-1" },
        },
      }
    );
    assert.equal(createPlanned.status, 201, createPlanned.rawText);

    const listRes = await requestJson<SourcesResponse>(srv.baseUrl, "/api/files/sources", {
      actor: actors.executive,
    });
    assert.equal(listRes.status, 200, listRes.rawText);
    assert.ok(listRes.data);
    const implemented = listRes.data.sources.filter((s) => s.implementationStatus === "implemented");
    const planned = listRes.data.sources.filter((s) => s.implementationStatus === "planned");
    assert.ok(implemented.length >= 2, "Expected >=2 implemented sources");
    assert.ok(planned.some((s) => s.name === `Audit S3 ${suffix}`), "Expected registered planned source");
    assert.equal(listRes.rawText.includes("secretAccessKey"), false);
    assert.equal(listRes.rawText.includes("AKIA"), false);
  });

  // =========================================================================
  // F4: Immutable Deployment Snapshot Isolation
  // =========================================================================

  it("[F4-T1-01] promotes Git-backed file to production pinning immutable commitOid and contentSha256", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-dep-${suffix}`;
    const content = `export const POLICY = "prod-${suffix}";\n`;
    const expectedSha = sha256Hex(content);

    const fileRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "policy.ts",
        content,
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/policy.ts",
        commitMessage: "feat: v1 policy",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(fileRes.status, 201, fileRes.rawText);
    assert.ok(fileRes.data);
    const file = fileRes.data.file;

    const depRes = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: `policy-prod-${suffix}`,
          targetEnv: "production",
          sourceFileId: file.id,
          repoId,
          pinnedBranch: "main",
          pinnedCommitOid: file.providerRef.commitOid,
          pinnedContentSha256: expectedSha,
          pinnedVersion: 1,
        },
      }
    );

    assert.equal(depRes.status, 201, depRes.rawText);
    assert.ok(depRes.data);
    const dep = depRes.data.deployment;
    assert.equal(dep.status, "active");
    assert.equal(dep.targetEnv, "production");
    assert.equal(dep.repoId, repoId);
    assert.equal(dep.pinnedCommitOid, file.providerRef.commitOid);
    assert.equal(dep.pinnedContentSha256, expectedSha);
    assert.equal(dep.pinnedVersion, 1);
    assert.equal(dep.promotedByActorId, "actor:root:admin");
  });

  it("[F4-T1-02] keeps active production Git deployment pinned to v1 after a v2 commit on the working branch", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-iso-${suffix}`;
    const v1Code = `export const TAX_RATE = 0.05; // ${suffix}\n`;
    const v2Code = `export const TAX_RATE = 0.25; // ${suffix}\n`;
    const v1Sha = sha256Hex(v1Code);

    const v1Res = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "tax.ts",
        content: v1Code,
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/tax.ts",
        commitMessage: "v1 tax",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(v1Res.status, 201, v1Res.rawText);
    assert.ok(v1Res.data);
    const fileId = v1Res.data.file.id;
    const oid1 = v1Res.data.file.providerRef.commitOid ?? "";

    const depRes = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: `tax-prod-${suffix}`,
          targetEnv: "production",
          sourceFileId: fileId,
          repoId,
          pinnedBranch: "main",
          pinnedCommitOid: oid1,
          pinnedContentSha256: v1Sha,
          pinnedVersion: 1,
        },
      }
    );
    assert.equal(depRes.status, 201, depRes.rawText);
    assert.ok(depRes.data);
    const deploymentId = depRes.data.deployment.id;

    // Developer edits working branch to v2
    const v2Res = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: v2Code,
        commitMessage: "v2 tax change",
      },
    });
    assert.equal(v2Res.status, 200, v2Res.rawText);
    assert.ok(v2Res.data);
    assert.notEqual(v2Res.data.file.providerRef.commitOid, oid1);

    // Production deployment MUST remain pinned to v1 commitOid and v1 SHA-256
    const listRes = await requestJson<{ success?: boolean; deployments: DeploymentRecordDto[] }>(
      srv.baseUrl,
      "/api/deployments?projectId=proj-contract-settlement",
      { actor: actors.executive }
    );
    assert.equal(listRes.status, 200, listRes.rawText);
    assert.ok(listRes.data);
    const activeDep = listRes.data.deployments.find((d) => d.id === deploymentId);
    assert.ok(activeDep, "Expected active deployment record");
    assert.equal(activeDep.status, "active");
    assert.equal(activeDep.pinnedCommitOid, oid1);
    assert.equal(activeDep.pinnedContentSha256, v1Sha);
    assert.equal(activeDep.pinnedVersion, 1);
  });

  it("[F4-T1-03] keeps staging CAS deployment pinned to v1 SHA-256 after v2 artifact edit", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const v1Bytes = Buffer.from(`model-weights-v1-${suffix}`, "utf8");
    const v2Text = `model-weights-v2-${suffix}`;
    const v1Sha = sha256Hex(v1Bytes);

    const uploadRes = await uploadMultipart<FileMutationResponse>(srv.baseUrl, "/api/files", {
      actor: actors.developer,
      fields: {
        name: `weights-${suffix}.bin`,
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        category: "model",
        provider: "managed_cas_local",
      },
      files: [{ fieldName: "file", filename: `weights-${suffix}.bin`, content: v1Bytes }],
    });
    assert.equal(uploadRes.status, 201, uploadRes.rawText);
    assert.ok(uploadRes.data);
    const fileId = uploadRes.data.file.id;

    const depRes = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: `weights-staging-${suffix}`,
          targetEnv: "staging",
          sourceFileId: fileId,
          pinnedContentSha256: v1Sha,
          pinnedVersion: 1,
        },
      }
    );
    assert.equal(depRes.status, 201, depRes.rawText);
    assert.ok(depRes.data);
    const depId = depRes.data.deployment.id;

    const editRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: v2Text,
      },
    });
    assert.equal(editRes.status, 200, editRes.rawText);

    const listRes = await requestJson<{ success?: boolean; deployments: DeploymentRecordDto[] }>(
      srv.baseUrl,
      "/api/deployments?projectId=proj-contract-settlement",
      { actor: actors.executive }
    );
    assert.equal(listRes.status, 200, listRes.rawText);
    assert.ok(listRes.data);
    const stagingDep = listRes.data.deployments.find((d) => d.id === depId);
    assert.ok(stagingDep);
    assert.equal(stagingDep.status, "active");
    assert.equal(stagingDep.pinnedContentSha256, v1Sha);
    assert.equal(stagingDep.pinnedVersion, 1);
  });

  it("[F4-T1-04] explicitly promotes v2 deployment and transitions prior v1 deployment to superseded", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-promote-${suffix}`;
    const depName = `router-prod-${suffix}`;
    const v1Code = `export const ROUTE = "v1-${suffix}";\n`;
    const v2Code = `export const ROUTE = "v2-${suffix}";\n`;
    const v1Sha = sha256Hex(v1Code);
    const v2Sha = sha256Hex(v2Code);

    const v1Res = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "router.ts",
        content: v1Code,
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/router.ts",
        commitMessage: "v1 router",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(v1Res.status, 201, v1Res.rawText);
    assert.ok(v1Res.data);
    const fileId = v1Res.data.file.id;
    const oid1 = v1Res.data.file.providerRef.commitOid ?? "";

    const dep1Res = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: depName,
          targetEnv: "production",
          sourceFileId: fileId,
          repoId,
          pinnedBranch: "main",
          pinnedCommitOid: oid1,
          pinnedContentSha256: v1Sha,
          pinnedVersion: 1,
        },
      }
    );
    assert.equal(dep1Res.status, 201, dep1Res.rawText);
    assert.ok(dep1Res.data);
    const dep1Id = dep1Res.data.deployment.id;

    const v2Res = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: v2Code,
        commitMessage: "v2 router",
      },
    });
    assert.equal(v2Res.status, 200, v2Res.rawText);
    assert.ok(v2Res.data);
    const oid2 = v2Res.data.file.providerRef.commitOid ?? "";

    const dep2Res = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: depName,
          targetEnv: "production",
          sourceFileId: fileId,
          repoId,
          pinnedBranch: "main",
          pinnedCommitOid: oid2,
          pinnedContentSha256: v2Sha,
          pinnedVersion: 2,
        },
      }
    );
    assert.equal(dep2Res.status, 201, dep2Res.rawText);
    assert.ok(dep2Res.data);
    const dep2 = dep2Res.data.deployment;
    assert.equal(dep2.status, "active");
    assert.equal(dep2.pinnedCommitOid, oid2);
    assert.equal(dep2.pinnedContentSha256, v2Sha);
    assert.equal(dep2.pinnedVersion, 2);

    const listRes = await requestJson<{ success?: boolean; deployments: DeploymentRecordDto[] }>(
      srv.baseUrl,
      "/api/deployments?projectId=proj-contract-settlement",
      { actor: actors.executive }
    );
    assert.equal(listRes.status, 200, listRes.rawText);
    assert.ok(listRes.data);
    const oldDep = listRes.data.deployments.find((d) => d.id === dep1Id);
    assert.ok(oldDep);
    assert.equal(oldDep.status, "superseded");
  });

  it("[F4-T1-05] rolls back active v2 deployment to v1 creating an active v1-pinned snapshot", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-rb-${suffix}`;
    const depName = `rb-prod-${suffix}`;
    const v1Code = `export const RB = "v1-${suffix}";\n`;
    const v2Code = `export const RB = "v2-${suffix}";\n`;
    const v1Sha = sha256Hex(v1Code);
    const v2Sha = sha256Hex(v2Code);

    const v1Res = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "rb.ts",
        content: v1Code,
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/rb.ts",
        commitMessage: "v1 rb",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(v1Res.status, 201, v1Res.rawText);
    assert.ok(v1Res.data);
    const fileId = v1Res.data.file.id;
    const oid1 = v1Res.data.file.providerRef.commitOid ?? "";

    const dep1Res = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: depName,
          targetEnv: "production",
          sourceFileId: fileId,
          repoId,
          pinnedBranch: "main",
          pinnedCommitOid: oid1,
          pinnedContentSha256: v1Sha,
          pinnedVersion: 1,
        },
      }
    );
    assert.equal(dep1Res.status, 201, dep1Res.rawText);
    assert.ok(dep1Res.data);
    const dep1Id = dep1Res.data.deployment.id;

    const v2Res = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: v2Code,
        commitMessage: "v2 rb",
      },
    });
    assert.equal(v2Res.status, 200, v2Res.rawText);
    assert.ok(v2Res.data);
    const oid2 = v2Res.data.file.providerRef.commitOid ?? "";

    const dep2Res = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: depName,
          targetEnv: "production",
          sourceFileId: fileId,
          repoId,
          pinnedBranch: "main",
          pinnedCommitOid: oid2,
          pinnedContentSha256: v2Sha,
          pinnedVersion: 2,
        },
      }
    );
    assert.equal(dep2Res.status, 201, dep2Res.rawText);
    assert.ok(dep2Res.data);
    const dep2Id = dep2Res.data.deployment.id;

    const rbRes = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          action: "rollback",
          projectId: "proj-contract-settlement",
          deploymentId: dep2Id,
          targetDeploymentId: dep1Id,
        },
      }
    );
    assert.equal(rbRes.status, 201, rbRes.rawText);
    assert.ok(rbRes.data);
    assert.equal(rbRes.data.deployment.status, "active");
    assert.equal(rbRes.data.deployment.pinnedCommitOid, oid1);
    assert.equal(rbRes.data.deployment.pinnedContentSha256, v1Sha);
    assert.equal(rbRes.data.deployment.pinnedVersion, 1);
  });
});
