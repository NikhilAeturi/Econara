import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  type EconaraTestServerHandle,
  getTestActors,
  requestJson,
  startEconaraTestServer,
  stopEconaraTestServer,
  type TestActorLike,
  type TestActorsBundle,
} from "./_harness";

interface FileCreateResponse {
  success?: boolean;
  error?: string;
  file?: { id: string; companyId: string; version: number };
}

interface FolderCreateResponse {
  success?: boolean;
  error?: string;
  folder?: { id: string; path: string; version: number };
}

interface LinkCreateResponse {
  success?: boolean;
  error?: string;
  code?: string;
  link?: { id: string; fileId: string; targetType: string; targetId: string; relation: string };
}

interface ErrorResponse {
  success?: boolean;
  error?: string;
  code?: string;
}

function rivalActor(actors: TestActorsBundle): TestActorLike {
  return {
    actorId: actors.crossCompany.actorId,
    companyId: actors.crossCompany.companyId,
    capbacToken: actors.crossCompany.rootCapBACTokenRaw,
  };
}

describe("Tier 2 BVA & Security: Graph Linker & Unified Control Plane (F5–F6)", () => {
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

  async function createProjectFile(suffix: string): Promise<string> {
    const res = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `graph-ctrl-${suffix}.md`,
        category: "document",
        provider: "managed_cas_local",
        content: `# Graph & Control Plane ${suffix}`,
      },
    });
    assert.equal(res.status, 201, `File create failed: ${res.rawText}`);
    assert.ok(res.data?.file?.id, `Missing file.id: ${res.rawText}`);
    return res.data.file.id;
  }

  // ── F5: Enterprise Knowledge Graph Linker ──

  it("[F5-T2-01] returns 404 JSON error when attaching links to nonexistent runtime targets with verifyTarget=true", async () => {
    const suffix = randomUUID().slice(0, 8);
    const fileId = await createProjectFile(suffix);

    const missingTargets: Array<{ targetType: string; targetId: string; relation: string }> = [
      { targetType: "ontology_resource", targetId: `res-missing-${suffix}`, relation: "GOVERNED_BY_ONTOLOGY" },
      { targetType: "capability", targetId: `cap-missing-${suffix}`, relation: "GENERATED_BY_CAPABILITY" },
      { targetType: "byoc_module", targetId: `byoc-missing-${suffix}`, relation: "IMPLEMENTED_BY_BYOC" },
      { targetType: "deployment", targetId: `dep-missing-${suffix}`, relation: "DEPLOYED_AS" },
      { targetType: "commitment", targetId: `commit-missing-${suffix}`, relation: "EVIDENCES_COMMITMENT" },
      { targetType: "operation", targetId: `op-missing-${suffix}`, relation: "BELONGS_TO_WORKFLOW" },
      { targetType: "ledger_entry", targetId: "999999999", relation: "RECORDED_IN_LEDGER" },
      { targetType: "knowledge_node", targetId: `kn-missing-${suffix}`, relation: "REFERENCES" },
    ];

    for (const target of missingTargets) {
      const res = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}/links`, {
        method: "POST",
        actor: actors.executive,
        body: {
          ...target,
          verifyTarget: true,
        },
      });
      assert.equal(
        res.status,
        404,
        `Expected 404 for nonexistent ${target.targetType}:${target.targetId}, got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data, "Expected JSON error payload from /links");
      assert.equal(res.data.success, false);
    }
  });

  it("[F5-T2-02] rejects duplicate (fileId, targetType, targetId, relation) EnterpriseGraphLink with 409 Conflict", async () => {
    const suffix = randomUUID().slice(0, 8);
    const fileId = await createProjectFile(suffix);

    const first = await requestJson<LinkCreateResponse>(baseUrl(), `/api/files/${fileId}/links`, {
      method: "POST",
      actor: actors.executive,
      body: {
        targetType: "ontology_resource",
        targetId: "usd-escrow",
        relation: "GOVERNED_BY_ONTOLOGY",
        verifyTarget: true,
      },
    });
    assert.equal(first.status, 201, `First link attach failed: ${first.rawText}`);

    const duplicate = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}/links`, {
      method: "POST",
      actor: actors.executive,
      body: {
        targetType: "ontology_resource",
        targetId: "usd-escrow",
        relation: "GOVERNED_BY_ONTOLOGY",
        verifyTarget: true,
      },
    });
    assert.equal(
      duplicate.status,
      409,
      `Expected 409 Conflict on duplicate graph link, got ${duplicate.status}: ${duplicate.rawText}`
    );
    assert.ok(duplicate.data);
    assert.equal(duplicate.data.success, false);
  });

  it("[F5-T2-03] rejects invalid targetType, relation enum, or empty targetId with 400 Validation Error", async () => {
    const suffix = randomUUID().slice(0, 8);
    const fileId = await createProjectFile(suffix);

    const invalidBodies = [
      { targetType: "invalid_target_type", targetId: "usd-escrow", relation: "GOVERNED_BY_ONTOLOGY" },
      { targetType: "ontology_resource", targetId: "usd-escrow", relation: "INVALID_RELATION" },
      { targetType: "ontology_resource", targetId: "", relation: "GOVERNED_BY_ONTOLOGY" },
    ];

    for (const body of invalidBodies) {
      const res = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}/links`, {
        method: "POST",
        actor: actors.executive,
        body,
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for invalid link payload ${JSON.stringify(body)}, got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.equal(res.data.success, false);
    }
  });

  it("[F5-T2-04] denies read-only viewer from attaching or detaching EnterpriseGraphLinks (403)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const fileId = await createProjectFile(suffix);

    const attachRes = await requestJson<LinkCreateResponse>(baseUrl(), `/api/files/${fileId}/links`, {
      method: "POST",
      actor: actors.executive,
      body: {
        targetType: "ontology_unit",
        targetId: "USD",
        relation: "GOVERNED_BY_ONTOLOGY",
        verifyTarget: true,
      },
    });
    assert.equal(attachRes.status, 201, `Setup link failed: ${attachRes.rawText}`);
    assert.ok(attachRes.data?.link?.id);
    const linkId = attachRes.data.link.id;

    const viewerPost = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}/links`, {
      method: "POST",
      actor: actors.viewer,
      body: {
        targetType: "ontology_unit",
        targetId: "EUR",
        relation: "GOVERNED_BY_ONTOLOGY",
      },
    });
    assert.equal(
      viewerPost.status,
      403,
      `Expected 403 for viewer POST /links, got ${viewerPost.status}: ${viewerPost.rawText}`
    );
    assert.ok(viewerPost.data);
    assert.equal(viewerPost.data.success, false);

    const viewerDelete = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${fileId}/links?linkId=${encodeURIComponent(linkId)}`,
      {
        method: "DELETE",
        actor: actors.viewer,
      }
    );
    assert.equal(
      viewerDelete.status,
      403,
      `Expected 403 for viewer DELETE /links, got ${viewerDelete.status}: ${viewerDelete.rawText}`
    );
    assert.ok(viewerDelete.data);
    assert.equal(viewerDelete.data.success, false);
  });

  it("[F5-T2-05] prevents cross-tenant graph linking to another company's file or target entity", async () => {
    const suffix = randomUUID().slice(0, 8);
    const atlasFileId = await createProjectFile(suffix);

    // 1. Rival actor attempting to attach a link to company-atlas file
    const crossFileLink = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${atlasFileId}/links`,
      {
        method: "POST",
        actor: rivalActor(actors),
        body: {
          targetType: "ontology_unit",
          targetId: "USD",
          relation: "GOVERNED_BY_ONTOLOGY",
        },
      }
    );
    assert.ok(
      crossFileLink.status === 403 || crossFileLink.status === 404,
      `Expected 403 or JSON 404 for cross-company link on atlas file, got ${crossFileLink.status}: ${crossFileLink.rawText}`
    );
    assert.ok(crossFileLink.data);
    assert.equal(crossFileLink.data.success, false);

    // 2. Rival actor creating its own file and trying to link to an atlas-only operation ID
    const opsRes = await requestJson<{
      success?: boolean;
      operations?: Array<{ id: string }>;
    }>(baseUrl(), "/api/runtime?section=operations");
    assert.equal(opsRes.status, 200);
    const atlasOpId = opsRes.data?.operations?.[0]?.id;
    assert.ok(atlasOpId, "Expected seeded company-atlas operationId");

    const rivalFileRes = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: rivalActor(actors),
      body: {
        level: "project",
        workspaceId: actors.crossCompany.workspaceId,
        projectId: actors.crossCompany.projectId,
        name: `rival-file-${suffix}.txt`,
        content: "rival data",
      },
    });
    assert.equal(rivalFileRes.status, 201, `Rival file create failed: ${rivalFileRes.rawText}`);
    assert.ok(rivalFileRes.data?.file?.id);

    const crossOpLink = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${rivalFileRes.data.file.id}/links`,
      {
        method: "POST",
        actor: rivalActor(actors),
        body: {
          targetType: "operation",
          targetId: atlasOpId,
          relation: "BELONGS_TO_WORKFLOW",
          verifyTarget: true,
        },
      }
    );
    assert.ok(
      crossOpLink.status === 403 || crossOpLink.status === 404,
      `Expected 403 or 404 when linking rival file to company-atlas operation, got ${crossOpLink.status}: ${crossOpLink.rawText}`
    );
    assert.ok(crossOpLink.data);
    assert.equal(crossOpLink.data.success, false);
  });

  // ── F6: Unified File Control Plane & Persistence ──

  it("[F6-T2-01] rejects invalid HierarchyScope combinations missing workspaceId or projectId (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const invalidScopes = [
      { level: "project", workspaceId: "ws-fleet-ops" }, // missing projectId
      { level: "project", projectId: "proj-contract-settlement" }, // missing workspaceId
      { level: "workspace" }, // missing workspaceId
      { level: "invalid_level" },
    ];

    for (const scopeFields of invalidScopes) {
      const res = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
        method: "POST",
        actor: actors.executive,
        body: {
          ...scopeFields,
          name: `bad-scope-${suffix}.txt`,
          content: "scope check",
        },
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for invalid scope ${JSON.stringify(scopeFields)}, got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.equal(res.data.success, false);
    }
  });

  it("[F6-T2-02] returns 404 JSON error for nonexistent parentFolderId on file and folder creation", async () => {
    const suffix = randomUUID().slice(0, 8);
    const missingFolderId = `folder_missing_${suffix}`;

    const fileRes = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        parentFolderId: missingFolderId,
        name: `orphan-${suffix}.txt`,
        content: "orphan",
      },
    });
    assert.equal(
      fileRes.status,
      404,
      `Expected 404 for nonexistent parentFolderId on file create, got ${fileRes.status}: ${fileRes.rawText}`
    );
    assert.ok(fileRes.data);
    assert.equal(fileRes.data.success, false);

    const folderRes = await requestJson<ErrorResponse>(baseUrl(), "/api/files/folders", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        parentFolderId: missingFolderId,
        name: `orphan-dir-${suffix}`,
      },
    });
    assert.equal(
      folderRes.status,
      404,
      `Expected 404 for nonexistent parentFolderId on folder create, got ${folderRes.status}: ${folderRes.rawText}`
    );
    assert.ok(folderRes.data);
    assert.equal(folderRes.data.success, false);
  });

  it("[F6-T2-03] prevents circular folder parenting (moving folder into itself or its descendant)", async () => {
    const suffix = randomUUID().slice(0, 8);

    const parentRes = await requestJson<FolderCreateResponse>(baseUrl(), "/api/files/folders", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `parent-${suffix}`,
      },
    });
    assert.equal(parentRes.status, 201, `Parent folder create failed: ${parentRes.rawText}`);
    assert.ok(parentRes.data?.folder?.id);
    const parentId = parentRes.data.folder.id;

    const childRes = await requestJson<FolderCreateResponse>(baseUrl(), "/api/files/folders", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        parentFolderId: parentId,
        name: `child-${suffix}`,
      },
    });
    assert.equal(childRes.status, 201, `Child folder create failed: ${childRes.rawText}`);
    assert.ok(childRes.data?.folder?.id);
    const childId = childRes.data.folder.id;

    // Move parent into itself
    const selfCycle = await requestJson<ErrorResponse>(baseUrl(), "/api/files/folders", {
      method: "PATCH",
      actor: actors.executive,
      body: {
        folderId: parentId,
        parentFolderId: parentId,
        expectedVersion: parentRes.data.folder.version,
      },
    });
    assert.ok(
      selfCycle.status === 400 || selfCycle.status === 409,
      `Expected 400 or 409 for self-parenting cycle, got ${selfCycle.status}: ${selfCycle.rawText}`
    );
    assert.ok(selfCycle.data);
    assert.equal(selfCycle.data.success, false);

    // Move parent into its descendant child
    const descendantCycle = await requestJson<ErrorResponse>(baseUrl(), "/api/files/folders", {
      method: "PATCH",
      actor: actors.executive,
      body: {
        folderId: parentId,
        parentFolderId: childId,
        expectedVersion: parentRes.data.folder.version,
      },
    });
    assert.ok(
      descendantCycle.status === 400 || descendantCycle.status === 409,
      `Expected 400 or 409 for descendant folder cycle, got ${descendantCycle.status}: ${descendantCycle.rawText}`
    );
    assert.ok(descendantCycle.data);
    assert.equal(descendantCycle.data.success, false);
  });

  it("[F6-T2-04] returns structured 404 JSON error for unknown fileId on GET, PATCH, and DELETE", async () => {
    const missingFileId = `file_does_not_exist_${randomUUID().slice(0, 8)}`;

    const getRes = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${missingFileId}`, {
      actor: actors.executive,
    });
    assert.equal(getRes.status, 404, `Expected 404 on GET unknown fileId: ${getRes.rawText}`);
    assert.ok(getRes.data, "Expected JSON 404 payload from GET /api/files/[fileId]");
    assert.equal(getRes.data.success, false);

    const patchRes = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${missingFileId}`, {
      method: "PATCH",
      actor: actors.executive,
      body: {
        action: "rename",
        expectedVersion: 1,
        name: "never.txt",
      },
    });
    assert.equal(patchRes.status, 404, `Expected 404 on PATCH unknown fileId: ${patchRes.rawText}`);
    assert.ok(patchRes.data, "Expected JSON 404 payload from PATCH /api/files/[fileId]");
    assert.equal(patchRes.data.success, false);

    const delRes = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${missingFileId}`, {
      method: "DELETE",
      actor: actors.executive,
    });
    assert.equal(delRes.status, 404, `Expected 404 on DELETE unknown fileId: ${delRes.rawText}`);
    assert.ok(delRes.data, "Expected JSON 404 payload from DELETE /api/files/[fileId]");
    assert.equal(delRes.data.success, false);
  });

  it("[F6-T2-05] rejects invalid FileCategory enum and invalid x-company-id characters (400/403)", async () => {
    const suffix = randomUUID().slice(0, 8);

    const badCat = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `bad-cat-${suffix}.txt`,
        category: "not_a_valid_category",
        content: "test",
      },
    });
    assert.equal(
      badCat.status,
      400,
      `Expected 400 for invalid FileCategory, got ${badCat.status}: ${badCat.rawText}`
    );
    assert.ok(badCat.data);
    assert.equal(badCat.data.success, false);

    const badCompany = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: {
        actorId: actors.executive.actorId,
        companyId: "company/../evil",
      },
      body: {
        level: "company",
        name: `bad-co-${suffix}.txt`,
        content: "test",
      },
    });
    assert.ok(
      badCompany.status === 400 || badCompany.status === 403,
      `Expected 400 or 403 for invalid x-company-id, got ${badCompany.status}: ${badCompany.rawText}`
    );
    assert.ok(badCompany.data);
    assert.equal(badCompany.data.success, false);
  });
});
