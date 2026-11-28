import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  type EconaraTestServerHandle,
  encodeCapBACToken,
  getTestActors,
  mintAttenuatedToken,
  readSSE,
  requestJson,
  requestRaw,
  sha256Hex,
  type SSEEvent,
  startEconaraTestServer,
  stopEconaraTestServer,
  tamperToken,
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
  createdByActorType?: "human" | "agent" | "system";
  generatedByCapability?: string;
  isGeneratedOutput?: boolean;
  provenance?: {
    capabilityName?: string;
    operationId?: string;
    ledgerSequence?: number;
  };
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
  ledgerSequence?: number;
  message?: string;
}

interface FileMutationResponse {
  success?: boolean;
  error?: string;
  code?: string;
  details?: {
    expectedVersion?: number;
    actualVersion?: number;
  };
  file: FileNodeDto;
  version?: {
    version: number;
    contentSha256: string;
    commitOid?: string;
  };
}

interface FolderDto {
  id: string;
  companyId: string;
  name: string;
  path: string;
  parentFolderId: string | null;
}

interface FilesListResponse {
  success?: boolean;
  files: FileNodeDto[];
  folders: FolderDto[];
  allFolders?: FolderDto[];
  total: number;
  scope: {
    level: string;
    companyId: string;
    workspaceId?: string;
    projectId?: string;
  };
}

interface FileDetailResponse {
  success?: boolean;
  file: FileNodeDto;
  versions: FileVersionDto[];
  shares: Array<{ id: string; granteeActorId?: string; revokedAt: string | null }>;
  graphLinks: Array<{
    id: string;
    fileId: string;
    targetType: string;
    targetId: string;
    relation: string;
    resolved?: { exists: boolean };
  }>;
  deploymentBindings: Array<{ id: string; status: string }>;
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
  }>;
  diff?: {
    fromCommit?: string;
    toCommit?: string;
    fromVersion?: number;
    toVersion?: number;
    patch?: string;
  };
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
  promotedByActorId: string;
}

interface StorageSourceDto {
  id: string;
  name: string;
  provider: string;
  implementationStatus: "implemented" | "planned";
  status: string;
}

interface ChannelDto {
  id: string;
  name: string;
  slug: string;
  enabled: boolean;
  order: number;
}

interface ErrorJson {
  success?: boolean;
  error?: string;
  code?: string;
  details?: {
    expectedVersion?: number;
    actualVersion?: number;
  };
}

function parseJsonStrict<T>(raw: Buffer): T {
  return JSON.parse(raw.toString("utf8")) as T;
}

function assertSsrPageHealthy(status: number, headers: Headers, body: Buffer, route: string): string {
  assert.equal(status, 200, `Expected HTTP 200 on ${route}, got ${status}`);
  const ct = headers.get("content-type") ?? "";
  assert.ok(ct.includes("text/html"), `Expected text/html on ${route}, got ${ct}`);
  const html = body.toString("utf8");
  assert.ok(html.includes("<!DOCTYPE html>") || html.includes("<html"), `Missing HTML root on ${route}`);
  assert.equal(html.includes("__next_error__"), false, `Unexpected __next_error__ on ${route}`);
  assert.equal(html.includes("Application error:"), false, `Unexpected Application error on ${route}`);
  assert.equal(html.includes("founderPrivateKeyHex"), false, `Secret leak on ${route}`);
  assert.equal(html.includes("BEGIN PRIVATE KEY"), false, `Private key leak on ${route}`);
  return html;
}

describe("Tier 3: Cross-Feature Pairwise Combinations (F1-F13)", () => {
  let server: EconaraTestServerHandle | null = null;
  let actors: TestActorsBundle;

  const getServer = (): EconaraTestServerHandle => {
    assert.ok(server, "Test server must be running");
    return server;
  };

  before(async () => {
    server = await startEconaraTestServer();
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

  it("[T3-01] (managed_cas_local x company) x executive x multipart + Range 206 + ETag/If-None-Match x /files SSR", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const filename = `co-cas-${suffix}.bin`;
    const buf64k = Buffer.allocUnsafe(65_536);
    for (let i = 0; i < buf64k.length; i++) {
      buf64k[i] = (i * 17 + 5) & 0xff;
    }
    const sha = sha256Hex(buf64k);

    const uploadRes = await uploadMultipart<FileMutationResponse>(srv.baseUrl, "/api/files", {
      actor: actors.executive,
      fields: {
        name: filename,
        level: "company",
        category: "contract",
        provider: "managed_cas_local",
        expectedSha256: sha,
      },
      files: [
        {
          fieldName: "file",
          filename,
          content: buf64k,
          contentType: "application/octet-stream",
        },
      ],
    });
    assert.equal(uploadRes.status, 201, uploadRes.rawText);
    assert.ok(uploadRes.data);
    const file = uploadRes.data.file;
    assert.equal(file.scope.level, "company");
    assert.equal(file.provider, "managed_cas_local");
    assert.equal(file.providerRef.objectHash, sha);

    const listRes = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=company&provider=managed_cas_local&category=contract&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(listRes.status, 200, listRes.rawText);
    assert.ok(listRes.data);
    assert.equal(listRes.data.scope.level, "company");
    assert.ok(listRes.data.files.some((f) => f.id === file.id));

    const rangeRes = await requestRaw(srv.baseUrl, `/api/files/${file.id}/content`, {
      actor: actors.executive,
      headers: { Range: "bytes=1024-2047" },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get("content-range"), `bytes 1024-2047/${buf64k.length}`);
    assert.equal(rangeRes.headers.get("x-content-sha256"), sha);
    const etag = rangeRes.headers.get("etag") ?? "";
    assert.ok(etag.length > 0, "Expected non-empty ETag header");
    assert.equal(rangeRes.body.equals(buf64k.subarray(1024, 2048)), true);

    const condMatch = await requestRaw(srv.baseUrl, `/api/files/${file.id}/content`, {
      actor: actors.executive,
      headers: { "If-None-Match": etag },
    });
    if (condMatch.status === 304) {
      assert.equal(condMatch.body.length, 0);
    } else {
      assert.equal(condMatch.status, 200);
      assert.equal(condMatch.headers.get("etag"), etag);
      assert.equal(sha256Hex(condMatch.body), sha);
    }

    const condStale = await requestRaw(srv.baseUrl, `/api/files/${file.id}/content`, {
      actor: actors.executive,
      headers: { "If-None-Match": '"stale-etag"' },
    });
    assert.equal(condStale.status, 200);
    assert.equal(sha256Hex(condStale.body), sha);

    const ssr = await requestRaw(srv.baseUrl, "/files");
    assertSsrPageHealthy(ssr.status, ssr.headers, ssr.body, "/files");
  });

  it("[T3-02] (managed_cas_local x workspace) x collaborator x folderId filter + OCC move/rename + copy x ?tab=files SSR", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const jsonA = JSON.stringify({ kind: "root", suffix });
    const jsonB = JSON.stringify({ kind: "nested", suffix });
    const shaA = sha256Hex(jsonA);

    const folderRes = await requestJson<{ success?: boolean; folder: FolderDto }>(
      srv.baseUrl,
      "/api/files/folders",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `WSFolder-${suffix}`,
          level: "workspace",
          workspaceId: "ws-fleet-ops",
        },
      }
    );
    assert.equal(folderRes.status, 201, folderRes.rawText);
    assert.ok(folderRes.data);
    const folderId = folderRes.data.folder.id;

    const rootRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        name: `ws-root-${suffix}.json`,
        content: jsonA,
        mimeType: "application/json",
        category: "dataset",
        provider: "managed_cas_local",
        level: "workspace",
        workspaceId: "ws-fleet-ops",
      },
    });
    assert.equal(rootRes.status, 201, rootRes.rawText);
    assert.ok(rootRes.data);
    const rootFileId = rootRes.data.file.id;

    const nestedRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        name: `ws-nested-${suffix}.json`,
        content: jsonB,
        mimeType: "application/json",
        category: "dataset",
        provider: "managed_cas_local",
        level: "workspace",
        workspaceId: "ws-fleet-ops",
        parentFolderId: folderId,
      },
    });
    assert.equal(nestedRes.status, 201, nestedRes.rawText);
    assert.ok(nestedRes.data);
    const nestedFileId = nestedRes.data.file.id;

    const folderFiltered = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=workspace&workspaceId=ws-fleet-ops&folderId=${encodeURIComponent(folderId)}`,
      { actor: actors.collaborator }
    );
    assert.equal(folderFiltered.status, 200, folderFiltered.rawText);
    assert.ok(folderFiltered.data);
    assert.equal(folderFiltered.data.files.some((f) => f.id === nestedFileId), true);
    assert.equal(folderFiltered.data.files.some((f) => f.id === rootFileId), false);

    const rootList = await requestJson<FilesListResponse>(
      srv.baseUrl,
      "/api/files?level=workspace&workspaceId=ws-fleet-ops",
      { actor: actors.collaborator }
    );
    assert.equal(rootList.status, 200, rootList.rawText);
    assert.ok(rootList.data);
    assert.equal(rootList.data.files.some((f) => f.id === rootFileId), true);
    assert.equal(rootList.data.files.some((f) => f.id === nestedFileId), false);

    const renamed = await requestJson<FileMutationResponse>(
      srv.baseUrl,
      `/api/files/${rootFileId}`,
      {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "rename", expectedVersion: 1, name: `ws-renamed-${suffix}.json` },
      }
    );
    assert.equal(renamed.status, 200, renamed.rawText);
    assert.ok(renamed.data);
    assert.equal(renamed.data.file.version, 2);

    const moved = await requestJson<FileMutationResponse>(
      srv.baseUrl,
      `/api/files/${rootFileId}`,
      {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "move", expectedVersion: 2, parentFolderId: folderId },
      }
    );
    assert.equal(moved.status, 200, moved.rawText);
    assert.ok(moved.data);
    assert.equal(moved.data.file.version, 3);
    assert.equal(moved.data.file.parentFolderId, folderId);

    const afterMoveList = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=workspace&workspaceId=ws-fleet-ops&folderId=${encodeURIComponent(folderId)}`,
      { actor: actors.collaborator }
    );
    assert.equal(afterMoveList.status, 200, afterMoveList.rawText);
    assert.ok(afterMoveList.data);
    assert.equal(afterMoveList.data.files.some((f) => f.id === nestedFileId), true);
    assert.equal(afterMoveList.data.files.some((f) => f.id === rootFileId), true);

    const copiedRes = await requestJson<FileMutationResponse>(
      srv.baseUrl,
      `/api/files/${rootFileId}/copy`,
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          targetScope: {
            level: "project",
            companyId: "company-atlas",
            workspaceId: "ws-fleet-ops",
            projectId: "proj-contract-settlement",
          },
          newName: `ws-to-proj-${suffix}.json`,
        },
      }
    );
    assert.equal(copiedRes.status, 201, copiedRes.rawText);
    assert.ok(copiedRes.data);
    const copyFile = copiedRes.data.file;
    assert.notEqual(copyFile.id, rootFileId);
    assert.equal(copyFile.scope.level, "project");
    assert.equal(copyFile.scope.projectId, "proj-contract-settlement");

    const copyDl = await requestRaw(srv.baseUrl, `/api/files/${copyFile.id}/content`, {
      actor: actors.collaborator,
    });
    assert.equal(copyDl.status, 200);
    assert.equal(sha256Hex(copyDl.body), shaA);

    const ssr = await requestRaw(srv.baseUrl, "/workspaces/ws-fleet-ops?tab=files");
    assertSsrPageHealthy(ssr.status, ssr.headers, ssr.body, "/workspaces/ws-fleet-ops?tab=files");
  });

  it("[T3-03] (managed_cas_local x project) x collaborator + viewer x ShareGrant (active -> revoked) x shared_with_me & workspaces_tree", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const secret = `proj-shared-secret-${suffix}`;
    const expectedSha = sha256Hex(secret);

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        name: `shared-proj-${suffix}.txt`,
        content: secret,
        category: "contract",
        provider: "managed_cas_local",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;

    const deniedBefore = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.viewer,
    });
    assert.equal(deniedBefore.status, 403);
    const deniedJson = parseJsonStrict<ErrorJson>(deniedBefore.body);
    assert.equal(deniedJson.success, false);

    const shareRes = await requestJson<{
      success?: boolean;
      share?: { id: string };
      grant?: { id: string };
    }>(srv.baseUrl, `/api/files/${fileId}/shares`, {
      method: "POST",
      actor: actors.collaborator,
      body: {
        granteeActorId: actors.viewer.actorId,
        targetWorkspaceId: "ws-emea-ops",
        targetProjectId: "proj-route-eu",
        permissions: ["read"],
      },
    });
    assert.equal(shareRes.status, 201, shareRes.rawText);
    assert.ok(shareRes.data);
    const shareId = shareRes.data.share?.id ?? shareRes.data.grant?.id;
    assert.ok(shareId, `Expected shareId in ${shareRes.rawText}`);

    const sharedList = await requestJson<FilesListResponse>(
      srv.baseUrl,
      "/api/files?view=shared_with_me",
      { actor: actors.viewer }
    );
    assert.equal(sharedList.status, 200, sharedList.rawText);
    assert.ok(sharedList.data);
    assert.equal(sharedList.data.files.some((f) => f.id === fileId), true);

    const dlShared = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.viewer,
    });
    assert.equal(dlShared.status, 200);
    assert.equal(sha256Hex(dlShared.body), expectedSha);

    const treeList = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?view=workspaces_tree&q=${encodeURIComponent(suffix)}`,
      { actor: actors.collaborator }
    );
    assert.equal(treeList.status, 200, treeList.rawText);
    assert.ok(treeList.data);
    assert.equal(treeList.data.files.some((f) => f.id === fileId), true);

    const revokeRes = await requestJson<{ success?: boolean }>(
      srv.baseUrl,
      `/api/files/${fileId}/shares?shareId=${encodeURIComponent(shareId)}`,
      { method: "DELETE", actor: actors.collaborator }
    );
    assert.equal(revokeRes.status, 200, revokeRes.rawText);

    const deniedAfter = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.viewer,
    });
    assert.equal(deniedAfter.status, 403);

    const sharedAfter = await requestJson<FilesListResponse>(
      srv.baseUrl,
      "/api/files?view=shared_with_me",
      { actor: actors.viewer }
    );
    assert.equal(sharedAfter.status, 200, sharedAfter.rawText);
    assert.ok(sharedAfter.data);
    assert.equal(sharedAfter.data.files.some((f) => f.id === fileId), false);
  });

  it("[T3-04] (git_repo x project) x developer + executive x Git Branch Edit (main vs feature) x Production Deployment x Explicit Promote", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-t3-prod-${suffix}`;
    const v1Code = `export const TARIFF = 100;\nexport const TAG = "${suffix}";\n`;
    const v2Code = `export const TARIFF = 145;\nexport const SURGE = true;\nexport const TAG = "${suffix}";\n`;
    const v1Sha = sha256Hex(v1Code);
    const v2Sha = sha256Hex(v2Code);
    const featureBranch = `feature/surge-${suffix}`;

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "tariff.ts",
        content: v1Code,
        mimeType: "text/typescript",
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/tariff.ts",
        commitMessage: "feat: v1 tariff",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;
    const oid1 = createRes.data.file.providerRef.commitOid ?? "";
    assert.match(oid1, /^[0-9a-f]{40}$/);

    const dep1Res = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: `tariff-prod-${suffix}`,
          targetEnv: "production",
          sourceFileId: fileId,
          repoId,
          repoPath: "src/tariff.ts",
          pinnedBranch: "main",
          pinnedCommitOid: oid1,
          pinnedContentSha256: v1Sha,
          pinnedVersion: 1,
        },
      }
    );
    assert.equal(dep1Res.status, 201, dep1Res.rawText);
    assert.ok(dep1Res.data);
    const dep1 = dep1Res.data.deployment;
    assert.equal(dep1.status, "active");

    const editRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        branch: featureBranch,
        content: v2Code,
        commitMessage: "feat: surge pricing branch",
      },
    });
    assert.equal(editRes.status, 200, editRes.rawText);
    assert.ok(editRes.data);
    const oid2 = editRes.data.file.providerRef.commitOid ?? "";
    assert.match(oid2, /^[0-9a-f]{40}$/);
    assert.notEqual(oid2, oid1);
    assert.equal(editRes.data.file.providerRef.branch, featureBranch);

    const listDepsBefore = await requestJson<{
      success?: boolean;
      deployments: DeploymentRecordDto[];
    }>(srv.baseUrl, "/api/deployments?projectId=proj-contract-settlement", {
      actor: actors.executive,
    });
    assert.equal(listDepsBefore.status, 200, listDepsBefore.rawText);
    assert.ok(listDepsBefore.data);
    const foundDep1 = listDepsBefore.data.deployments.find((d) => d.id === dep1.id);
    assert.ok(foundDep1);
    assert.equal(foundDep1.status, "active");
    assert.equal(foundDep1.pinnedCommitOid, oid1);
    assert.equal(foundDep1.pinnedContentSha256, v1Sha);
    assert.equal(foundDep1.pinnedVersion, 1);

    const diffRes = await requestJson<VersionsResponse>(
      srv.baseUrl,
      `/api/files/${fileId}/versions?fromCommit=${oid1}&toCommit=${oid2}`,
      { actor: actors.developer }
    );
    assert.equal(diffRes.status, 200, diffRes.rawText);
    assert.ok(diffRes.data);
    const patch = diffRes.data.diff?.patch ?? diffRes.data.diffs?.[0]?.patch ?? "";
    assert.ok(patch.includes("-export const TARIFF = 100;"), `Missing removal in diff: ${patch}`);
    assert.ok(patch.includes("+export const TARIFF = 145;"), `Missing addition in diff: ${patch}`);

    const histRead = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content?commit=${oid1}`, {
      actor: actors.developer,
    });
    assert.equal(histRead.status, 200);
    assert.equal(histRead.body.toString("utf8"), v1Code);

    const dep2Res = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: `tariff-prod-${suffix}`,
          targetEnv: "production",
          sourceFileId: fileId,
          repoId,
          repoPath: "src/tariff.ts",
          pinnedBranch: featureBranch,
          pinnedCommitOid: oid2,
          pinnedContentSha256: v2Sha,
          pinnedVersion: 2,
        },
      }
    );
    assert.equal(dep2Res.status, 201, dep2Res.rawText);
    assert.ok(dep2Res.data);
    assert.equal(dep2Res.data.deployment.status, "active");
    assert.equal(dep2Res.data.deployment.pinnedCommitOid, oid2);

    const listDepsAfter = await requestJson<{
      success?: boolean;
      deployments: DeploymentRecordDto[];
    }>(srv.baseUrl, "/api/deployments?projectId=proj-contract-settlement", {
      actor: actors.executive,
    });
    assert.equal(listDepsAfter.status, 200, listDepsAfter.rawText);
    assert.ok(listDepsAfter.data);
    const supersededDep1 = listDepsAfter.data.deployments.find((d) => d.id === dep1.id);
    assert.ok(supersededDep1);
    assert.equal(supersededDep1.status, "superseded");

    const ssr = await requestRaw(srv.baseUrl, "/projects/contract-settlement?channel=files");
    assertSsrPageHealthy(ssr.status, ssr.headers, ssr.body, "/projects/contract-settlement?channel=files");
  });

  it("[T3-05] (git_repo x workspace) x developer + executive x 5W1H deployments:promote + rollback + Graph Link(deployment)", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-t3-ws-${suffix}`;
    const v1Code = `export const RULE = "v1-${suffix}";\n`;
    const v2Code = `export const RULE = "v2-${suffix}";\n`;
    const v1Sha = sha256Hex(v1Code);
    const v2Sha = sha256Hex(v2Code);

    const v1Res = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: "ws-rule.ts",
        content: v1Code,
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "rules/ws-rule.ts",
        commitMessage: "v1",
        level: "workspace",
        workspaceId: "ws-fleet-ops",
      },
    });
    assert.equal(v1Res.status, 201, v1Res.rawText);
    assert.ok(v1Res.data);
    const fileId = v1Res.data.file.id;
    const oid1 = v1Res.data.file.providerRef.commitOid ?? "";

    const v2Res = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: { action: "edit", expectedVersion: 1, content: v2Code, commitMessage: "v2" },
    });
    assert.equal(v2Res.status, 200, v2Res.rawText);
    assert.ok(v2Res.data);
    const oid2 = v2Res.data.file.providerRef.commitOid ?? "";

    const capInvokeRes = await requestJson<{
      success?: boolean;
      record?: { output?: { deployment?: DeploymentRecordDto } };
    }>(srv.baseUrl, "/api/runtime", {
      method: "POST",
      body: {
        companyId: "company-atlas",
        action: "invoke",
        actionName: "deployments:promote",
        actor: {
          id: actors.executive.actorId,
          type: "human",
          name: "Elena Vance",
          companyId: "company-atlas",
          roles: actors.executive.roles,
        },
        input: {
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          name: `ws-rule-stg-${suffix}`,
          targetEnv: "staging",
          sourceFileId: fileId,
          repoId,
          repoPath: "rules/ws-rule.ts",
          pinnedBranch: "main",
          pinnedCommitOid: oid1,
          pinnedContentSha256: v1Sha,
          pinnedVersion: 1,
        },
      },
    });
    assert.equal(capInvokeRes.status, 200, capInvokeRes.rawText);
    assert.ok(capInvokeRes.data);
    assert.equal(capInvokeRes.data.success, true);
    const dep1Id = capInvokeRes.data.record?.output?.deployment?.id;
    assert.ok(dep1Id, `Expected deployment id from 5W1H invoke: ${capInvokeRes.rawText}`);

    const dep2Res = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          name: `ws-rule-stg-${suffix}`,
          targetEnv: "staging",
          sourceFileId: fileId,
          repoId,
          repoPath: "rules/ws-rule.ts",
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
    const rbDep = rbRes.data.deployment;
    assert.equal(rbDep.status, "active");
    assert.equal(rbDep.pinnedCommitOid, oid1);
    assert.equal(rbDep.pinnedContentSha256, v1Sha);

    const linkRes = await requestJson(srv.baseUrl, `/api/files/${fileId}/links`, {
      method: "POST",
      actor: actors.executive,
      body: {
        targetType: "deployment",
        targetId: rbDep.id,
        relation: "DEPLOYED_AS",
        verifyTarget: true,
      },
    });
    assert.equal(linkRes.status, 201, linkRes.rawText);

    const detailRes = await requestJson<FileDetailResponse>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      { actor: actors.executive }
    );
    assert.equal(detailRes.status, 200, detailRes.rawText);
    assert.ok(detailRes.data);
    assert.equal(detailRes.data.graphLinks.some((l) => l.targetId === rbDep.id), true);
    assert.ok(
      detailRes.data.deploymentBindings.length >= 3,
      `Expected >= 3 deploymentBindings, got ${detailRes.data.deploymentBindings.length}`
    );
  });

  it("[T3-06] (git_repo x company) x developer x Inline Preview (?inline=1) + Version Diff + Cross-Scope Copy", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const v1Text = "export const A = 1;\n";
    const v2Text = "export const A = 2;\nexport const B = 3;\n";

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: `co-lib-${suffix}.ts`,
        content: v1Text,
        mimeType: "text/typescript",
        category: "source_code",
        provider: "git_repo",
        repoId: `repo-t3-co-${suffix}`,
        branch: "main",
        repoPath: "shared/lib.ts",
        commitMessage: "v1",
        level: "company",
      },
    });
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    assert.equal(createRes.data.file.scope.level, "company");
    const fileId = createRes.data.file.id;

    const editRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: v2Text,
        commitMessage: "v2",
      },
    });
    assert.equal(editRes.status, 200, editRes.rawText);

    const inlineRes = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content?inline=1`, {
      actor: actors.developer,
    });
    assert.equal(inlineRes.status, 200);
    assert.ok(inlineRes.headers.get("content-disposition")?.includes("inline"));
    assert.equal(inlineRes.body.toString("utf8"), v2Text);

    const diffRes = await requestJson<VersionsResponse>(
      srv.baseUrl,
      `/api/files/${fileId}/versions?fromVersion=1&toVersion=2`,
      { actor: actors.developer }
    );
    assert.equal(diffRes.status, 200, diffRes.rawText);
    assert.ok(diffRes.data);
    const patch = diffRes.data.diff?.patch ?? diffRes.data.diffs?.[0]?.patch ?? "";
    assert.ok(patch.includes("-export const A = 1;"));
    assert.ok(patch.includes("+export const B = 3;"));

    const copyRes = await requestJson<FileMutationResponse>(
      srv.baseUrl,
      `/api/files/${fileId}/copy`,
      {
        method: "POST",
        actor: actors.developer,
        body: {
          targetScope: {
            level: "workspace",
            companyId: "company-atlas",
            workspaceId: "ws-emea-ops",
          },
          newName: `lib-emea-${suffix}.ts`,
        },
      }
    );
    assert.equal(copyRes.status, 201, copyRes.rawText);
    assert.ok(copyRes.data);
    assert.equal(copyRes.data.file.scope.level, "workspace");
    assert.equal(copyRes.data.file.scope.workspaceId, "ws-emea-ops");

    const copyDl = await requestRaw(srv.baseUrl, `/api/files/${copyRes.data.file.id}/content`, {
      actor: actors.developer,
    });
    assert.equal(copyDl.status, 200);
    assert.equal(copyDl.body.toString("utf8"), v2Text);
  });

  it("[T3-07] (external/planned x company | workspace | project) x executive vs developer vs viewer x Sources Registry & 501 Fail-Closed", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const viewerDenied = await requestJson<ErrorJson>(srv.baseUrl, "/api/files/sources", {
      method: "POST",
      actor: actors.viewer,
      body: {
        name: `Viewer S3 ${suffix}`,
        provider: "s3_compatible",
        credentialRef: "iam:arn:aws:iam::123456789012:role/ro",
      },
    });
    assert.equal(viewerDenied.status, 403, viewerDenied.rawText);
    assert.ok(viewerDenied.data);
    assert.equal(viewerDenied.data.success, false);

    const s3Res = await requestJson<{ success?: boolean; source: StorageSourceDto }>(
      srv.baseUrl,
      "/api/files/sources",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `S3 ${suffix}`,
          provider: "s3_compatible",
          credentialRef: "iam:arn:aws:iam::123456789012:role/econara",
          config: { bucket: `s3-${suffix}`, region: "us-east-1" },
        },
      }
    );
    assert.equal(s3Res.status, 201, s3Res.rawText);
    assert.ok(s3Res.data);
    assert.equal(s3Res.data.source.implementationStatus, "planned");

    const gcsRes = await requestJson<{ success?: boolean; source: StorageSourceDto }>(
      srv.baseUrl,
      "/api/files/sources",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `GCS ${suffix}`,
          provider: "gcs",
          credentialRef: "kms:projects/atlas/locations/global/keyRings/files/cryptoKeys/gcs",
          config: { bucket: `gcs-${suffix}` },
        },
      }
    );
    assert.equal(gcsRes.status, 201, gcsRes.rawText);
    assert.ok(gcsRes.data);
    assert.equal(gcsRes.data.source.implementationStatus, "planned");

    const extGitRes = await requestJson<{ success?: boolean; source: StorageSourceDto }>(
      srv.baseUrl,
      "/api/files/sources",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `ExtGit ${suffix}`,
          provider: "external_git",
          credentialRef: "vault:secret/data/econara/ext-git",
          config: { remoteUrl: "https://github.com/econara/policies.git" },
        },
      }
    );
    assert.equal(extGitRes.status, 201, extGitRes.rawText);
    assert.ok(extGitRes.data);
    assert.equal(extGitRes.data.source.implementationStatus, "planned");

    const writeS3 = await requestJson<ErrorJson>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        name: `s3-write-${suffix}.bin`,
        content: "x",
        provider: "s3_compatible",
        sourceId: s3Res.data.source.id,
        level: "company",
      },
    });
    assert.equal(writeS3.status, 501, writeS3.rawText);
    assert.ok(writeS3.data);
    assert.equal(writeS3.data.success, false);

    const writeGcs = await requestJson<ErrorJson>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: `gcs-write-${suffix}.bin`,
        content: "x",
        provider: "gcs",
        sourceId: gcsRes.data.source.id,
        level: "workspace",
        workspaceId: "ws-fleet-ops",
      },
    });
    assert.equal(writeGcs.status, 501, writeGcs.rawText);
    assert.ok(writeGcs.data);
    assert.equal(writeGcs.data.success, false);

    const writeExtGit = await requestJson<ErrorJson>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: `extgit-write-${suffix}.ts`,
        content: "x",
        provider: "external_git",
        sourceId: extGitRes.data.source.id,
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(writeExtGit.status, 501, writeExtGit.rawText);
    assert.ok(writeExtGit.data);
    assert.equal(writeExtGit.data.success, false);

    const listSources = await requestJson<{
      success?: boolean;
      sources: StorageSourceDto[];
    }>(srv.baseUrl, "/api/files/sources", { actor: actors.executive });
    assert.equal(listSources.status, 200, listSources.rawText);
    assert.ok(listSources.data);
    assert.equal(listSources.data.sources.some((s) => s.implementationStatus === "implemented"), true);
    assert.equal(listSources.data.sources.some((s) => s.implementationStatus === "planned"), true);
    assert.equal(listSources.rawText.includes("AKIA"), false);
    assert.equal(listSources.rawText.includes("sk_live"), false);
  });

  it("[T3-08] signedAgent (valid attenuated CapBAC) x (managed_cas_local x project) x isGeneratedOutput + generated_outputs + Runtime SSE", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const ws = actors.signedTenant.workspaceId;
    const proj = actors.signedTenant.projectId;
    const co = actors.signedTenant.companyId;

    const attenuated = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      {
        actionPattern: "files:*",
        delegationDepth: 1,
        constraints: {
          stateFootprintScope: [`files/${ws}/${proj}/`, `files/${proj}/`, `files/${co}/`],
        },
      }
    );
    const attenuatedActor = {
      actorId: actors.signedAgent.actorId,
      companyId: co,
      capbacToken: encodeCapBACToken(attenuated),
    };

    const createAgentRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: attenuatedActor,
      body: {
        name: `agent-gen-${suffix}.json`,
        content: JSON.stringify({ generated: suffix }),
        mimeType: "application/json",
        category: "artifact",
        provider: "managed_cas_local",
        level: "project",
        workspaceId: ws,
        projectId: proj,
        isGeneratedOutput: true,
        generatedByCapability: "route_optimization_dispatch",
      },
    });
    assert.equal(createAgentRes.status, 201, createAgentRes.rawText);
    assert.ok(createAgentRes.data);
    const createdFile = createAgentRes.data.file;
    assert.equal(createdFile.createdByActorType, "agent");
    assert.equal(createdFile.isGeneratedOutput, true);
    assert.equal(typeof createdFile.provenance?.ledgerSequence, "number");

    const genList = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=project&workspaceId=${encodeURIComponent(ws)}&projectId=${encodeURIComponent(proj)}&view=generated_outputs&q=${encodeURIComponent(suffix)}`,
      { actor: attenuatedActor }
    );
    assert.equal(genList.status, 200, genList.rawText);
    assert.ok(genList.data);
    assert.equal(genList.data.files.some((f) => f.id === createdFile.id), true);

    let sseErr: unknown = null;
    const ssePromise = readSSE(srv.baseUrl, "/api/runtime/stream", {
      maxEvents: 25,
      timeoutMs: 4_000,
      stopPredicate: (e) => e.event === "ledger_block" && JSON.stringify(e.data).includes(suffix),
    });
    const sseSettled = ssePromise.catch((err: unknown) => {
      sseErr = err;
      return [] as SSEEvent[];
    });

    try {
      await new Promise((r) => setTimeout(r, 150));

      const atlasAgentRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
        method: "POST",
        actor: actors.agent,
        body: {
          name: `sse-agent-${suffix}.json`,
          content: JSON.stringify({ sse: suffix }),
          mimeType: "application/json",
          category: "artifact",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          isGeneratedOutput: true,
          generatedByCapability: "route_optimization_dispatch",
        },
      });
      assert.equal(atlasAgentRes.status, 201, atlasAgentRes.rawText);

      const events = await ssePromise;
      assert.equal(sseErr, null);
      assert.equal(events.some((e) => e.event === "connected"), true);
      assert.equal(
        events.some((e) => e.event === "ledger_block" || e.event.includes("file")),
        true,
        `Expected ledger_block/file SSE event, got: ${events.map((e) => e.event).join(", ")}`
      );
    } finally {
      await sseSettled;
    }

    const opsRes = await requestJson<{ success?: boolean; integrity: { valid: boolean } }>(
      srv.baseUrl,
      "/api/runtime?section=operations"
    );
    assert.equal(opsRes.status, 200, opsRes.rawText);
    assert.ok(opsRes.data);
    assert.equal(opsRes.data.integrity.valid, true);
  });

  it("[T3-09] signedAgent (footprint-narrowed & read-only CapBAC) x (workspace allowed vs denied & company)", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const ws = actors.signedTenant.workspaceId;
    const co = actors.signedTenant.companyId;

    const narrowedToken = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      {
        actionPattern: "files:*",
        constraints: { stateFootprintScope: [`files/${ws}/`] },
      }
    );
    const narrowedActor = {
      actorId: actors.signedAgent.actorId,
      companyId: co,
      capbacToken: encodeCapBACToken(narrowedToken),
    };

    const allowedRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: narrowedActor,
      body: {
        name: `fp-ok-${suffix}.txt`,
        content: "ok",
        category: "document",
        provider: "managed_cas_local",
        level: "workspace",
        workspaceId: ws,
      },
    });
    assert.equal(allowedRes.status, 201, allowedRes.rawText);
    assert.ok(allowedRes.data);
    const wsFileId = allowedRes.data.file.id;

    const deniedOtherWs = await requestJson<ErrorJson>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: narrowedActor,
      body: {
        name: `fp-bad-ws-${suffix}.txt`,
        content: "no",
        category: "document",
        provider: "managed_cas_local",
        level: "workspace",
        workspaceId: `ws-denied-${suffix}`,
      },
    });
    assert.equal(deniedOtherWs.status, 403, deniedOtherWs.rawText);
    assert.ok(deniedOtherWs.data);
    assert.equal(deniedOtherWs.data.success, false);

    const deniedCompany = await requestJson<ErrorJson>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: narrowedActor,
      body: {
        name: `fp-bad-co-${suffix}.txt`,
        content: "no",
        category: "document",
        provider: "managed_cas_local",
        level: "company",
      },
    });
    assert.equal(deniedCompany.status, 403, deniedCompany.rawText);
    assert.ok(deniedCompany.data);
    assert.equal(deniedCompany.data.success, false);

    const readOnlyWsToken = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      {
        actionPattern: "files:read",
        constraints: { stateFootprintScope: [`files/${ws}/`] },
      }
    );
    const readOnlyActor = {
      actorId: actors.signedAgent.actorId,
      companyId: co,
      capbacToken: encodeCapBACToken(readOnlyWsToken),
    };

    const roRead = await requestRaw(srv.baseUrl, `/api/files/${wsFileId}/content`, {
      actor: readOnlyActor,
    });
    assert.equal(roRead.status, 200);
    assert.equal(roRead.body.toString("utf8"), "ok");

    const roWriteDenied = await requestJson<ErrorJson>(srv.baseUrl, `/api/files/${wsFileId}`, {
      method: "PATCH",
      actor: readOnlyActor,
      body: { action: "edit", expectedVersion: 1, content: "escalate" },
    });
    assert.equal(roWriteDenied.status, 403, roWriteDenied.rawText);
    assert.ok(roWriteDenied.data);
    assert.equal(roWriteDenied.data.success, false);
  });

  it("[T3-10] signedAgent (expired & tampered CapBAC) + crossCompany x (git_repo x signedTenant project)", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const ws = actors.signedTenant.workspaceId;
    const proj = actors.signedTenant.projectId;
    const co = actors.signedTenant.companyId;

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.signedFounder,
      body: {
        name: "policy.ts",
        content: "export const SEC = 1;\n",
        category: "source_code",
        provider: "git_repo",
        repoId: `repo-t3-sec-${suffix}`,
        branch: "main",
        repoPath: "sec/policy.ts",
        commitMessage: "init",
        level: "project",
        workspaceId: ws,
        projectId: proj,
      },
    });
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;

    const now = Date.now();
    const expiredToken = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      {
        validFrom: new Date(now - 3_600_000).toISOString(),
        validUntil: new Date(now - 600_000).toISOString(),
        constraints: { stateFootprintScope: ["files/"] },
      }
    );
    const expiredActor = {
      actorId: actors.signedAgent.actorId,
      companyId: co,
      capbacToken: encodeCapBACToken(expiredToken),
    };

    const expGet = await requestJson<ErrorJson>(srv.baseUrl, `/api/files/${fileId}`, {
      actor: expiredActor,
    });
    assert.ok(expGet.status === 401 || expGet.status === 403, expGet.rawText);
    assert.ok(expGet.data);
    assert.equal(expGet.data.success, false);

    const expPatch = await requestJson<ErrorJson>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: expiredActor,
      body: { action: "edit", expectedVersion: 1, content: "export const SEC = 2;" },
    });
    assert.ok(expPatch.status === 401 || expPatch.status === 403, expPatch.rawText);
    assert.ok(expPatch.data);
    assert.equal(expPatch.data.success, false);

    assert.ok(actors.signedAgent.tokenObject, "Expected signedAgent tokenObject");
    const tampered = tamperToken(actors.signedAgent.tokenObject);
    const tamperedRes = await requestJson<ErrorJson>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: {
        actorId: actors.signedAgent.actorId,
        companyId: co,
        capbacToken: tampered.encoded,
      },
      body: {
        name: "tampered.ts",
        content: "x",
        category: "source_code",
        provider: "git_repo",
        repoId: `repo-t3-tamper-${suffix}`,
        branch: "main",
        repoPath: "sec/tamper.ts",
        commitMessage: "tamper",
        level: "project",
        workspaceId: ws,
        projectId: proj,
      },
    });
    assert.ok(tamperedRes.status === 401 || tamperedRes.status === 403, tamperedRes.rawText);
    assert.ok(tamperedRes.data);
    assert.equal(tamperedRes.data.success, false);

    const rival = {
      actorId: actors.crossCompany.actorId,
      companyId: actors.crossCompany.companyId,
      capbacToken: actors.crossCompany.rootCapBACTokenRaw,
    };

    const rivalMeta = await requestJson<ErrorJson>(srv.baseUrl, `/api/files/${fileId}`, {
      actor: rival,
    });
    assert.ok(rivalMeta.status === 403 || rivalMeta.status === 404, rivalMeta.rawText);
    assert.ok(rivalMeta.data);
    assert.equal(rivalMeta.data.success, false);

    const rivalContent = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: rival,
    });
    assert.ok(rivalContent.status === 403 || rivalContent.status === 404);
    const rivalContentJson = parseJsonStrict<ErrorJson>(rivalContent.body);
    assert.equal(rivalContentJson.success, false);

    const rivalList = await requestJson<FilesListResponse>(
      srv.baseUrl,
      "/api/files?level=company",
      { actor: rival }
    );
    assert.equal(rivalList.status, 200, rivalList.rawText);
    assert.ok(rivalList.data);
    assert.equal(rivalList.data.files.some((f) => f.id === fileId), false);
  });

  it("[T3-11] OCC (Promise.all 409 race + retry) x EnterpriseGraphLink (ontology_resource, byoc_module, ledger_entry, commitment) x managed_cas_local", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        name: `occ-kg-${suffix}.txt`,
        content: "occ-kg-v1",
        category: "document",
        provider: "managed_cas_local",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;

    const opsRes = await requestJson<{
      success?: boolean;
      ledgerEntries: Array<{ sequence: number }>;
    }>(srv.baseUrl, "/api/runtime?section=operations");
    assert.equal(opsRes.status, 200, opsRes.rawText);
    assert.ok(opsRes.data && opsRes.data.ledgerEntries.length >= 1);
    const seq = opsRes.data.ledgerEntries[0].sequence;

    const linkSpecs = [
      { targetType: "ontology_resource", targetId: "usd-escrow", relation: "GOVERNED_BY_ONTOLOGY", verifyTarget: true },
      { targetType: "byoc_module", targetId: "tpl_dynamic_freight_pricing", relation: "IMPLEMENTED_BY_BYOC", verifyTarget: true },
      { targetType: "ledger_entry", targetId: String(seq), relation: "RECORDED_IN_LEDGER", verifyTarget: true },
      { targetType: "commitment", targetId: "boc-nordea-freight-001", relation: "EVIDENCES_COMMITMENT", verifyTarget: false },
    ];
    for (const spec of linkSpecs) {
      const linkRes = await requestJson(srv.baseUrl, `/api/files/${fileId}/links`, {
        method: "POST",
        actor: actors.collaborator,
        body: spec,
      });
      assert.equal(linkRes.status, 201, `Link failed for ${spec.targetType}: ${linkRes.rawText}`);
    }

    const [pA, pB] = await Promise.all([
      requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "edit", expectedVersion: 1, content: `race-human-${suffix}` },
      }),
      requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
        method: "PATCH",
        actor: actors.agent,
        body: { action: "edit", expectedVersion: 1, content: `race-agent-${suffix}` },
      }),
    ]);

    const results = [
      { res: pA, actor: actors.collaborator },
      { res: pB, actor: actors.agent },
    ];
    const winners = results.filter((r) => r.res.status === 200);
    const losers = results.filter((r) => r.res.status === 409);
    assert.equal(winners.length, 1, `Expected 1 OCC winner, got statuses ${pA.status}, ${pB.status}`);
    assert.equal(losers.length, 1, `Expected 1 OCC loser, got statuses ${pA.status}, ${pB.status}`);
    assert.equal(winners[0].res.data?.file.version, 2);
    assert.equal(losers[0].res.data?.success, false);

    const detailMid = await requestJson<FileDetailResponse>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      { actor: actors.collaborator }
    );
    assert.equal(detailMid.status, 200, detailMid.rawText);
    assert.ok(detailMid.data);
    assert.equal(detailMid.data.file.version, 2);
    assert.equal(detailMid.data.graphLinks.length, 4);

    const retryRes = await requestJson<FileMutationResponse>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      {
        method: "PATCH",
        actor: losers[0].actor,
        body: { action: "edit", expectedVersion: 2, content: `retry-v3-${suffix}` },
      }
    );
    assert.equal(retryRes.status, 200, retryRes.rawText);
    assert.ok(retryRes.data);
    assert.equal(retryRes.data.file.version, 3);

    const linksCheck = await requestJson<{
      success?: boolean;
      graphLinks?: unknown[];
      links?: unknown[];
    }>(srv.baseUrl, `/api/files/${fileId}/links`, { actor: actors.collaborator });
    assert.equal(linksCheck.status, 200, linksCheck.rawText);
    assert.ok(linksCheck.data);
    const resolvedLinks = linksCheck.data.graphLinks ?? linksCheck.data.links ?? [];
    assert.equal(resolvedLinks.length, 4);
  });

  it("[T3-12] Soft-Delete / Trash / ?includeDeleted=true / OCC Restore / Copy x EnterpriseGraphLink (capability, operation, knowledge_node)", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        name: `trash-kg-${suffix}.txt`,
        content: `v1-${suffix}`,
        category: "document",
        provider: "managed_cas_local",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;

    const editRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.executive,
      body: { action: "edit", expectedVersion: 1, content: `v2-${suffix}` },
    });
    assert.equal(editRes.status, 200, editRes.rawText);
    assert.ok(editRes.data);
    assert.equal(editRes.data.file.version, 2);

    const byocRes = await requestJson(srv.baseUrl, "/api/byoc/tpl_dynamic_freight_pricing", {
      method: "POST",
      body: {
        companyId: "company-atlas",
        input: { baseRateUsd: 1500, teuCount: 2, routeId: `T3-${suffix}` },
      },
    });
    assert.equal(byocRes.status, 200, byocRes.rawText);

    const opsRes = await requestJson<{
      success?: boolean;
      operations: Array<{ id: string }>;
    }>(srv.baseUrl, "/api/runtime?section=operations");
    assert.equal(opsRes.status, 200, opsRes.rawText);
    assert.ok(opsRes.data && opsRes.data.operations.length >= 1);
    const opId = opsRes.data.operations[0].id;

    for (const spec of [
      { targetType: "capability", targetId: "route_optimization_dispatch", relation: "GENERATED_BY_CAPABILITY", verifyTarget: true },
      { targetType: "operation", targetId: opId, relation: "BELONGS_TO_WORKFLOW", verifyTarget: true },
      { targetType: "knowledge_node", targetId: "last_quote_generated", relation: "REFERENCES", verifyTarget: true },
    ]) {
      const linkRes = await requestJson(srv.baseUrl, `/api/files/${fileId}/links`, {
        method: "POST",
        actor: actors.executive,
        body: spec,
      });
      assert.equal(linkRes.status, 201, `Link failed for ${spec.targetType}: ${linkRes.rawText}`);
    }

    const delRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "DELETE",
      actor: actors.executive,
    });
    assert.equal(delRes.status, 200, delRes.rawText);
    assert.ok(delRes.data);
    assert.notEqual(delRes.data.file.deletedAt, null);

    const normalList = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(normalList.status, 200, normalList.rawText);
    assert.ok(normalList.data);
    assert.equal(normalList.data.files.some((f) => f.id === fileId), false);

    const trashList = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&view=trash&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(trashList.status, 200, trashList.rawText);
    assert.ok(trashList.data);
    assert.equal(trashList.data.files.some((f) => f.id === fileId), true);

    const includeDeletedList = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&includeDeleted=true&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(includeDeletedList.status, 200, includeDeletedList.rawText);
    assert.ok(includeDeletedList.data);
    assert.equal(
      includeDeletedList.data.files.some((f) => f.id === fileId),
      true,
      "Expected ?includeDeleted=true to include soft-deleted file per PROJECT.md"
    );

    const staleRestore = await requestJson<ErrorJson>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.executive,
      body: { action: "restore", expectedVersion: 999 },
    });
    assert.equal(staleRestore.status, 409, staleRestore.rawText);
    assert.ok(staleRestore.data);
    assert.equal(staleRestore.data.success, false);

    const restoreRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.executive,
      body: { action: "restore", expectedVersion: delRes.data.file.version },
    });
    assert.equal(restoreRes.status, 200, restoreRes.rawText);
    assert.ok(restoreRes.data);
    assert.equal(restoreRes.data.file.deletedAt, null);

    const detailAfter = await requestJson<FileDetailResponse>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      { actor: actors.executive }
    );
    assert.equal(detailAfter.status, 200, detailAfter.rawText);
    assert.ok(detailAfter.data);
    assert.ok(detailAfter.data.versions.length >= 2);
    assert.equal(detailAfter.data.graphLinks.length, 3);

    const copyRes = await requestJson<FileMutationResponse>(
      srv.baseUrl,
      `/api/files/${fileId}/copy`,
      {
        method: "POST",
        actor: actors.executive,
        body: { newName: `restored-copy-${suffix}.txt` },
      }
    );
    assert.equal(copyRes.status, 201, copyRes.rawText);
    assert.ok(copyRes.data);
    const dlCopy = await requestRaw(srv.baseUrl, `/api/files/${copyRes.data.file.id}/content`, {
      actor: actors.executive,
    });
    assert.equal(dlCopy.status, 200);
    assert.equal(sha256Hex(dlCopy.body), sha256Hex(`v2-${suffix}`));
  });

  it("[T3-13] Nested Custom Folders (?folderId=...) x Soft-Delete & Restore x Project SSR + CSS/JS Assets", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const parentRes = await requestJson<{ success?: boolean; folder: FolderDto }>(
      srv.baseUrl,
      "/api/files/folders",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `Parent-${suffix}`,
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(parentRes.status, 201, parentRes.rawText);
    assert.ok(parentRes.data);
    const parentId = parentRes.data.folder.id;

    const childRes = await requestJson<{ success?: boolean; folder: FolderDto }>(
      srv.baseUrl,
      "/api/files/folders",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `Child-${suffix}`,
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          parentFolderId: parentId,
        },
      }
    );
    assert.equal(childRes.status, 201, childRes.rawText);
    assert.ok(childRes.data);
    const childId = childRes.data.folder.id;

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        name: `in-child-${suffix}.txt`,
        content: `nested-${suffix}`,
        category: "document",
        provider: "managed_cas_local",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        parentFolderId: childId,
      },
    });
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;

    const childFolderView = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&folderId=${encodeURIComponent(childId)}`,
      { actor: actors.collaborator }
    );
    assert.equal(childFolderView.status, 200, childFolderView.rawText);
    assert.ok(childFolderView.data);
    assert.equal(childFolderView.data.files.some((f) => f.id === fileId), true);

    const parentFolderView = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&folderId=${encodeURIComponent(parentId)}`,
      { actor: actors.collaborator }
    );
    assert.equal(parentFolderView.status, 200, parentFolderView.rawText);
    assert.ok(parentFolderView.data);
    assert.equal(parentFolderView.data.folders.some((f) => f.id === childId), true);
    assert.equal(parentFolderView.data.files.some((f) => f.id === fileId), false);

    const delRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "DELETE",
      actor: actors.collaborator,
    });
    assert.equal(delRes.status, 200, delRes.rawText);
    assert.ok(delRes.data);

    const restoreRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.collaborator,
      body: { action: "restore", expectedVersion: delRes.data.file.version },
    });
    assert.equal(restoreRes.status, 200, restoreRes.rawText);
    assert.ok(restoreRes.data);
    assert.equal(restoreRes.data.file.parentFolderId, childId);

    const afterRestoreView = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&folderId=${encodeURIComponent(childId)}`,
      { actor: actors.collaborator }
    );
    assert.equal(afterRestoreView.status, 200, afterRestoreView.rawText);
    assert.ok(afterRestoreView.data);
    assert.equal(afterRestoreView.data.files.some((f) => f.id === fileId), true);

    const ssr = await requestRaw(srv.baseUrl, "/projects/contract-settlement?channel=files");
    const html = assertSsrPageHealthy(
      ssr.status,
      ssr.headers,
      ssr.body,
      "/projects/contract-settlement?channel=files"
    );

    const cssMatch = html.match(/href="(\/_next\/static\/css\/[^"]+)"/);
    assert.ok(cssMatch && cssMatch[1], "Expected /_next/static/css/*.css link in SSR HTML");
    const cssPath = cssMatch[1].replace(/&amp;/g, "&");
    const cssRes = await requestRaw(srv.baseUrl, cssPath);
    assert.equal(cssRes.status, 200, `Failed fetching CSS asset ${cssPath}`);
    const cssText = cssRes.body.toString("utf8");
    assert.ok(
      cssText.includes("--bg-") || cssText.includes("--accent") || cssText.includes("--border"),
      "Expected Econara design tokens in compiled CSS"
    );

    const jsMatch = html.match(/src="(\/_next\/static\/chunks\/[^"]+)"/);
    assert.ok(jsMatch && jsMatch[1], "Expected /_next/static/chunks/*.js script in SSR HTML");
    const jsPath = jsMatch[1].replace(/&amp;/g, "&");
    const jsRes = await requestRaw(srv.baseUrl, jsPath);
    assert.equal(jsRes.status, 200, `Failed fetching JS chunk ${jsPath}`);
    assert.ok(jsRes.body.length > 0);
  });

  it("[T3-14] Git-Backed File x Range 206 + ETag/If-None-Match + Historical ?version=1 & ?commit= x Three-Level Containment", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const v1Text512 = `// v1-${suffix}\n${"A".repeat(496)}\n`.slice(0, 512);
    const v2Text1024 = `// v2-${suffix}\n${"B".repeat(1008)}\n`.slice(0, 1024);
    const v1Sha = sha256Hex(v1Text512);
    const v2Buf = Buffer.from(v2Text1024, "utf8");

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: `stream-${suffix}.ts`,
        content: v1Text512,
        mimeType: "text/typescript",
        category: "source_code",
        provider: "git_repo",
        repoId: `repo-t3-range-${suffix}`,
        branch: "main",
        repoPath: "src/stream.ts",
        commitMessage: "v1 512b",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;
    const oid1 = createRes.data.file.providerRef.commitOid ?? "";
    assert.match(oid1, /^[0-9a-f]{40}$/);

    const editRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: v2Text1024,
        commitMessage: "v2 1k",
      },
    });
    assert.equal(editRes.status, 200, editRes.rawText);

    const rangeRes = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.developer,
      headers: { Range: "bytes=0-127" },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get("content-range"), `bytes 0-127/${v2Buf.length}`);
    assert.equal(rangeRes.body.equals(v2Buf.subarray(0, 128)), true);

    const fullRes = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.developer,
    });
    assert.equal(fullRes.status, 200);
    const etag = fullRes.headers.get("etag") ?? "";
    assert.ok(etag.length > 0);

    const condRes = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.developer,
      headers: { "If-None-Match": etag },
    });
    if (condRes.status === 304) {
      assert.equal(condRes.body.length, 0);
    } else {
      assert.equal(condRes.status, 200);
      assert.equal(condRes.headers.get("etag"), etag);
    }

    const histV1 = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content?version=1`, {
      actor: actors.developer,
    });
    assert.equal(histV1.status, 200);
    assert.equal(histV1.headers.get("x-content-sha256"), v1Sha);
    assert.equal(histV1.body.toString("utf8"), v1Text512);

    const histCommit = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content?commit=${oid1}`, {
      actor: actors.developer,
    });
    assert.equal(histCommit.status, 200);
    assert.equal(histCommit.headers.get("x-content-sha256"), v1Sha);
    assert.equal(histCommit.body.toString("utf8"), v1Text512);

    for (const visibleUrl of [
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&q=${encodeURIComponent(suffix)}`,
      `/api/files?level=workspace&workspaceId=ws-fleet-ops&q=${encodeURIComponent(suffix)}`,
      `/api/files?level=company&q=${encodeURIComponent(suffix)}`,
    ]) {
      const res = await requestJson<FilesListResponse>(srv.baseUrl, visibleUrl, {
        actor: actors.developer,
      });
      assert.equal(res.status, 200, res.rawText);
      assert.ok(res.data?.files.some((f) => f.id === fileId), `Expected file in ${visibleUrl}`);
    }

    const otherWs = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=workspace&workspaceId=ws-emea-ops&q=${encodeURIComponent(suffix)}`,
      { actor: actors.developer }
    );
    assert.equal(otherWs.status, 200, otherWs.rawText);
    assert.ok(otherWs.data);
    assert.equal(otherWs.data.files.some((f) => f.id === fileId), false);
  });

  it("[T3-15] signedFounder (omitted x-company-id) x Identity Switcher & Channel Governance (try/finally) x Secondary Three-Level SSR", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const created = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: {
        actorId: actors.signedFounder.actorId,
        capbacToken: actors.signedFounder.capbacToken,
      },
      body: {
        name: `t3-default-tenant-${suffix}.txt`,
        content: `isolated-${suffix}`,
        category: "document",
        provider: "managed_cas_local",
        level: "company",
      },
    });
    assert.equal(created.status, 201, created.rawText);
    assert.ok(created.data);
    assert.equal(created.data.file.companyId, actors.signedTenant.companyId);

    const atlasList = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=company&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(atlasList.status, 200, atlasList.rawText);
    assert.ok(atlasList.data);
    assert.equal(atlasList.data.files.some((f) => f.id === created.data?.file.id), false);

    const idRes = await requestJson<{
      success?: boolean;
      actors: Array<{ actorId: string }>;
    }>(srv.baseUrl, "/api/tenants/company-atlas/identity");
    assert.equal(idRes.status, 200, idRes.rawText);
    assert.ok(idRes.data);
    const idSet = new Set(idRes.data.actors.map((a) => a.actorId));
    for (const expectedId of [
      actors.executive.actorId,
      actors.collaborator.actorId,
      actors.developer.actorId,
      actors.viewer.actorId,
      actors.agent.actorId,
    ]) {
      assert.ok(idSet.has(expectedId), `Missing identity switcher actor ${expectedId}`);
    }

    const viewerToggleDenied = await requestJson<ErrorJson>(
      srv.baseUrl,
      "/api/hierarchy/projects/proj-route-eu/channels",
      {
        method: "POST",
        actor: actors.viewer,
        body: { action: "toggle", channelSlug: "files", enabled: false },
      }
    );
    assert.equal(viewerToggleDenied.status, 403, viewerToggleDenied.rawText);
    assert.ok(viewerToggleDenied.data);
    assert.equal(viewerToggleDenied.data.success, false);

    const beforeChRes = await requestJson<{ success?: boolean; channels: ChannelDto[] }>(
      srv.baseUrl,
      "/api/hierarchy/projects/proj-route-eu/channels"
    );
    assert.equal(beforeChRes.status, 200, beforeChRes.rawText);
    assert.ok(beforeChRes.data);
    const originalChannels = beforeChRes.data.channels;
    const renamedChannels = originalChannels.map((c) =>
      c.slug === "files" ? { ...c, name: "Files & Telemetry" } : c
    );

    let primaryErr: unknown = null;
    try {
      const updateCh = await requestJson<{ success?: boolean; channels: ChannelDto[] }>(
        srv.baseUrl,
        "/api/hierarchy/projects/proj-route-eu/channels",
        {
          method: "POST",
          actor: actors.executive,
          body: { channels: renamedChannels },
        }
      );
      assert.equal(updateCh.status, 200, updateCh.rawText);
      assert.ok(updateCh.data);
      assert.equal(
        updateCh.data.channels.find((c) => c.slug === "files")?.name,
        "Files & Telemetry"
      );
    } catch (err) {
      primaryErr = err;
      throw err;
    } finally {
      const restoreCh = await requestJson<{ success?: boolean }>(
        srv.baseUrl,
        "/api/hierarchy/projects/proj-route-eu/channels",
        {
          method: "POST",
          actor: actors.executive,
          body: { channels: originalChannels },
        }
      );
      if (!primaryErr) {
        assert.equal(restoreCh.status, 200, restoreCh.rawText);
      }
    }

    for (const route of [
      "/files",
      "/workspaces/ws-emea-ops?tab=files",
      "/projects/route-eu?channel=files",
    ]) {
      const ssr = await requestRaw(srv.baseUrl, route, { actor: actors.executive });
      assertSsrPageHealthy(ssr.status, ssr.headers, ssr.body, route);
    }
  });
});
