import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  type EconaraTestServerHandle,
  encodeCapBACToken,
  getTestActors,
  mintAttenuatedToken,
  requestJson,
  requestRaw,
  startEconaraTestServer,
  stopEconaraTestServer,
  tamperToken,
  type TestActorLike,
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

interface ShareResponse {
  success?: boolean;
  error?: string;
  share?: { id: string; fileId: string; expiresAt?: string };
}

interface ErrorResponse {
  success?: boolean;
  error?: string;
  code?: string;
  details?: Record<string, unknown>;
}

function rivalActor(actors: TestActorsBundle): TestActorLike {
  return {
    actorId: actors.crossCompany.actorId,
    companyId: actors.crossCompany.companyId,
    capbacToken: actors.crossCompany.rootCapBACTokenRaw,
  };
}

describe("Tier 2 BVA & Security: CapBAC Security, OCC & Lifecycle (F7–F9)", () => {
  let server: EconaraTestServerHandle | null = null;
  let actors: TestActorsBundle;

  const baseUrl = (): string => {
    assert.ok(server, "Econara test server must be running");
    return server.baseUrl;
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

  // ── F7: Multi-Tenant & CapBAC File Security ──

  it("[F7-T2-01] rejects missing or unregistered x-actor-id fail-closed with 401 Unauthorized", async () => {
    const missingActorGet = await requestJson<ErrorResponse>(baseUrl(), "/api/files");
    assert.equal(
      missingActorGet.status,
      401,
      `Expected 401 when x-actor-id is missing on GET /api/files, got ${missingActorGet.status}: ${missingActorGet.rawText}`
    );
    assert.ok(missingActorGet.data);
    assert.equal(missingActorGet.data.success, false);

    const unknownActorPost = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: { actorId: "actor:ghost:nobody", companyId: "company-atlas" },
      body: {
        level: "company",
        name: "ghost.txt",
        content: "unauthorized",
      },
    });
    assert.equal(
      unknownActorPost.status,
      401,
      `Expected 401 for unknown x-actor-id, got ${unknownActorPost.status}: ${unknownActorPost.rawText}`
    );
    assert.ok(unknownActorPost.data);
    assert.equal(unknownActorPost.data.success, false);
  });

  it("[F7-T2-02] rejects tampered Ed25519 CapBAC signature and subjectActorId mismatch (401/403)", async () => {
    assert.ok(actors.signedAgent.tokenObject, "signedAgent tokenObject required");
    const suffix = randomUUID().slice(0, 8);

    // 1. Tampered signature
    const tampered = tamperToken(actors.signedAgent.tokenObject);
    const tamperedRes = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: {
        actorId: actors.signedAgent.actorId,
        companyId: actors.signedTenant.companyId,
        capbacToken: tampered.encoded,
      },
      body: {
        level: "project",
        workspaceId: actors.signedTenant.workspaceId,
        projectId: actors.signedTenant.projectId,
        name: `tampered-${suffix}.txt`,
        content: "tampered",
      },
    });
    assert.ok(
      tamperedRes.status === 401 || tamperedRes.status === 403,
      `Expected 401 or 403 for tampered Ed25519 CapBAC token, got ${tamperedRes.status}: ${tamperedRes.rawText}`
    );
    assert.ok(tamperedRes.data);
    assert.equal(tamperedRes.data.success, false);

    // 2. Valid signedAgent token presented by wrong x-actor-id (signedFounder)
    const subjectMismatchRes = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "GET",
      actor: {
        actorId: actors.signedFounder.actorId,
        companyId: actors.signedTenant.companyId,
        capbacToken: actors.signedAgent.capbacToken,
      },
    });
    assert.ok(
      subjectMismatchRes.status === 401 || subjectMismatchRes.status === 403,
      `Expected 401 or 403 when x-actor-id mismatches CapBAC subjectActorId, got ${subjectMismatchRes.status}: ${subjectMismatchRes.rawText}`
    );
    assert.ok(subjectMismatchRes.data);
    assert.equal(subjectMismatchRes.data.success, false);
  });

  it("[F7-T2-03] rejects expired CapBAC tokens exceeding 300s clockDrift and future validFrom tokens (401/403)", async () => {
    const suffix = randomUUID().slice(0, 8);
    // Expired 10 minutes ago (> 300s clockDriftSeconds)
    const expiredToken = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      {
        actionPattern: "files:*",
        validFrom: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        validUntil: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      }
    );

    const expiredRes = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: {
        actorId: actors.signedAgent.actorId,
        companyId: actors.signedTenant.companyId,
        capbacToken: encodeCapBACToken(expiredToken),
      },
      body: {
        level: "project",
        workspaceId: actors.signedTenant.workspaceId,
        projectId: actors.signedTenant.projectId,
        name: `expired-${suffix}.txt`,
        content: "expired",
      },
    });
    assert.ok(
      expiredRes.status === 401 || expiredRes.status === 403,
      `Expected 401 or 403 for expired CapBAC token (>300s drift), got ${expiredRes.status}: ${expiredRes.rawText}`
    );
    assert.ok(expiredRes.data);
    assert.equal(expiredRes.data.success, false);

    // Not-yet-valid token (10 minutes in the future, exceeding 300s clockDriftSeconds)
    const futureToken = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      {
        actionPattern: "files:*",
        validFrom: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        validUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }
    );

    const futureRes = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "GET",
      actor: {
        actorId: actors.signedAgent.actorId,
        companyId: actors.signedTenant.companyId,
        capbacToken: encodeCapBACToken(futureToken),
      },
    });
    assert.ok(
      futureRes.status === 401 || futureRes.status === 403,
      `Expected 401 or 403 for future validFrom CapBAC token (>300s drift), got ${futureRes.status}: ${futureRes.rawText}`
    );
    assert.ok(futureRes.data);
    assert.equal(futureRes.data.success, false);
  });

  it("[F7-T2-04] denies privilege escalation on attenuated read-only and narrowed-footprint CapBAC tokens (403)", async () => {
    const suffix = randomUUID().slice(0, 8);
    // Create a baseline file in signedTenant using signedFounder
    const seedRes = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.signedFounder,
      body: {
        level: "project",
        workspaceId: actors.signedTenant.workspaceId,
        projectId: actors.signedTenant.projectId,
        name: `esc-target-${suffix}.txt`,
        content: "v1",
      },
    });
    assert.equal(seedRes.status, 201, `Seed file failed: ${seedRes.rawText}`);
    assert.ok(seedRes.data?.file?.id);
    const fileId = seedRes.data.file.id;

    // 1. Read-only attenuated token attempting write/edit/delete
    const readOnlyToken = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      {
        actionPattern: "files:read",
        constraints: { stateFootprintScope: ["files/"] },
      }
    );
    const readOnlyActor: TestActorLike = {
      actorId: actors.signedAgent.actorId,
      companyId: actors.signedTenant.companyId,
      capbacToken: encodeCapBACToken(readOnlyToken),
    };

    const writeDenied = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: readOnlyActor,
      body: {
        level: "project",
        workspaceId: actors.signedTenant.workspaceId,
        projectId: actors.signedTenant.projectId,
        name: `should-fail-${suffix}.txt`,
        content: "nope",
      },
    });
    assert.equal(writeDenied.status, 403, `Expected 403 for read-only POST /api/files: ${writeDenied.rawText}`);
    assert.ok(writeDenied.data);
    assert.equal(writeDenied.data.success, false);

    const patchDenied = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "PATCH",
      actor: readOnlyActor,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: "hijacked",
      },
    });
    assert.equal(patchDenied.status, 403, `Expected 403 for read-only PATCH /api/files/[fileId]: ${patchDenied.rawText}`);
    assert.ok(patchDenied.data);
    assert.equal(patchDenied.data.success, false);

    const deleteDenied = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "DELETE",
      actor: readOnlyActor,
    });
    assert.equal(deleteDenied.status, 403, `Expected 403 for read-only DELETE /api/files/[fileId]: ${deleteDenied.rawText}`);
    assert.ok(deleteDenied.data);
    assert.equal(deleteDenied.data.success, false);

    // 2. Footprint-restricted token ("files/other-project-only/") attempting write in signedTenant.projectId
    const narrowScopeToken = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      {
        actionPattern: "files:*",
        constraints: { stateFootprintScope: ["files/other-project-only/"] },
      }
    );
    const outOfScopeWrite = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: {
        actorId: actors.signedAgent.actorId,
        companyId: actors.signedTenant.companyId,
        capbacToken: encodeCapBACToken(narrowScopeToken),
      },
      body: {
        level: "project",
        workspaceId: actors.signedTenant.workspaceId,
        projectId: actors.signedTenant.projectId,
        name: `out-of-footprint-${suffix}.txt`,
        content: "escaped",
      },
    });
    assert.equal(
      outOfScopeWrite.status,
      403,
      `Expected 403 for out-of-footprint CapBAC write, got ${outOfScopeWrite.status}: ${outOfScopeWrite.rawText}`
    );
    assert.ok(outOfScopeWrite.data);
    assert.equal(outOfScopeWrite.data.success, false);
  });

  it("[F7-T2-05] enforces strict cross-company tenant isolation across files, shares, and headers", async () => {
    const suffix = randomUUID().slice(0, 8);
    const atlasRes = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `atlas-secret-${suffix}.txt`,
        content: `top-secret-${suffix}`,
      },
    });
    assert.equal(atlasRes.status, 201, `Atlas file create failed: ${atlasRes.rawText}`);
    assert.ok(atlasRes.data?.file?.id);
    const atlasFileId = atlasRes.data.file.id;

    // 1. Cross-company actor spoofing x-company-id: company-atlas -> 403
    const spoofTenant = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "GET",
      actor: {
        actorId: actors.crossCompany.actorId,
        companyId: "company-atlas",
        capbacToken: actors.crossCompany.rootCapBACTokenRaw,
      },
    });
    assert.equal(
      spoofTenant.status,
      403,
      `Expected 403 when rival actor sends x-company-id: company-atlas, got ${spoofTenant.status}: ${spoofTenant.rawText}`
    );
    assert.ok(spoofTenant.data);
    assert.equal(spoofTenant.data.success, false);

    // 2. Rival actor querying its own /api/files sees zero company-atlas files
    const rivalList = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      actor: rivalActor(actors),
    });
    assert.equal(rivalList.status, 200);
    assert.ok(rivalList.data);
    assert.equal(
      (rivalList.data.files ?? []).some((f) => f.id === atlasFileId || f.companyId === "company-atlas"),
      false,
      "Rival tenant must never see company-atlas files"
    );

    // 3. Rival actor accessing atlas fileId directly -> 403 or JSON 404
    const rivalGet = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${atlasFileId}`, {
      actor: rivalActor(actors),
    });
    assert.ok(
      rivalGet.status === 403 || rivalGet.status === 404,
      `Expected 403 or JSON 404 for cross-company GET /api/files/[fileId], got ${rivalGet.status}: ${rivalGet.rawText}`
    );
    assert.ok(rivalGet.data);
    assert.equal(rivalGet.data.success, false);

    // 4. Sharing an atlas file to rival actor or cross-tenant share attempt -> 403/400/404
    const crossShare = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${atlasFileId}/shares`,
      {
        method: "POST",
        actor: rivalActor(actors),
        body: {
          granteeActorId: actors.crossCompany.actorId,
          permissions: ["read"],
        },
      }
    );
    assert.ok(
      crossShare.status === 403 || crossShare.status === 404,
      `Expected 403 or JSON 404 on cross-tenant share creation, got ${crossShare.status}: ${crossShare.rawText}`
    );
    assert.ok(crossShare.data);
    assert.equal(crossShare.data.success, false);
  });

  // ── F8: State Footprint OCC & 5W1H File Capabilities ──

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

  it("[F8-T2-05] blocks unauthorized viewer from invoking files:delete or deployments:promote capabilities (403)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `cap-guard-${suffix}.txt`,
        content: "protected",
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const deleteDenied = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "DELETE",
      actor: actors.viewer,
    });
    assert.equal(
      deleteDenied.status,
      403,
      `Expected 403 for viewer deleting executive file, got ${deleteDenied.status}: ${deleteDenied.rawText}`
    );
    assert.ok(deleteDenied.data);
    assert.equal(deleteDenied.data.success, false);

    // Verify file remains intact
    const checkIntact = await requestJson<FileResponse>(baseUrl(), `/api/files/${fileId}`, {
      actor: actors.executive,
    });
    assert.equal(checkIntact.status, 200);
    assert.equal(checkIntact.data?.file?.deletedAt, null);
  });

  // ── F9: File Lifecycle & Organizational Queries ──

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

  it("[F9-T2-04] denies access and excludes files from shared_with_me when FileShareGrant is expired", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `expired-share-${suffix}.txt`,
        content: "shared-secret",
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const pastExpiry = new Date(Date.now() - 60_000).toISOString();
    const shareRes = await requestJson<ShareResponse>(baseUrl(), `/api/files/${fileId}/shares`, {
      method: "POST",
      actor: actors.collaborator,
      body: {
        granteeActorId: actors.viewer.actorId,
        permissions: ["read"],
        expiresAt: pastExpiry,
      },
    });
    // Either rejected on creation (400) or created and strictly unenforced (403 on read & excluded from view=shared_with_me)
    if (shareRes.status === 201) {
      const viewerSharedList = await requestJson<FileResponse>(
        baseUrl(),
        "/api/files?view=shared_with_me",
        { actor: actors.viewer }
      );
      assert.equal(viewerSharedList.status, 200);
      assert.equal(
        (viewerSharedList.data?.files ?? []).some((f) => f.id === fileId),
        false,
        "Expired FileShareGrant must not appear in view=shared_with_me"
      );

      const viewerContent = await requestRaw(baseUrl(), `/api/files/${fileId}/content`, {
        actor: actors.viewer,
      });
      assert.equal(
        viewerContent.status,
        403,
        `Expected 403 for viewer reading file with expired share grant, got ${viewerContent.status}`
      );
    } else {
      assert.equal(shareRes.status, 400, `Unexpected status creating expired share: ${shareRes.rawText}`);
      assert.ok(shareRes.data);
      assert.equal(shareRes.data.success, false);
    }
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
