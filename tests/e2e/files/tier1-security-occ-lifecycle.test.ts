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
  startEconaraTestServer,
  stopEconaraTestServer,
  type TestActorsBundle,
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
  category: string;
  provider: string;
  version: number;
  deletedAt: string | null;
  provenance?: {
    capabilityName?: string;
    operationId?: string;
    ledgerSequence?: number;
  };
}

interface FolderDto {
  id: string;
  name: string;
  path: string;
  parentFolderId: string | null;
}

describe("Tier 1 (F7-F9): CapBAC Security, State Footprint OCC & File Lifecycle", () => {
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

  // =========================================================================
  // F7: Multi-Tenant & CapBAC File Security
  // =========================================================================

  it("[F7-T1-01] authenticates signedFounder and signedAgent via Ed25519 x-capbac-token for create, read, and edit", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const founderFileRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.signedFounder,
        body: {
          name: `founder-doc-${suffix}.txt`,
          content: `founder-content-${suffix}`,
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: actors.signedTenant.workspaceId,
          projectId: actors.signedTenant.projectId,
        },
      }
    );
    assert.equal(founderFileRes.status, 201, founderFileRes.rawText);
    assert.ok(founderFileRes.data);

    const agentFileRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.signedAgent,
        body: {
          name: `agent-doc-${suffix}.txt`,
          content: `agent-v1-${suffix}`,
          category: "artifact",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: actors.signedTenant.workspaceId,
          projectId: actors.signedTenant.projectId,
          isGeneratedOutput: true,
        },
      }
    );
    assert.equal(agentFileRes.status, 201, agentFileRes.rawText);
    assert.ok(agentFileRes.data);
    const agentFileId = agentFileRes.data.file.id;

    const editRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${agentFileId}`,
      {
        method: "PATCH",
        actor: actors.signedAgent,
        body: { action: "edit", expectedVersion: 1, content: `agent-v2-${suffix}` },
      }
    );
    assert.equal(editRes.status, 200, editRes.rawText);
    assert.ok(editRes.data);
    assert.equal(editRes.data.file.version, 2);

    const readRes = await requestRaw(srv.baseUrl, `/api/files/${agentFileId}/content`, {
      actor: actors.signedAgent,
    });
    assert.equal(readRes.status, 200);
    assert.equal(readRes.body.toString("utf8"), `agent-v2-${suffix}`);
  });

  it("[F7-T1-02] verifies attenuated read-only CapBAC child token allows GET /api/files and /content", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const payload = `attenuated-read-${suffix}`;

    const created = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.signedFounder,
        body: {
          name: `ro-target-${suffix}.txt`,
          content: payload,
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: actors.signedTenant.workspaceId,
          projectId: actors.signedTenant.projectId,
        },
      }
    );
    assert.equal(created.status, 201, created.rawText);
    assert.ok(created.data);
    const fileId = created.data.file.id;

    const readOnlyToken = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      {
        actionPattern: "files:read",
        constraints: { stateFootprintScope: ["files/"] },
      }
    );

    const readOnlyActor = {
      actorId: actors.signedAgent.actorId,
      companyId: actors.signedTenant.companyId,
      capbacToken: encodeCapBACToken(readOnlyToken),
    };

    const listRes = await requestJson<{ success?: boolean; files: FileNodeDto[] }>(
      srv.baseUrl,
      `/api/files?level=project&workspaceId=${encodeURIComponent(actors.signedTenant.workspaceId)}&projectId=${encodeURIComponent(actors.signedTenant.projectId)}`,
      { actor: readOnlyActor }
    );
    assert.equal(listRes.status, 200, listRes.rawText);
    assert.ok(listRes.data);
    assert.ok(listRes.data.files.some((f) => f.id === fileId));

    const contentRes = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: readOnlyActor,
    });
    assert.equal(contentRes.status, 200);
    assert.equal(contentRes.body.toString("utf8"), payload);
  });

  it("[F7-T1-03] accepts raw JSON string in x-capbac-token header as well as base64url", async () => {
    const srv = getServer();
    assert.ok(actors.signedAgent.tokenObject, "Expected signedAgent tokenObject");
    const rawJsonToken = JSON.stringify(actors.signedAgent.tokenObject);

    const res = await requestJson<{ success?: boolean; files: FileNodeDto[] }>(
      srv.baseUrl,
      "/api/files?level=company",
      {
        actor: {
          actorId: actors.signedAgent.actorId,
          companyId: actors.signedTenant.companyId,
          capbacToken: rawJsonToken,
        },
      }
    );
    assert.equal(res.status, 200, res.rawText);
    assert.ok(res.data);
    assert.ok(Array.isArray(res.data.files));
  });

  it("[F7-T1-04] shares a file cross-project to viewer and surfaces it in shared_with_me and content download", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const secretText = `cross-project-shared-${suffix}`;

    const createRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `shared-${suffix}.txt`,
          content: secretText,
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;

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

    const sharedList = await requestJson<{ success?: boolean; files: FileNodeDto[] }>(
      srv.baseUrl,
      "/api/files?view=shared_with_me",
      { actor: actors.viewer }
    );
    assert.equal(sharedList.status, 200, sharedList.rawText);
    assert.ok(sharedList.data);
    assert.ok(sharedList.data.files.some((f) => f.id === fileId));

    const dlRes = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.viewer,
    });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.body.toString("utf8"), secretText);
  });

  it("[F7-T1-05] instantly revokes FileShareGrant so viewer's immediate next read returns 403", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const createRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `revoke-${suffix}.txt`,
          content: `revoke-body-${suffix}`,
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;

    const shareRes = await requestJson<{
      success?: boolean;
      share?: { id: string };
      grant?: { id: string };
    }>(srv.baseUrl, `/api/files/${fileId}/shares`, {
      method: "POST",
      actor: actors.collaborator,
      body: {
        granteeActorId: actors.viewer.actorId,
        permissions: ["read"],
      },
    });
    assert.equal(shareRes.status, 201, shareRes.rawText);
    assert.ok(shareRes.data);
    const shareId = shareRes.data.share?.id ?? shareRes.data.grant?.id;
    assert.ok(shareId, `Expected shareId in ${shareRes.rawText}`);

    const readOk = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.viewer,
    });
    assert.equal(readOk.status, 200);

    const revokeRes = await requestJson<{ success?: boolean }>(
      srv.baseUrl,
      `/api/files/${fileId}/shares?shareId=${encodeURIComponent(shareId)}`,
      { method: "DELETE", actor: actors.collaborator }
    );
    assert.equal(revokeRes.status, 200, revokeRes.rawText);

    const readDenied = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.viewer,
    });
    assert.equal(readDenied.status, 403, `Expected 403 after revocation, got ${readDenied.status}`);
  });

  // =========================================================================
  // F8: State Footprint OCC & 5W1H File Capabilities
  // =========================================================================

  it("[F8-T1-01] advances monotonic OCC version and ETag across sequential PATCH updates", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const createRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `occ-seq-${suffix}.txt`,
          content: "v1",
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;
    assert.equal(createRes.data.file.version, 1);

    const p2 = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "edit", expectedVersion: 1, content: "v2" },
      }
    );
    assert.equal(p2.status, 200, p2.rawText);
    assert.ok(p2.data);
    assert.equal(p2.data.file.version, 2);

    const p3 = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "edit", expectedVersion: 2, content: "v3" },
      }
    );
    assert.equal(p3.status, 200, p3.rawText);
    assert.ok(p3.data);
    assert.equal(p3.data.file.version, 3);

    const dl = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.collaborator,
    });
    assert.equal(dl.status, 200);
    assert.ok(dl.headers.get("etag"), "Expected updated ETag");
  });

  it("[F8-T1-02] exposes registered 5W1H file and deployment capabilities in runtime capability registry", async () => {
    const srv = getServer();
    const res = await requestJson<{
      success?: boolean;
      capabilities: Array<{ rawName?: string; id?: string; actionName?: string; name?: string }>;
    }>(srv.baseUrl, "/api/runtime?section=capabilities");

    assert.equal(res.status, 200, res.rawText);
    assert.ok(res.data);
    assert.ok(Array.isArray(res.data.capabilities), `Expected capabilities array, got: ${res.rawText}`);
    const capNames = res.data.capabilities
      .map((c) => c.rawName ?? c.id ?? c.actionName ?? c.name ?? "")
      .filter(Boolean);
    assert.ok(
      capNames.some((n) => n.startsWith("files:")),
      `Expected files:* 5W1H capability in registry, got: ${capNames.join(", ")}`
    );
    assert.ok(
      capNames.includes("deployments:promote"),
      `Expected deployments:promote capability in registry, got: ${capNames.join(", ")}`
    );
  });

  it("[F8-T1-03] detects stale OCC write with 409 Conflict and completes clean retry after re-fetch", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const createRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `occ-race-${suffix}.txt`,
          content: "initial",
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;

    // Writer A succeeds with expectedVersion: 1
    const writerA = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "edit", expectedVersion: 1, content: "writer-a" },
      }
    );
    assert.equal(writerA.status, 200, writerA.rawText);

    // Writer B (stale expectedVersion: 1) collides with 409
    const writerBStale = await requestJson<{ success?: boolean; code?: string }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      {
        method: "PATCH",
        actor: actors.agent,
        body: { action: "edit", expectedVersion: 1, content: "writer-b" },
      }
    );
    assert.equal(writerBStale.status, 409, writerBStale.rawText);

    // Writer B re-reads current version and retries
    const fresh = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      { actor: actors.agent }
    );
    assert.equal(fresh.status, 200, fresh.rawText);
    assert.ok(fresh.data);
    assert.equal(fresh.data.file.version, 2);

    const writerBRetry = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      {
        method: "PATCH",
        actor: actors.agent,
        body: { action: "edit", expectedVersion: fresh.data.file.version, content: "writer-b-merged" },
      }
    );
    assert.equal(writerBRetry.status, 200, writerBRetry.rawText);
    assert.ok(writerBRetry.data);
    assert.equal(writerBRetry.data.file.version, 3);
  });

  it("[F8-T1-04] emits real-time SSE runtime events on GET /api/runtime/stream when files are created and edited", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const ssePromise = readSSE(srv.baseUrl, "/api/runtime/stream", {
      timeoutMs: 4_000,
      maxEvents: 25,
      stopPredicate: (evt) =>
        evt.event === "ledger_block" && JSON.stringify(evt.data).includes(suffix),
    });

    try {
      // Small delay so stream subscription attaches cleanly before mutation
      await new Promise((r) => setTimeout(r, 150));

      const createRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
        srv.baseUrl,
        "/api/files",
        {
          method: "POST",
          actor: actors.executive,
          body: {
            name: `sse-file-${suffix}.txt`,
            content: `sse-payload-${suffix}`,
            category: "telemetry",
            provider: "managed_cas_local",
            level: "company",
          },
        }
      );
      assert.equal(createRes.status, 201, createRes.rawText);

      const events = await ssePromise;
      assert.ok(events.some((e) => e.event === "connected"), "Expected connected SSE frame");
      assert.ok(
        events.some((e) => e.event === "ledger_block" || e.event.includes("file")),
        `Expected ledger_block or file SSE event after file mutation, got: ${events.map((e) => e.event).join(", ")}`
      );
    } finally {
      await ssePromise.catch(() => {});
    }
  });

  it("[F8-T1-05] attaches provenance ledgerSequence on mutations while maintaining valid ledger chain", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const createRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.agent,
        body: {
          name: `prov-${suffix}.json`,
          content: JSON.stringify({ provenance: suffix }),
          category: "artifact",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          isGeneratedOutput: true,
          generatedByCapability: "route_optimization_dispatch",
        },
      }
    );
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    assert.ok(
      createRes.data.file.provenance &&
        typeof createRes.data.file.provenance.ledgerSequence === "number",
      `Expected numeric provenance.ledgerSequence, got: ${createRes.rawText}`
    );

    const opsRes = await requestJson<{
      success: boolean;
      integrity: { valid: boolean };
    }>(srv.baseUrl, "/api/runtime?section=operations");
    assert.equal(opsRes.status, 200);
    assert.ok(opsRes.data);
    assert.equal(opsRes.data.integrity.valid, true);
  });

  // =========================================================================
  // F9: File Lifecycle & Organizational Queries
  // =========================================================================

  it("[F9-T1-01] creates nested custom folders, lists them, and renames parent folder updating normalized paths", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const parentRes = await requestJson<{ success?: boolean; folder: FolderDto }>(
      srv.baseUrl,
      "/api/files/folders",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `Contracts-${suffix}`,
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
          name: `FY2026-${suffix}`,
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

    const renameRes = await requestJson<{ success?: boolean; folder: FolderDto }>(
      srv.baseUrl,
      "/api/files/folders",
      {
        method: "PATCH",
        actor: actors.collaborator,
        body: {
          folderId: parentId,
          name: `Agreements-${suffix}`,
        },
      }
    );
    assert.equal(renameRes.status, 200, renameRes.rawText);
    assert.ok(renameRes.data);
    assert.equal(renameRes.data.folder.name, `Agreements-${suffix}`);

    const listRes = await requestJson<{ success?: boolean; folders: FolderDto[] }>(
      srv.baseUrl,
      "/api/files/folders?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement",
      { actor: actors.collaborator }
    );
    assert.equal(listRes.status, 200, listRes.rawText);
    assert.ok(listRes.data);
    const updatedChild = listRes.data.folders.find((f) => f.id === childId);
    assert.ok(updatedChild, "Expected child folder in list");
    assert.ok(
      updatedChild.path.includes(`Agreements-${suffix}`),
      `Expected child path to reflect renamed parent, got ${updatedChild.path}`
    );
  });

  it("[F9-T1-02] renames and moves a file into a custom folder while preserving content SHA-256", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const content = `move-rename-content-${suffix}`;
    const expectedSha = sha256Hex(content);

    const folderRes = await requestJson<{ success?: boolean; folder: FolderDto }>(
      srv.baseUrl,
      "/api/files/folders",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `Dest-${suffix}`,
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(folderRes.status, 201, folderRes.rawText);
    assert.ok(folderRes.data);
    const folderId = folderRes.data.folder.id;

    const fileRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `draft-${suffix}.txt`,
          content,
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(fileRes.status, 201, fileRes.rawText);
    assert.ok(fileRes.data);
    const fileId = fileRes.data.file.id;

    const renamed = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "rename", expectedVersion: 1, name: `final-${suffix}.txt` },
      }
    );
    assert.equal(renamed.status, 200, renamed.rawText);
    assert.ok(renamed.data);
    assert.equal(renamed.data.file.name, `final-${suffix}.txt`);
    assert.equal(renamed.data.file.version, 2);

    const moved = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "move", expectedVersion: 2, parentFolderId: folderId },
      }
    );
    assert.equal(moved.status, 200, moved.rawText);
    assert.ok(moved.data);
    assert.equal(moved.data.file.parentFolderId, folderId);
    assert.equal(moved.data.file.version, 3);
    assert.ok(moved.data.file.path.includes(`Dest-${suffix}`));

    const dl = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.collaborator,
    });
    assert.equal(dl.status, 200);
    assert.equal(sha256Hex(dl.body), expectedSha);
  });

  it("[F9-T1-03] copies a file across workspace/project scopes creating an independent file with identical SHA-256", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const content = `copy-payload-${suffix}`;
    const expectedSha = sha256Hex(content);

    const srcRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `source-${suffix}.txt`,
          content,
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(srcRes.status, 201, srcRes.rawText);
    assert.ok(srcRes.data);
    const srcId = srcRes.data.file.id;

    const copyRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${srcId}/copy`,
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
          newName: `copied-${suffix}.txt`,
        },
      }
    );
    assert.equal(copyRes.status, 201, copyRes.rawText);
    assert.ok(copyRes.data);
    const copied = copyRes.data.file;
    assert.notEqual(copied.id, srcId);
    assert.equal(copied.name, `copied-${suffix}.txt`);
    assert.equal(copied.scope.workspaceId, "ws-emea-ops");
    assert.equal(copied.scope.projectId, "proj-route-eu");

    const dlCopy = await requestRaw(srv.baseUrl, `/api/files/${copied.id}/content`, {
      actor: actors.executive,
    });
    assert.equal(dlCopy.status, 200);
    assert.equal(sha256Hex(dlCopy.body), expectedSha);
  });

  it("[F9-T1-04] soft-deletes to trash, restores with version history intact, and hard-deletes permanently", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const createRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `trash-cycle-${suffix}.txt`,
          content: `cycle-${suffix}`,
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(createRes.status, 201, createRes.rawText);
    assert.ok(createRes.data);
    const fileId = createRes.data.file.id;

    const softDel = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      { method: "DELETE", actor: actors.executive }
    );
    assert.equal(softDel.status, 200, softDel.rawText);
    assert.ok(softDel.data);
    assert.ok(softDel.data.file.deletedAt, "Expected deletedAt timestamp after soft delete");

    const allView = await requestJson<{ success?: boolean; files: FileNodeDto[] }>(
      srv.baseUrl,
      `/api/files?view=all&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(allView.status, 200);
    assert.ok(allView.data);
    assert.equal(allView.data.files.some((f) => f.id === fileId), false);

    const trashView = await requestJson<{ success?: boolean; files: FileNodeDto[] }>(
      srv.baseUrl,
      `/api/files?view=trash&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(trashView.status, 200);
    assert.ok(trashView.data);
    assert.ok(trashView.data.files.some((f) => f.id === fileId));

    const restoreRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      {
        method: "PATCH",
        actor: actors.executive,
        body: { action: "restore", expectedVersion: softDel.data.file.version },
      }
    );
    assert.equal(restoreRes.status, 200, restoreRes.rawText);
    assert.ok(restoreRes.data);
    assert.equal(restoreRes.data.file.deletedAt, null);

    // Soft-delete again then hard-delete permanently
    const softDel2 = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      { method: "DELETE", actor: actors.executive }
    );
    assert.equal(softDel2.status, 200);

    const hardDel = await requestJson<{ success?: boolean }>(
      srv.baseUrl,
      `/api/files/${fileId}?hard=true`,
      { method: "DELETE", actor: actors.executive }
    );
    assert.equal(hardDel.status, 200, hardDel.rawText);

    const afterHard = await requestJson<{ success?: boolean }>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      { actor: actors.executive }
    );
    assert.equal(afterHard.status, 404);
    assert.ok(afterHard.data, `Expected JSON 404 body after hard delete, got: ${afterHard.rawText}`);
    assert.equal(afterHard.data.success, false);
  });

  it("[F9-T1-05] queries organizational views, search q, category, and provider filters accurately", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const agentFile = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.agent,
        body: {
          name: `org-filter-${suffix}.json`,
          content: JSON.stringify({ org: suffix }),
          category: "dataset",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          isGeneratedOutput: true,
        },
      }
    );
    assert.equal(agentFile.status, 201, agentFile.rawText);
    assert.ok(agentFile.data);
    const fileId = agentFile.data.file.id;

    const genOut = await requestJson<{ success?: boolean; files: FileNodeDto[] }>(
      srv.baseUrl,
      `/api/files?view=generated_outputs&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(genOut.status, 200, genOut.rawText);
    assert.ok(genOut.data);
    assert.ok(genOut.data.files.some((f) => f.id === fileId));

    const filtered = await requestJson<{ success?: boolean; files: FileNodeDto[] }>(
      srv.baseUrl,
      `/api/files?view=workspaces_tree&category=dataset&provider=managed_cas_local&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(filtered.status, 200, filtered.rawText);
    assert.ok(filtered.data);
    assert.ok(filtered.data.files.some((f) => f.id === fileId));

    const mismatch = await requestJson<{ success?: boolean; files: FileNodeDto[] }>(
      srv.baseUrl,
      `/api/files?category=policy&q=${encodeURIComponent(suffix)}`,
      { actor: actors.executive }
    );
    assert.equal(mismatch.status, 200, mismatch.rawText);
    assert.ok(mismatch.data);
    assert.equal(mismatch.data.files.some((f) => f.id === fileId), false);
  });
});
