import { startFileSubstrate } from "./_substrate";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  type EconaraTestServerHandle,
  getTestActors,
  readSSE,
  requestJson,
  requestRaw,
  sha256Hex,
  type SSEEvent,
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

interface FilesListResponse {
  success?: boolean;
  files: FileNodeDto[];
  folders: Array<{ id: string; name: string; path: string }>;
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

interface FolderDto {
  id: string;
  name: string;
  path: string;
  parentFolderId: string | null;
}

interface StorageSourceDto {
  id: string;
  name: string;
  provider: string;
  implementationStatus: "implemented" | "planned";
  status: string;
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

describe("Tier 4: Real-World Enterprise Application Scenarios", () => {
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

  it("[T4-01] Scenario 1: Freight Contract Onboarding, CAS Binary Upload (>= 1 MiB), Range Resume & Knowledge Graph Binding", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const filename = `freight-charter-${suffix}.pdf`;

    const header = Buffer.from("%PDF-1.7\n%EconaraCharter\n", "utf8");
    const footer = Buffer.from(`\n%%EOF-${suffix}\n`, "utf8");
    const totalLen = 1_048_576 + 137;
    const pdfBytes = Buffer.allocUnsafe(totalLen);
    header.copy(pdfBytes, 0);
    for (let i = header.length; i < totalLen - footer.length; i++) {
      pdfBytes[i] = (i * 29 + 7) & 0xff;
    }
    footer.copy(pdfBytes, totalLen - footer.length);
    const expectedSha = sha256Hex(pdfBytes);

    const uploadRes = await uploadMultipart<FileMutationResponse>(srv.baseUrl, "/api/files", {
      actor: actors.executive,
      fields: {
        name: filename,
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        category: "contract",
        provider: "managed_cas_local",
        expectedSha256: expectedSha,
      },
      files: [
        {
          fieldName: "file",
          filename,
          content: pdfBytes,
          contentType: "application/pdf",
        },
      ],
      timeoutMs: 60_000,
    });
    assert.equal(uploadRes.status, 201, uploadRes.rawText);
    assert.ok(uploadRes.data);
    assert.equal(uploadRes.data.success, true);
    const fileId = uploadRes.data.file.id;
    assert.equal(uploadRes.data.file.sizeBytes, pdfBytes.length);
    assert.equal(uploadRes.data.file.provider, "managed_cas_local");
    assert.equal(uploadRes.data.file.providerRef.objectHash, expectedSha);
    assert.equal(uploadRes.data.version?.contentSha256, expectedSha);

    const fullDl = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.executive,
      timeoutMs: 60_000,
    });
    assert.equal(fullDl.status, 200);
    assert.equal(fullDl.headers.get("x-content-sha256"), expectedSha);
    assert.equal(fullDl.headers.get("accept-ranges"), "bytes");
    assert.equal(sha256Hex(fullDl.body), expectedSha);
    assert.equal(fullDl.body.equals(pdfBytes), true);

    const r1 = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.executive,
      headers: { Range: "bytes=0-524287" },
      timeoutMs: 60_000,
    });
    assert.equal(r1.status, 206);
    assert.equal(r1.headers.get("content-range"), `bytes 0-524287/${pdfBytes.length}`);

    const r2 = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.executive,
      headers: { Range: `bytes=524288-${pdfBytes.length - 1}` },
      timeoutMs: 60_000,
    });
    assert.equal(r2.status, 206);
    assert.equal(
      r2.headers.get("content-range"),
      `bytes 524288-${pdfBytes.length - 1}/${pdfBytes.length}`
    );

    const resumed = Buffer.concat([r1.body, r2.body]);
    assert.equal(resumed.equals(pdfBytes), true);
    assert.equal(sha256Hex(resumed), expectedSha);

    const linkOntology = await requestJson(srv.baseUrl, `/api/files/${fileId}/links`, {
      method: "POST",
      actor: actors.executive,
      body: {
        targetType: "ontology_resource",
        targetId: "usd-escrow",
        relation: "GOVERNED_BY_ONTOLOGY",
        verifyTarget: true,
      },
    });
    assert.equal(linkOntology.status, 201, linkOntology.rawText);

    const linkCommitment = await requestJson(srv.baseUrl, `/api/files/${fileId}/links`, {
      method: "POST",
      actor: actors.executive,
      body: {
        targetType: "commitment",
        targetId: "boc-nordea-freight-001",
        relation: "EVIDENCES_COMMITMENT",
        verifyTarget: false,
        metadata: { contractRef: "boc-nordea-freight-001" },
      },
    });
    assert.equal(linkCommitment.status, 201, linkCommitment.rawText);

    const detailRes = await requestJson<FileDetailResponse>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      { actor: actors.executive }
    );
    assert.equal(detailRes.status, 200, detailRes.rawText);
    assert.ok(detailRes.data);
    assert.equal(
      detailRes.data.graphLinks.some(
        (l) => l.targetType === "ontology_resource" && l.targetId === "usd-escrow" && l.resolved?.exists === true
      ),
      true
    );
    assert.equal(
      detailRes.data.graphLinks.some(
        (l) => l.targetType === "commitment" && l.targetId === "boc-nordea-freight-001"
      ),
      true
    );

    for (const qUrl of [
      `/api/files?level=company&q=${encodeURIComponent(suffix)}`,
      `/api/files?level=workspace&workspaceId=ws-fleet-ops&q=${encodeURIComponent(suffix)}`,
    ]) {
      const listRes = await requestJson<FilesListResponse>(srv.baseUrl, qUrl, {
        actor: actors.executive,
      });
      assert.equal(listRes.status, 200, listRes.rawText);
      assert.ok(listRes.data?.files.some((f) => f.id === fileId), `Missing in ${qUrl}`);
    }

    const filesSsr = await requestRaw(srv.baseUrl, "/files", { actor: actors.executive, redirect: "manual" });
    const filesHtml = assertSsrPageHealthy(filesSsr.status, filesSsr.headers, filesSsr.body, "/files");
    assert.match(filesHtml, /\/_next\/static\/chunks\/app\/files\/page/);

    const wsSsr = await requestRaw(srv.baseUrl, "/workspaces/ws-fleet-ops?tab=files", { actor: actors.executive, redirect: "manual" });
    assertSsrPageHealthy(wsSsr.status, wsSsr.headers, wsSsr.body, "/workspaces/ws-fleet-ops?tab=files");
  });

  it("[T4-02] Scenario 2: Git-Backed Pricing Policy Editing vs. Immutable Production Deployment Isolation", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-t4-pricing-${suffix}`;
    const v1Code = `export const BASE_TARIFF = 1200;\nexport const SURGE_MULT = 1.0;\n`;
    const v2Code = `export const BASE_TARIFF = 1200;\nexport const SURGE_MULT = 1.35;\n`;
    const v1Sha = sha256Hex(v1Code);
    const v2Sha = sha256Hex(v2Code);

    const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.developer,
      body: {
        name: `freight-pricing-${suffix}.ts`,
        content: v1Code,
        mimeType: "text/typescript",
        category: "source_code",
        provider: "git_repo",
        repoId,
        branch: "main",
        repoPath: "src/pricing.ts",
        commitMessage: "feat: initial v1 tariff",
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
          name: `pricing-engine-${suffix}`,
          targetEnv: "production",
          sourceFileId: fileId,
          repoId,
          repoPath: "src/pricing.ts",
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
    assert.equal(dep1.pinnedCommitOid, oid1);
    assert.equal(dep1.pinnedContentSha256, v1Sha);
    assert.equal(dep1.pinnedVersion, 1);

    const editRes = await requestJson<FileMutationResponse>(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: v2Code,
        commitMessage: "feat: surge multiplier v2",
      },
    });
    assert.equal(editRes.status, 200, editRes.rawText);
    assert.ok(editRes.data);
    assert.equal(editRes.data.file.version, 2);
    const oid2 = editRes.data.file.providerRef.commitOid ?? "";
    assert.match(oid2, /^[0-9a-f]{40}$/);
    assert.notEqual(oid2, oid1);

    const depsBefore = await requestJson<{
      success?: boolean;
      deployments: DeploymentRecordDto[];
    }>(
      srv.baseUrl,
      `/api/deployments?projectId=proj-contract-settlement&targetEnv=production&name=${encodeURIComponent(`pricing-engine-${suffix}`)}`,
      { actor: actors.executive }
    );
    assert.equal(depsBefore.status, 200, depsBefore.rawText);
    assert.ok(depsBefore.data);
    const activeDep1 = depsBefore.data.deployments.find((d) => d.id === dep1.id);
    assert.ok(activeDep1);
    assert.equal(activeDep1.status, "active");
    assert.equal(activeDep1.pinnedCommitOid, oid1);
    assert.equal(activeDep1.pinnedContentSha256, v1Sha);
    assert.equal(activeDep1.pinnedVersion, 1);

    const histContent = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content?commit=${oid1}`, {
      actor: actors.developer,
    });
    assert.equal(histContent.status, 200);
    assert.equal(histContent.body.toString("utf8"), v1Code);

    const diffRes = await requestJson<{
      success?: boolean;
      versions: FileVersionDto[];
      diff?: { patch?: string };
      diffs?: Array<{ patch?: string }>;
    }>(srv.baseUrl, `/api/files/${fileId}/versions?fromCommit=${oid1}&toCommit=${oid2}`, {
      actor: actors.developer,
    });
    assert.equal(diffRes.status, 200, diffRes.rawText);
    assert.ok(diffRes.data);
    assert.ok(diffRes.data.versions.length >= 2);
    const patch = diffRes.data.diff?.patch ?? diffRes.data.diffs?.[0]?.patch ?? "";
    assert.ok(patch.includes("-export const SURGE_MULT = 1.0;"));
    assert.ok(patch.includes("+export const SURGE_MULT = 1.35;"));

    const dep2Res = await requestJson<{ success?: boolean; deployment: DeploymentRecordDto }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: `pricing-engine-${suffix}`,
          targetEnv: "production",
          sourceFileId: fileId,
          repoId,
          repoPath: "src/pricing.ts",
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
    assert.equal(dep2.pinnedVersion, 2);

    const depsAfter = await requestJson<{
      success?: boolean;
      deployments: DeploymentRecordDto[];
    }>(srv.baseUrl, "/api/deployments?projectId=proj-contract-settlement", {
      actor: actors.executive,
    });
    assert.equal(depsAfter.status, 200, depsAfter.rawText);
    assert.ok(depsAfter.data);
    assert.equal(depsAfter.data.deployments.find((d) => d.id === dep1.id)?.status, "superseded");
    assert.equal(depsAfter.data.deployments.find((d) => d.id === dep2.id)?.status, "active");
  });


  it("[T4-03] correlates scoped delegated artifacts with agent provenance and human audit", async (test) => {
    const { files, runtime, scope, target, owner, agent, issue, root } = await startFileSubstrate(test);
    const token = issue({ constraints: { stateFootprintScope: [`files/${scope.projectId}/`] } });
    assert.equal(token.delegationDepth, root.delegationDepth - 1);
    const actor = { ...agent, capbacToken: token, tokenChain: [root] };
    const file = await files.createFile({ scope, name: "dispatch-plan.json", content: '{"waypoints":18}',
      category: "artifact", isGeneratedOutput: true, generatedByCapability: "files:create", createdByActorType: "agent",
      ownerActorId: agent.actorId, actor });
    assert.equal(file.ownerActorId, agent.actorId);
    assert.equal(file.createdByActorType, "agent");
    assert.equal(file.generatedByCapability, "files:create");
    assert.equal(files.getVersionHistory(file.id, owner)[0].version, 1);
    for (const outside of [target, { level: "company" as const, companyId: scope.companyId }]) {
      await assert.rejects(files.createFile({ scope: outside, name: "out-of-scope.txt", content: "denied",
        ownerActorId: agent.actorId, actor }), /footprint/i);
    }
    const entry = files.listAudits(file.id, owner).find((candidate) => candidate.actorId === agent.actorId);
    assert.ok(entry?.ledgerSequence);
    assert.equal(runtime.ledger.getEntry(entry.ledgerSequence)?.payload.fileId, file.id);
    assert.equal(runtime.ledger.verifyIntegrity().isValid, true);
    assert.deepEqual(files.listFiles({ view: "generated_outputs", actor: owner }).map(({ id }) => id), [file.id]);

    const srv = getServer();
    const headers = { Authorization: `Bearer ${actors.agent.accessKey}`, "Content-Type": "application/octet-stream" };
    const outsideScope = await requestJson(srv.baseUrl, "/api/core/files?name=denied.txt", {
      method: "POST", headers, body: "Agency requires a scoped binding",
    });
    assert.equal(outsideScope.status, 403);
  });


  it("[T4-04] isolates a read share across projects and revokes it immediately", async (test) => {
    const { files, create, owner, viewer, target } = await startFileSubstrate(test);
    const file = await create("confidential.txt", "Confidential manifest");
    assert.throws(() => files.getFile(file.id, viewer), /active share grant|scope binding/i);
    const grant = files.shareFile({ fileId: file.id, granteeActorId: viewer.actorId,
      targetWorkspaceId: target.workspaceId, targetProjectId: "proj-review", permissions: ["read"],
      grantedByActorId: owner.actorId, actor: owner });
    assert.deepEqual(files.listFiles({ view: "shared_with_me", actor: viewer }).map(({ id }) => id), [file.id]);
    assert.equal(await new Response((await files.openContentStream(file.id, { actor: viewer })).stream).text(), "Confidential manifest");
    await assert.rejects(files.updateFile(file.id, { content: "unauthorized", actorId: viewer.actorId, actor: viewer, expectedVersion: 1 }), /viewer|denied/i);
    assert.throws(() => files.getFile(file.id, { actorId: viewer.actorId, companyId: "company-rival" }), /tenant/i);
    files.revokeShare(grant.id, owner.actorId, { actor: owner });
    assert.throws(() => files.getFile(file.id, viewer), /active share grant|scope binding/i);
    assert.deepEqual(files.listFiles({ view: "shared_with_me", actor: viewer }), []);
  });


  it("[T4-05] resolves concurrent human and agent edits before trash recovery", async (test) => {
    const { files, create, owner, agent, scope } = await startFileSubstrate(test);
    const file = await create();
    const workers = [owner, agent];
    const edits = await Promise.allSettled(workers.map((actor) =>
      files.updateFile(file.id, { actorId: actor.actorId, actor, expectedVersion: 1, content: actor.actorId }),
    ));
    const success = edits.filter((result) => result.status === "fulfilled");
    const conflicts = edits.filter((result) => result.status === "rejected");
    assert.equal(success.length, 1);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].reason.code, "ERR_FILE_CONFLICT");
    assert.equal(conflicts[0].reason.details.actualVersion, 2);
    const retriedBy = workers[edits.findIndex((result) => result.status === "rejected")];
    const merged = await files.updateFile(file.id, {
      actorId: retriedBy.actorId, actor: retriedBy, expectedVersion: 2, content: "Merged contents",
    });
    assert.equal(merged.version, 3);
    const deleted = files.deleteFile(file.id, owner.actorId, { actor: owner, expectedVersion: merged.version });
    assert.ok(deleted.deletedAt);
    assert.deepEqual(files.listFiles({ scope, view: "all", actor: owner }), []);
    assert.equal(files.listFiles({ scope, view: "trash", actor: owner })[0].id, file.id);
    files.restoreFile(file.id, owner.actorId, { actor: owner, expectedVersion: deleted.version });
    assert.equal(files.getVersionHistory(file.id, owner).length, 3);
    assert.equal(await new Response((await files.openContentStream(file.id, { actor: owner })).stream).text(), "Merged contents");
  });

  it("[T4-06] Scenario 6: External Storage Connector Registration (implemented vs planned), Nested Folders CRUD & Cross-Scope Copy", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const casSource = await requestJson<{ success?: boolean; source: StorageSourceDto }>(
      srv.baseUrl,
      "/api/files/sources",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `Fleet CAS ${suffix}`,
          provider: "managed_cas_local",
        },
      }
    );
    assert.equal(casSource.status, 201, casSource.rawText);
    assert.ok(casSource.data);
    assert.equal(casSource.data.source.implementationStatus, "implemented");

    const s3Source = await requestJson<{ success?: boolean; source: StorageSourceDto }>(
      srv.baseUrl,
      "/api/files/sources",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `Archive S3 ${suffix}`,
          provider: "s3_compatible",
          credentialRef: "env://ECONARA_S3_KEY",
          config: { bucket: "atlas-archive", region: "us-east-1" },
        },
      }
    );
    assert.equal(s3Source.status, 201, s3Source.rawText);
    assert.ok(s3Source.data);
    assert.equal(s3Source.data.source.implementationStatus, "planned");

    const extGitSource = await requestJson<{ success?: boolean; source: StorageSourceDto }>(
      srv.baseUrl,
      "/api/files/sources",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `GitHub Policies ${suffix}`,
          provider: "external_git",
          credentialRef: "env://ECONARA_GH_TOKEN",
          config: { remote: "https://github.com/atlas/policies.git", connectorKind: "github_remote" },
        },
      }
    );
    assert.equal(extGitSource.status, 201, extGitSource.rawText);
    assert.ok(extGitSource.data);
    assert.equal(extGitSource.data.source.implementationStatus, "planned");

    const listSources = await requestJson<{
      success?: boolean;
      sources: StorageSourceDto[];
      providerDescriptors: Array<{ provider: string; implementationStatus: string }>;
    }>(srv.baseUrl, "/api/files/sources", { actor: actors.executive });
    assert.equal(listSources.status, 200, listSources.rawText);
    assert.ok(listSources.data);
    const casDesc = listSources.data.providerDescriptors.find((d) => d.provider === "managed_cas_local");
    const gitDesc = listSources.data.providerDescriptors.find((d) => d.provider === "git_repo");
    const s3Desc = listSources.data.providerDescriptors.find((d) => d.provider === "s3_compatible");
    const extGitDesc = listSources.data.providerDescriptors.find((d) => d.provider === "external_git");
    assert.equal(casDesc?.implementationStatus, "implemented");
    assert.equal(gitDesc?.implementationStatus, "implemented");
    assert.equal(s3Desc?.implementationStatus, "planned");
    assert.equal(extGitDesc?.implementationStatus, "planned");
    assert.equal(listSources.rawText.includes("AKIA"), false);
    assert.equal(listSources.rawText.includes("ghp_"), false);

    for (const plannedProvider of ["s3_compatible", "external_git"]) {
      const writeBlocked = await requestJson<ErrorJson>(srv.baseUrl, "/api/files", {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `blocked-${plannedProvider}-${suffix}.bin`,
          content: "blocked",
          provider: plannedProvider,
          level: "company",
        },
      });
      assert.equal(writeBlocked.status, 501, writeBlocked.rawText);
      assert.ok(writeBlocked.data);
      assert.equal(writeBlocked.data.success, false);
      assert.equal(writeBlocked.data.code, "ERR_EXTERNAL_SOURCE_NOT_IMPLEMENTED");
    }

    const parentFolder = await requestJson<{ success?: boolean; folder: FolderDto }>(
      srv.baseUrl,
      "/api/files/folders",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `Logistics-${suffix}`,
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(parentFolder.status, 201, parentFolder.rawText);
    assert.ok(parentFolder.data);
    const parentId = parentFolder.data.folder.id;

    const childFolder = await requestJson<{ success?: boolean; folder: FolderDto }>(
      srv.baseUrl,
      "/api/files/folders",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `Q1-Tariffs-${suffix}`,
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          parentFolderId: parentId,
        },
      }
    );
    assert.equal(childFolder.status, 201, childFolder.rawText);
    assert.ok(childFolder.data);
    const childId = childFolder.data.folder.id;
    assert.equal(childFolder.data.folder.path, `/Logistics-${suffix}/Q1-Tariffs-${suffix}`);

    const renameFolder = await requestJson<{ success?: boolean; folder: FolderDto }>(
      srv.baseUrl,
      "/api/files/folders",
      {
        method: "PATCH",
        actor: actors.executive,
        body: {
          folderId: parentId,
          name: `Maritime-${suffix}`,
        },
      }
    );
    assert.equal(renameFolder.status, 200, renameFolder.rawText);
    assert.ok(renameFolder.data);
    assert.equal(renameFolder.data.folder.name, `Maritime-${suffix}`);

    const listFolders = await requestJson<{ success?: boolean; folders: FolderDto[] }>(
      srv.baseUrl,
      "/api/files/folders?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement",
      { actor: actors.executive }
    );
    assert.equal(listFolders.status, 200, listFolders.rawText);
    assert.ok(listFolders.data);
    const updatedChild = listFolders.data.folders.find((f) => f.id === childId);
    assert.ok(updatedChild);
    assert.equal(updatedChild.path, `/Maritime-${suffix}/Q1-Tariffs-${suffix}`);

    const payload = JSON.stringify({ tariff: "EU-Q1", suffix });
    const srcSha = sha256Hex(payload);
    const srcFile = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        name: `src-tariff-${suffix}.json`,
        content: payload,
        mimeType: "application/json",
        category: "dataset",
        provider: "managed_cas_local",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        parentFolderId: childId,
      },
    });
    assert.equal(srcFile.status, 201, srcFile.rawText);
    assert.ok(srcFile.data);
    const srcFileId = srcFile.data.file.id;

    const copied = await requestJson<FileMutationResponse>(
      srv.baseUrl,
      `/api/files/${srcFileId}/copy`,
      {
        method: "POST",
        actor: actors.executive,
        body: {
          targetScope: {
            level: "project",
            companyId: "company-atlas",
            workspaceId: "ws-emea-ops",
            projectId: "proj-route-eu",
          },
          newName: `eu-tariff-copy-${suffix}.json`,
        },
      }
    );
    assert.equal(copied.status, 201, copied.rawText);
    assert.ok(copied.data);
    assert.notEqual(copied.data.file.id, srcFileId);
    assert.equal(copied.data.file.scope.workspaceId, "ws-emea-ops");
    assert.equal(copied.data.file.scope.projectId, "proj-route-eu");

    const copiedDl = await requestRaw(srv.baseUrl, `/api/files/${copied.data.file.id}/content`, {
      actor: actors.executive,
    });
    assert.equal(copiedDl.status, 200);
    assert.equal(sha256Hex(copiedDl.body), srcSha);
  });

  it("[T4-07] Scenario 7: Three-Level Cockpit SSR & API Continuity (/files, /workspaces/ws-fleet-ops?tab=files, /projects/contract-settlement?channel=files) + Real-Time SSE Correlation", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    let sseErr: unknown = null;
    const ssePromise = readSSE(srv.baseUrl, "/api/runtime/stream", {
      actor: actors.executive,
      timeoutMs: 5_000,
      maxEvents: 40,
      stopPredicate: (evt) =>
        evt.event === "ledger_block" && JSON.stringify(evt.data).includes(suffix),
    });
    const sseSettled = ssePromise.catch((err: unknown) => {
      sseErr = err;
      return [] as SSEEvent[];
    });

    let createdFile: FileNodeDto;
    try {
      await new Promise((r) => setTimeout(r, 150));

      const createRes = await requestJson<FileMutationResponse>(srv.baseUrl, "/api/files", {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `cockpit-continuity-${suffix}.json`,
          content: JSON.stringify({ cockpit: suffix }),
          mimeType: "application/json",
          category: "telemetry",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      });
      assert.equal(createRes.status, 201, createRes.rawText);
      assert.ok(createRes.data);
      createdFile = createRes.data.file;

      const events = await ssePromise;
      assert.equal(sseErr, null);
      assert.equal(
        events.some(
          (e) =>
            e.event === "connected" &&
            (e.data as { companyId?: string } | null)?.companyId === "company-atlas"
        ),
        true,
        "Expected connected SSE event for company-atlas"
      );
      assert.equal(
        events.some(
          (e) => e.event === "ledger_block" && JSON.stringify(e.data).includes(createdFile.id)
        ),
        true,
        `Expected ledger_block SSE event referencing fileId ${createdFile.id}`
      );
    } finally {
      await sseSettled;
    }

    const levelUrls = [
      `/api/files?level=company&q=${encodeURIComponent(suffix)}`,
      `/api/files?level=workspace&workspaceId=ws-fleet-ops&q=${encodeURIComponent(suffix)}`,
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&q=${encodeURIComponent(suffix)}`,
    ];
    for (const url of levelUrls) {
      const res = await requestJson<FilesListResponse>(srv.baseUrl, url, {
        actor: actors.executive,
      });
      assert.equal(res.status, 200, res.rawText);
      assert.ok(res.data);
      const match = res.data.files.find((f) => f.id === createdFile.id);
      assert.ok(match, `Expected ${createdFile.id} in ${url}`);
      assert.equal(match.ownerActorId, createdFile.ownerActorId);
      assert.deepEqual(match.scope, createdFile.scope);
      assert.equal(match.version, createdFile.version);
    }

    const isolatedEmea = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=workspace&workspaceId=ws-emea-ops&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(isolatedEmea.status, 200, isolatedEmea.rawText);
    assert.ok(isolatedEmea.data);
    assert.equal(isolatedEmea.data.files.length, 0);

    const chRes = await requestJson<{
      success?: boolean;
      channels: Array<{ slug: string; enabled: boolean }>;
    }>(srv.baseUrl, "/api/hierarchy/projects/proj-contract-settlement/channels", { actor: actors.executive });
    assert.equal(chRes.status, 200, chRes.rawText);
    assert.ok(chRes.data);
    assert.equal(
      chRes.data.channels.some((c) => c.slug === "files" && c.enabled === true),
      true
    );

    const filesSsr = await requestRaw(srv.baseUrl, "/files", { actor: actors.executive });
    const filesHtml = assertSsrPageHealthy(filesSsr.status, filesSsr.headers, filesSsr.body, "/files");
    assert.match(filesHtml, /\/_next\/static\/chunks\/app\/files\/page/);

    const cssMatch = filesHtml.match(/href="(\/_next\/static\/css\/[^"]+)"/);
    assert.ok(cssMatch && cssMatch[1], "Expected /_next/static/css/*.css link in /files HTML");
    const cssRes = await requestRaw(srv.baseUrl, cssMatch[1].replace(/&amp;/g, "&"));
    assert.equal(cssRes.status, 200);
    const cssText = cssRes.body.toString("utf8");
    assert.ok(
      cssText.includes("--accent") || cssText.includes("--border") || cssText.includes("--bg-"),
      "Expected Econara design tokens in compiled CSS"
    );

    const jsMatch = filesHtml.match(/src="(\/_next\/static\/chunks\/[^"]+)"/);
    assert.ok(jsMatch && jsMatch[1], "Expected /_next/static/chunks/*.js script in /files HTML");
    const jsRes = await requestRaw(srv.baseUrl, jsMatch[1].replace(/&amp;/g, "&"));
    assert.equal(jsRes.status, 200);
    assert.ok(jsRes.body.length > 0);

    const wsSsr = await requestRaw(srv.baseUrl, "/workspaces/ws-fleet-ops?tab=files", {
      actor: actors.executive,
    });
    assertSsrPageHealthy(wsSsr.status, wsSsr.headers, wsSsr.body, "/workspaces/ws-fleet-ops?tab=files");

    const projSsr = await requestRaw(srv.baseUrl, "/projects/contract-settlement?channel=files", {
      actor: actors.executive,
    });
    assertSsrPageHealthy(
      projSsr.status,
      projSsr.headers,
      projSsr.body,
      "/projects/contract-settlement?channel=files"
    );
  });
});
