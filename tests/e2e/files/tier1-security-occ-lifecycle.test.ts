import { startFileSubstrate } from "./_substrate";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  type EconaraTestServerHandle,
  encodeCapBACToken,
  getTestActors,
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
  // F7: Multi-Tenant & CapBAC File Security
  // =========================================================================


  it("[F7-T1-01] creates and edits files under a signed delegation on the Files substrate", async (test) => {
    const { files, agent, scope, issue, root } = await startFileSubstrate(test);
    const actor = { ...agent, capbacToken: issue(), tokenChain: [root] };
    const created = await files.createFile({ scope, name: "delegated.txt", content: "v1", ownerActorId: agent.actorId, actor, createdByActorType: "agent" });
    assert.equal(created.ownerActorId, agent.actorId);
    assert.equal(created.createdByActorType, "agent");
    const updated = await files.updateFile(created.id, { content: "v2", actorId: agent.actorId, expectedVersion: 1, actor });
    assert.equal(updated.version, 2);
    assert.equal(await new Response((await files.openContentStream(created.id, { actor })).stream).text(), "v2");

    const http = await requestJson(getServer().baseUrl, "/api/files", { headers: { Authorization: `Bearer ${actors.signedAgent.accessKey}` } });
    assert.equal(http.status, 403);
  });


  it("[F7-T1-02] grants list and content reads to an attenuated read-only CapBAC token", async (test) => {
    const { files, create, scope, agent, issue, root } = await startFileSubstrate(test);
    const file = await create();
    const actor = { ...agent, capbacToken: issue({ actionPattern: "files:read" }), tokenChain: [root] };
    assert.deepEqual(files.listFiles({ actor, scope }).map(({ id }) => id), [file.id]);
    assert.equal(await new Response((await files.openContentStream(file.id, { actor })).stream).text(), "File evidence");
    await assert.rejects(files.updateFile(file.id, { actor, actorId: agent.actorId, content: "forbidden", expectedVersion: 1 }), {
      code: "ERR_FILE_ACCESS_DENIED", message: /does not match permitted pattern/,
    });
  });


  it("[F7-T1-03] accepts raw and base64url signed tokens on the Files substrate", async (test) => {
    const { files, create, agent, issue, root } = await startFileSubstrate(test);
    const file = await create();
    const token = issue({ actionPattern: "files:read" });
    for (const capbacToken of [JSON.stringify(token), encodeCapBACToken(token)]) {
      assert.equal(files.getFile(file.id, { ...agent, capbacToken, tokenChain: [root] }).id, file.id);
    }
  });


  it("[F7-T1-04] shares a file with a viewer in another workspace and authorizes its content", async (test) => {
    const { files, create, owner, viewer, target } = await startFileSubstrate(test);
    const file = await create();
    assert.throws(() => files.getFile(file.id, viewer), /active share grant|scope binding/i);
    files.shareFile({ fileId: file.id, granteeActorId: viewer.actorId, targetWorkspaceId: target.workspaceId,
      permissions: ["read"], grantedByActorId: owner.actorId, actor: owner });
    assert.deepEqual(files.listFiles({ view: "shared_with_me", actor: viewer }).map(({ id }) => id), [file.id]);
    assert.equal(await new Response((await files.openContentStream(file.id, { actor: viewer })).stream).text(), "File evidence");
  });


  it("[F7-T1-05] instantly revokes the viewer's grant and removes it from shared files", async (test) => {
    const { files, create, owner, viewer } = await startFileSubstrate(test);
    const file = await create();
    const share = files.shareFile({ fileId: file.id, granteeActorId: viewer.actorId,
      permissions: ["read"], grantedByActorId: owner.actorId, actor: owner });
    assert.equal(files.getFile(file.id, viewer).id, file.id);
    files.revokeShare(share.id, owner.actorId, { actor: owner });
    assert.throws(() => files.getFile(file.id, viewer), /active share grant|scope binding/i);
    assert.deepEqual(files.listFiles({ view: "shared_with_me", actor: viewer }), []);
  });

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
    }>(srv.baseUrl, "/api/runtime?section=capabilities", { actor: actors.executive });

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
      actor: actors.executive,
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


  it("[F8-T1-05] binds authenticated agent uploads to their provenance and a verified ledger", async () => {
    const srv = getServer();
    const scope = "workspaceId=ws-fleet-ops&projectId=proj-contract-settlement";
    const upload = await requestJson<{ id: string }>(srv.baseUrl, `/api/core/files?${scope}&name=agent-evidence.txt`, {
      method: "POST", headers: { Authorization: `Bearer ${actors.agent.accessKey}`, "Content-Type": "application/octet-stream" },
      body: "Signed provenance",
    });
    assert.equal(upload.status, 201, upload.rawText);
    const id = upload.data?.id;
    assert.ok(id);
    const detail = await requestJson<{ file: FileNodeDto & { ownerActorId: string; createdByActorType: string } }>(
      srv.baseUrl, `/api/files/${id}`, { actor: actors.executive },
    );
    assert.equal(detail.status, 200, detail.rawText);
    assert.equal(detail.data?.file.ownerActorId, actors.agent.actorId);
    assert.equal(detail.data?.file.createdByActorType, "agent");
    const sequence = detail.data?.file.provenance?.ledgerSequence;
    assert.equal(typeof sequence, "number");
    const ledger = await requestJson<{ integrity: { valid: boolean }; ledgerEntries: Array<{ sequence: number; payload: { fileId: string; actorId: string } }> }>(
      srv.baseUrl, "/api/runtime?section=operations", { actor: actors.executive },
    );
    assert.equal(ledger.status, 200, ledger.rawText);
    assert.equal(ledger.data?.integrity.valid, true);
    assert.ok(ledger.data?.ledgerEntries.some((entry) => entry.sequence === sequence &&
      entry.payload.fileId === id && entry.payload.actorId === actors.agent.actorId));
  });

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
