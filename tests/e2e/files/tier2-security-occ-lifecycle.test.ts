import { startFileSubstrate } from "./_substrate";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  type EconaraTestServerHandle,
  getTestActors,
  requestJson,
  requestRaw,
  startEconaraTestServer,
  stopEconaraTestServer,
  tamperToken,
  type TestActorsBundle,
} from "./_harness";

interface FileNodeDTO {
  id: string;
  companyId: string;
  name: string;
  version: number;
  deletedAt: string | null;
}

interface FileResponse {
  success?: boolean;
  error?: string;
  code?: string;
  file?: FileNodeDTO;
  files?: FileNodeDTO[];
  folders?: Array<{ id: string; name: string }>;
  total?: number;
  details?: Record<string, unknown>;
}

interface ErrorResponse {
  success?: boolean;
  error?: string;
  code?: string;
  details?: Record<string, unknown>;
}

describe("Tier 2 BVA & Security: CapBAC Security, OCC & Lifecycle (F7–F9)", () => {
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

  // ── F7: Multi-Tenant & CapBAC File Security ──


  it("[F7-T2-01] rejects requests carrying only missing or unverified actor headers", async () => {
    const attempts: Record<string, string>[] = [{}, { "x-actor-id": actors.executive.actorId },
      { "x-actor-id": "actor:unknown", "x-company-id": "company-atlas" }];
    for (const headers of attempts) {
      for (const path of ["/api/files", "/api/core/files"]) {
        const response = await requestJson<{ error: string }>(baseUrl(), path, { headers });
        assert.equal(response.status, 401);
        assert.equal(response.data?.error, "Sign in to continue.");
      }
    }
  });


  it("[F7-T2-02] rejects altered signatures and a signed token presented by a different subject", async (test) => {
    const { files, create, agent, viewer, issue, root } = await startFileSubstrate(test);
    const file = await create();
    const token = issue({ actionPattern: "files:read" });
    assert.equal(files.getFile(file.id, { ...agent, capbacToken: token, tokenChain: [root] }).id, file.id);
    assert.throws(() => files.getFile(file.id, { ...agent, capbacToken: tamperToken(token).token, tokenChain: [root] }), /signature/i);
    assert.throws(() => files.getFile(file.id, { ...viewer, capbacToken: token, tokenChain: [root] }), /subject/i);
  });


  it("[F7-T2-03] rejects signed tokens outside their validity window", async (test) => {
    const { files, create, agent, issue, root } = await startFileSubstrate(test);
    const file = await create();
    const expired = issue({
      actionPattern: "files:read", validFrom: new Date(Date.now() - 20 * 60_000).toISOString(),
      validUntil: new Date(Date.now() - 10 * 60_000).toISOString(),
    });
    const future = issue({ actionPattern: "files:read", validFrom: new Date(Date.now() + 10 * 60_000).toISOString() });
    for (const token of [expired, future]) {
      assert.throws(() => files.getFile(file.id, { ...agent, capbacToken: token, tokenChain: [root] }),
        /expire|validity|yet valid/i);
    }
  });


  it("[F7-T2-04] intersects the signed action and footprint with Files access", async (test) => {
    const { files, create, scope, agent, issue, root } = await startFileSubstrate(test);
    const file = await create();
    const unrelated = await create("separate.txt");
    const token = issue({ actionPattern: "files:read", constraints: { stateFootprintScope: [`files/${scope.projectId}/${file.id}`] } });
    const actor = { ...agent, capbacToken: token, tokenChain: [root] };
    assert.equal(files.getFile(file.id, actor).id, file.id);
    assert.throws(() => files.getFile(unrelated.id, actor), /footprint/i);
    await assert.rejects(files.updateFile(file.id, { actorId: agent.actorId, actor, expectedVersion: 1, content: "blocked" }), {
      code: "ERR_FILE_ACCESS_DENIED", message: /does not match permitted pattern/,
    });
  });


  it("[F7-T2-05] isolates named Files credentials by tenant even with a forged company header", async () => {
    const created = await requestJson<{ id: string }>(baseUrl(), "/api/core/files?name=atlas-private.txt", {
      method: "POST", headers: { Authorization: `Bearer ${actors.executive.accessKey}`, "Content-Type": "application/octet-stream" },
      body: "Atlas only",
    });
    assert.equal(created.status, 201, created.rawText);
    const id = created.data?.id;
    assert.ok(id);
    const headers = { Authorization: `Bearer ${actors.crossCompany.accessKey}`, "x-company-id": "company-atlas" };
    const rival = await requestJson<{ fileList: Array<{ id: string }> }>(baseUrl(), "/api/core/files", { headers });
    assert.equal(rival.status, 200);
    assert.ok(rival.data?.fileList.every((file) => file.id !== id));
    const wrongCompany = await requestJson(baseUrl(), "/api/core/files?companyId=company-atlas", { headers });
    assert.equal(wrongCompany.status, 404);
    const download = await requestRaw(baseUrl(), `/api/core/files?download=${id}`, { headers });
    assert.equal(download.status, 404);
    const shares = await requestJson(baseUrl(), `/api/files/${id}/shares`, { headers });
    assert.equal(shares.status, 403);
  });

  it("[F8-T2-01] rejects stale expectedVersion on PATCH with 409 Conflict and actualVersion details", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `occ-stale-${suffix}.txt`,
        content: "v1-content",
      },
    });
    assert.equal(createRes.status, 201, `Create failed: ${createRes.rawText}`);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const v2Res = await requestJson<FileResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.collaborator,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: "v2-content",
      },
    });
    assert.equal(v2Res.status, 200, `v2 update failed: ${v2Res.rawText}`);
    assert.equal(v2Res.data?.file?.version, 2);

    const staleRes = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.collaborator,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: "stale-overwrite",
      },
    });
    assert.equal(
      staleRes.status,
      409,
      `Expected 409 Conflict for stale expectedVersion=1, got ${staleRes.status}: ${staleRes.rawText}`
    );
    assert.ok(staleRes.data);
    assert.equal(staleRes.data.success, false);
    if (staleRes.data.details && typeof staleRes.data.details.actualVersion === "number") {
      assert.equal(staleRes.data.details.actualVersion, 2);
    }
  });

  it("[F8-T2-02] rejects future, zero, negative, and non-numeric expectedVersion values (409/400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `occ-bounds-${suffix}.txt`,
        content: "v1",
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const futureRes = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.collaborator,
      body: { action: "edit", expectedVersion: 999, content: "future" },
    });
    assert.equal(futureRes.status, 409, `Expected 409 for future expectedVersion=999: ${futureRes.rawText}`);

    for (const badVer of [0, -1, "abc"]) {
      const badRes = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}`, {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "edit", expectedVersion: badVer, content: "invalid" },
      });
      assert.ok(
        badRes.status === 400 || badRes.status === 409,
        `Expected 400 or 409 for expectedVersion=${String(badVer)}, got ${badRes.status}: ${badRes.rawText}`
      );
      assert.ok(badRes.data);
      assert.equal(badRes.data.success, false);
    }
  });

  it("[F8-T2-03] serializes 5 concurrent Promise.all OCC writers so exactly 1 succeeds (200) and 4 conflict (409)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `occ-race-${suffix}.txt`,
        content: "initial-race-state",
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const attempts = [0, 1, 2, 3, 4].map((idx) =>
      requestJson<FileResponse>(baseUrl(), `/api/files/${fileId}`, {
        method: "PATCH",
        actor: idx % 2 === 0 ? actors.collaborator : actors.agent,
        body: {
          action: "edit",
          expectedVersion: 1,
          content: `racer-${idx}-${suffix}`,
        },
      })
    );

    const results = await Promise.all(attempts);
    const successes = results.filter((r) => r.status === 200);
    const conflicts = results.filter((r) => r.status === 409);

    assert.equal(
      successes.length,
      1,
      `Expected exactly 1 OCC winner out of 5 parallel writers, got statuses: ${results
        .map((r) => r.status)
        .join(",")}`
    );
    assert.equal(
      conflicts.length,
      4,
      `Expected exactly 4 OCC 409 conflicts, got statuses: ${results.map((r) => r.status).join(",")}`
    );
    assert.equal(successes[0].data?.file?.version, 2);
  });

  it("[F8-T2-04] rejects editing a soft-deleted file with 409/400 without corrupting version state", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `occ-deleted-${suffix}.txt`,
        content: "before-trash",
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const delRes = await requestJson<FileResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "DELETE",
      actor: actors.executive,
    });
    assert.equal(delRes.status, 200, `Soft delete failed: ${delRes.rawText}`);

    const editTrashed = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.executive,
      body: {
        action: "edit",
        expectedVersion: delRes.data?.file?.version ?? 1,
        content: "edit-while-trashed",
      },
    });
    assert.ok(
      editTrashed.status === 409 || editTrashed.status === 400,
      `Expected 409 or 400 when editing soft-deleted file, got ${editTrashed.status}: ${editTrashed.rawText}`
    );
    assert.ok(editTrashed.data);
    assert.equal(editTrashed.data.success, false);
  });


  it("[F8-T2-05] denies deletion in a readable scope and blocks viewer deployment access", async () => {
    const scope = "workspaceId=ws-emea-ops&projectId=proj-route-eu";
    const created = await requestJson<{ id: string }>(baseUrl(), `/api/core/files?${scope}&name=permissions-check.txt`, {
      method: "POST", headers: { Authorization: `Bearer ${actors.executive.accessKey}`, "Content-Type": "application/octet-stream" },
      body: "Read only",
    });
    assert.equal(created.status, 201, created.rawText);
    const fileId = created.data?.id;
    assert.ok(fileId);
    const headers = { Authorization: `Bearer ${actors.viewer.accessKey}` };
    assert.equal((await requestRaw(baseUrl(), `/api/core/files?${scope}&download=${fileId}`, { headers })).status, 200);
    assert.equal((await requestJson(baseUrl(), `/api/core/files?${scope}`, {
      method: "POST", headers, body: { action: "delete", fileId, version: 1 },
    })).status, 403);
    assert.equal((await requestJson(baseUrl(), "/api/deployments", { method: "POST", headers, body: {} })).status, 403);
  });

  it("[F9-T2-01] rejects duplicate case-insensitive folder names in the same parent and scope (409)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const folderName = `Contracts-${suffix}`;

    const first = await requestJson<{ success?: boolean; folder?: { id: string } }>(
      baseUrl(),
      "/api/files/folders",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          name: folderName,
        },
      }
    );
    assert.equal(first.status, 201, `Folder create failed: ${first.rawText}`);

    const duplicate = await requestJson<ErrorResponse>(baseUrl(), "/api/files/folders", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: folderName.toLowerCase(),
      },
    });
    assert.equal(
      duplicate.status,
      409,
      `Expected 409 Conflict for case-insensitive duplicate folder name, got ${duplicate.status}: ${duplicate.rawText}`
    );
    assert.ok(duplicate.data);
    assert.equal(duplicate.data.success, false);
  });

  it("[F9-T2-02] rejects hard delete (?hard=true) on an active non-trashed file (400/409)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `active-hard-del-${suffix}.txt`,
        content: "must trash first",
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const hardDelActive = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${fileId}?hard=true`,
      {
        method: "DELETE",
        actor: actors.executive,
      }
    );
    assert.ok(
      hardDelActive.status === 400 || hardDelActive.status === 409,
      `Expected 400 or 409 when hard-deleting a non-trashed file, got ${hardDelActive.status}: ${hardDelActive.rawText}`
    );
    assert.ok(hardDelActive.data);
    assert.equal(hardDelActive.data.success, false);
  });

  it("[F9-T2-03] rejects sharing or copying a soft-deleted trashed file (400/404/409)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `trashed-ops-${suffix}.txt`,
        content: "trashed",
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const delRes = await requestJson<FileResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "DELETE",
      actor: actors.executive,
    });
    assert.equal(delRes.status, 200);

    const shareTrashed = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${fileId}/shares`,
      {
        method: "POST",
        actor: actors.executive,
        body: {
          granteeActorId: actors.viewer.actorId,
          permissions: ["read"],
        },
      }
    );
    assert.ok(
      shareTrashed.status === 400 || shareTrashed.status === 404 || shareTrashed.status === 409,
      `Expected 400/404/409 when sharing trashed file, got ${shareTrashed.status}: ${shareTrashed.rawText}`
    );
    assert.ok(shareTrashed.data);
    assert.equal(shareTrashed.data.success, false);

    const copyTrashed = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${fileId}/copy`,
      {
        method: "POST",
        actor: actors.executive,
        body: { newName: `copy-of-trashed-${suffix}.txt` },
      }
    );
    assert.ok(
      copyTrashed.status === 400 || copyTrashed.status === 404 || copyTrashed.status === 409,
      `Expected 400/404/409 when copying trashed file, got ${copyTrashed.status}: ${copyTrashed.rawText}`
    );
    assert.ok(copyTrashed.data);
    assert.equal(copyTrashed.data.success, false);
  });


  it("[F9-T2-04] excludes expired grants from named Files substrate reads", async (test) => {
    const { files, create, owner, viewer } = await startFileSubstrate(test);
    const file = await create();
    files.shareFile({
      fileId: file.id, granteeActorId: viewer.actorId, permissions: ["read"], grantedByActorId: owner.actorId, actor: owner,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    assert.deepEqual(files.listFiles({ view: "shared_with_me", actor: viewer }), []);
    await assert.rejects(files.openContentStream(file.id, { actor: viewer }), /active share grant|scope binding/i);
  });

  it("[F9-T2-05] handles regex-metacharacter and empty search queries safely without 500 crashes", async () => {
    const queries = ["[.*+?^${}()|[\\]\\\\]", "", "___nonexistent_query_xyz___"];

    for (const q of queries) {
      const res = await requestJson<FileResponse>(
        baseUrl(),
        `/api/files?level=company&q=${encodeURIComponent(q)}`,
        { actor: actors.executive }
      );
      assert.equal(
        res.status,
        200,
        `Expected 200 for safe search query '${q}', got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.ok(Array.isArray(res.data.files), "Expected files array on search response");
      if (q === "___nonexistent_query_xyz___") {
        assert.equal(res.data.files.length, 0);
      }
    }
  });
});
