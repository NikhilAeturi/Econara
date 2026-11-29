import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { FileAccessDeniedError, FileTenantIsolationError } from "../../../src/lib/files/errors";
import { startFileSubstrate } from "./_substrate";
import {
  type EconaraTestServerHandle,
  getTestActors,
  readSSE,
  requestJson,
  requestRaw,
  sha256Hex,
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

interface CoreFileList {
  fileList: Array<{ id: string; name: string }>;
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

  it("[T3-01] serves an operator-uploaded company file with range and conditional headers", async () => {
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

  it("[T3-02] filters, moves, renames, and copies workspace files through the compatibility API", async () => {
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

  it("[T3-03] grants and revokes cross-workspace CAS file reads in the compatibility substrate", async (t) => {
    const { files, owner, viewer, scope, target } = await startFileSubstrate(t);
    const content = `shared-evidence-${randomUUID()}`;
    const file = await files.createFile({ scope, name: "project-evidence.txt", content, ownerActorId: owner.actorId, actor: owner });
    const sharedList = () => files.listFiles({ scope: target, view: "shared_with_me", actor: viewer });

    await assert.rejects(() => files.openContentStream(file.id, { actor: viewer }), FileAccessDeniedError);
    assert.deepEqual(sharedList(), []);
    const grant = files.shareFile({
      fileId: file.id, granteeActorId: viewer.actorId, grantedByActorId: owner.actorId,
      targetWorkspaceId: target.workspaceId, permissions: ["read"], actor: owner,
    });
    assert.deepEqual(sharedList().map(({ id }) => id), [file.id]);
    const opened = await files.openContentStream(file.id, { actor: viewer });
    assert.equal(sha256Hex(Buffer.from(await new Response(opened.stream).arrayBuffer())), sha256Hex(content));
    await assert.rejects(() => files.updateFile(file.id, {
      actor: viewer, actorId: viewer.actorId, expectedVersion: 1, content: "unauthorized change",
    }), FileAccessDeniedError);

    assert.ok(files.listFiles({ view: "workspaces_tree", actor: owner }).some(({ id }) => id === file.id));
    files.revokeShare(grant.id, owner.actorId, { actor: owner });
    await assert.rejects(() => files.openContentStream(file.id, { actor: viewer }), FileAccessDeniedError);
    assert.deepEqual(sharedList(), []);
  });

  it("[T3-04] pins deployment versions across project Git branches and explicit promotion", async () => {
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

  it("[T3-05] promotes, rolls back, and graph-links an immutable workspace Git version", async () => {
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
      actor: actors.executive,
      body: {
        companyId: "company-atlas",
        action: "invoke",
        actionName: "deployments:promote",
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

  it("[T3-06] previews, diffs, and copies a company Git file across scopes", async () => {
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

  it("[T3-07] protects source registration and fails closed on planned provider writes at each scope", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const viewerDenied = await requestJson<ErrorJson>(srv.baseUrl, "/api/files/sources", {
      method: "POST",
      headers: { authorization: `Bearer ${actors.viewer.accessKey}` },
      body: {
        name: `Viewer S3 ${suffix}`,
        provider: "s3_compatible",
        credentialRef: "iam:arn:aws:iam::123456789012:role/ro",
      },
    });
    assert.equal(viewerDenied.status, 403, viewerDenied.rawText);
    assert.equal(typeof viewerDenied.data?.error, "string");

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

  it("[T3-08] records agent file provenance, generated outputs, and operator audit stream events", async (t) => {
    const { runtime, files, agent, scope, issue } = await startFileSubstrate(t);
    const tokenActor = { ...agent, capbacToken: issue({
      actionPattern: "files:*",
      constraints: { stateFootprintScope: [`files/${scope.projectId}/`] },
    }) };
    const artifact = await files.createFile({
      scope, name: "generated-artifact.json", content: '{"generated":true}', ownerActorId: agent.actorId,
      actor: tokenActor, createdByActorType: "agent", isGeneratedOutput: true, generatedByCapability: "files:create",
    });
    assert.equal(artifact.createdByActorType, "agent");
    assert.equal(artifact.isGeneratedOutput, true);
    assert.equal(artifact.generatedByCapability, "files:create");
    assert.equal(typeof artifact.provenance?.ledgerSequence, "number");
    assert.equal(files.listFiles({ scope, view: "generated_outputs", actor: tokenActor })[0]?.id, artifact.id);
    assert.equal(runtime.ledger.verifyIntegrity().isValid, true);

    const srv = getServer();
    const before = await requestJson<{ ledgerEntries: Array<{ sequence: number }> }>(
      srv.baseUrl, "/api/runtime?section=operations", { actor: actors.executive }
    );
    assert.equal(before.status, 200, before.rawText);
    const checkpoint = before.data?.ledgerEntries.at(-1)?.sequence;
    assert.equal(typeof checkpoint, "number");

    const name = `agent-evidence-${randomUUID()}.json`;
    const result = await requestJson<{ id: string }>(
      srv.baseUrl, `/api/core/files?workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&name=${name}`, {
        method: "POST",
        headers: { authorization: `Bearer ${actors.agent.accessKey}`, "content-type": "application/octet-stream" },
        body: Buffer.from('{"reported":true}'),
      }
    );
    assert.equal(result.status, 201, result.rawText);
    const id = result.data?.id;
    assert.ok(id);
    const info = await requestJson<FileDetailResponse>(srv.baseUrl, `/api/files/${id}`, { actor: actors.executive });
    assert.equal(info.status, 200, info.rawText);
    assert.equal(info.data?.file.ownerActorId, actors.agent.actorId);
    assert.equal(info.data?.file.createdByActorType, "agent");
    assert.equal(typeof info.data?.file.provenance?.ledgerSequence, "number");

    const isFileEvent = (event: { event: string; data: unknown }) =>
      event.event === "ledger_block" && JSON.stringify(event.data).includes(id);
    const events = await readSSE(srv.baseUrl, "/api/runtime/stream", {
      actor: actors.executive,
      lastEventId: checkpoint,
      timeoutMs: 4_000,
      stopPredicate: isFileEvent,
    });
    assert.equal(events[0]?.event, "connected");
    assert.ok(events.some(isFileEvent));
    const audit = await requestJson<{ integrity: { valid: boolean } }>(srv.baseUrl, "/api/runtime?section=operations", {
      actor: actors.executive,
    });
    assert.equal(audit.status, 200, audit.rawText);
    assert.equal(audit.data?.integrity.valid, true);
  });

  it("[T3-09] restricts a valid CapBAC grant to one workspace and enforces read-only attenuation", async (t) => {
    const { files, agent, target, issue } = await startFileSubstrate(t);
    const constraints = { stateFootprintScope: [`files/${target.workspaceId}/`] };
    const narrowed = { ...agent, capbacToken: issue({ constraints }) };
    const file = await files.createFile({
      scope: target, name: "allowed.txt", content: "workspace-specific", ownerActorId: agent.actorId, actor: narrowed,
    });

    for (const outside of [
      { ...target, workspaceId: "ws-denied" },
      { level: "company", companyId: agent.companyId } as const,
    ]) {
      await assert.rejects(() => files.createFile({
        scope: outside, name: "blocked.txt", content: "blocked", ownerActorId: agent.actorId, actor: narrowed,
      }), FileAccessDeniedError);
    }

    const reader = { ...agent, capbacToken: issue({ actionPattern: "files:read", constraints }) };
    const content = await files.openContentStream(file.id, { actor: reader });
    assert.equal(await new Response(content.stream).text(), "workspace-specific");
    await assert.rejects(() => files.updateFile(file.id, {
      actor: reader, actorId: agent.actorId, expectedVersion: 1, content: "write outside the grant",
    }), FileAccessDeniedError);
    assert.equal(files.getFile(file.id, reader).version, 1);
  });

  it("[T3-10] rejects expired and tampered CapBAC on Git files and preserves tenant boundaries", async (t) => {
    const { files, owner, agent, scope, issue } = await startFileSubstrate(t);
    const original = "export const approved = true;\n";
    const options = {
      scope, name: "policy.ts", content: original, category: "source_code", provider: "git_repo",
      repoId: "policy-repository", repoPath: "review/policy.ts", branch: "main", commitMessage: "Review baseline",
    } as const;
    const file = await files.createFile({ ...options, ownerActorId: owner.actorId, actor: owner });
    assert.match(file.providerRef.commitOid ?? "", /^[a-f0-9]{40}$/);

    const now = Date.now();
    const expired = issue({
      validFrom: new Date(now - 3_600_000).toISOString(),
      validUntil: new Date(now - 600_000).toISOString(),
    });
    for (const token of [expired, tamperToken(issue()).token]) {
      const auth = { ...agent, capbacToken: token };
      await assert.rejects(() => files.openContentStream(file.id, { actor: auth }), FileAccessDeniedError);
      await assert.rejects(() => files.updateFile(file.id, {
        actor: auth, actorId: agent.actorId, expectedVersion: 1, content: "rejected change",
      }), FileAccessDeniedError);
    }

    const foreign = { actorId: "actor:files:rival", companyId: "company-rival" };
    assert.throws(() => files.getFile(file.id, foreign), FileTenantIsolationError);
    await assert.rejects(() => files.openContentStream(file.id, { actor: foreign }), FileTenantIsolationError);
    assert.throws(() => files.listFiles({ actor: foreign }), FileTenantIsolationError);
    const allowed = { ...agent, capbacToken: issue() };
    const content = await files.openContentStream(file.id, { actor: allowed });
    assert.equal(await new Response(content.stream).text(), original);
    assert.equal(files.getFile(file.id, allowed).version, 1);
  });

  it("[T3-11] preserves typed graph links through a concurrent OCC edit and retry", async () => {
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
    }>(srv.baseUrl, "/api/runtime?section=operations", { actor: actors.executive });
    assert.equal(opsRes.status, 200, opsRes.rawText);
    assert.ok(opsRes.data && opsRes.data.ledgerEntries.length >= 1);
    const seq = opsRes.data.ledgerEntries[0].sequence;

    const linkSpecs = [
      { targetType: "ontology_resource", targetId: "usd-escrow", relation: "GOVERNED_BY_ONTOLOGY", verifyTarget: true },
      { targetType: "capability", targetId: "files:update", relation: "GENERATED_BY_CAPABILITY", verifyTarget: true },
      { targetType: "ledger_entry", targetId: String(seq), relation: "RECORDED_IN_LEDGER", verifyTarget: true },
      { targetType: "ontology_unit", targetId: "USD", relation: "GOVERNED_BY_ONTOLOGY", verifyTarget: true },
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

  it("[T3-12] restores and copies a file with first-party capability, operation, and ledger links", async () => {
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

    const edit = await requestJson<{ record?: { id: string; state: string; output?: { file: FileNodeDto } } }>(
      srv.baseUrl, "/api/runtime", {
        method: "POST",
        actor: actors.executive,
        body: {
          action: "invoke", actionName: "files:update",
          input: { fileId, expectedVersion: 1, content: `v2-${suffix}` },
        },
      }
    );
    assert.equal(edit.status, 200, edit.rawText);
    const record = edit.data?.record;
    assert.ok(record?.id, edit.rawText);
    assert.equal(record?.output?.file.version, 2, edit.rawText);

    const operations = await requestJson<{ ledgerEntries: Array<{ sequence: number }> }>(
      srv.baseUrl, "/api/runtime?section=operations", { actor: actors.executive }
    );
    assert.equal(operations.status, 200, operations.rawText);
    const versionAnchor = operations.data?.ledgerEntries.at(-1)?.sequence;
    assert.equal(typeof versionAnchor, "number");

    for (const spec of [
      { targetType: "capability", targetId: "files:update", relation: "GENERATED_BY_CAPABILITY", verifyTarget: true },
      { targetType: "operation", targetId: record.id, relation: "BELONGS_TO_WORKFLOW", verifyTarget: true },
      { targetType: "ledger_entry", targetId: String(versionAnchor), relation: "RECORDED_IN_LEDGER", verifyTarget: true },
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

  it("[T3-15] resolves named tenant context, governs project channels, and serves scoped routes", async () => {
    const srv = getServer();
    const founder = { authorization: `Bearer ${actors.signedFounder.accessKey}` };
    const executive = { authorization: `Bearer ${actors.executive.accessKey}` };
    const viewer = { authorization: `Bearer ${actors.viewer.accessKey}` };
    const name = `default-tenant-${randomUUID()}.txt`;

    const created = await requestJson<{ id: string }>(srv.baseUrl, `/api/core/files?name=${name}`, {
      method: "POST",
      headers: { ...founder, "content-type": "application/octet-stream" },
      body: Buffer.from("Isolated company file"),
    });
    assert.equal(created.status, 201, created.rawText);
    const id = created.data?.id;
    assert.ok(id);

    const ownList = await requestJson<CoreFileList>(srv.baseUrl, "/api/core/files", { headers: founder });
    const atlasList = await requestJson<CoreFileList>(srv.baseUrl, "/api/core/files", { headers: executive });
    assert.equal(ownList.status, 200, ownList.rawText);
    assert.equal(atlasList.status, 200, atlasList.rawText);
    assert.ok(ownList.data?.fileList.some((file) => file.id === id && file.name === name));
    assert.ok(atlasList.data);
    assert.equal(atlasList.data.fileList.some((file) => file.id === id), false);

    const identity = await requestJson<{ actor: { actorId: string; companyId: string } }>(srv.baseUrl, "/api/session", { headers: founder });
    assert.equal(identity.status, 200, identity.rawText);
    assert.equal(identity.data?.actor.actorId, actors.signedFounder.actorId);
    assert.equal(identity.data?.actor.companyId, actors.signedTenant.companyId);

    const viewerToggleDenied = await requestJson<ErrorJson>(
      srv.baseUrl,
      "/api/hierarchy/projects/proj-route-eu/channels",
      {
        method: "POST",
        headers: viewer,
        body: { action: "toggle", channelSlug: "files", enabled: false },
      }
    );
    assert.equal(viewerToggleDenied.status, 403, viewerToggleDenied.rawText);
    assert.equal(typeof viewerToggleDenied.data?.error, "string");

    const beforeChRes = await requestJson<{ success?: boolean; channels: ChannelDto[] }>(
      srv.baseUrl,
      "/api/hierarchy/projects/proj-route-eu/channels",
      { headers: executive }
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
          headers: executive,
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
          headers: executive,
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
      const ssr = await requestRaw(srv.baseUrl, route, { headers: executive, redirect: "manual" });
      assertSsrPageHealthy(ssr.status, ssr.headers, ssr.body, route);
    }
  });
});
