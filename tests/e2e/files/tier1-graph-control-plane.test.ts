import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  type EconaraTestServerHandle,
  getTestActors,
  requestJson,
  sha256Hex,
  startEconaraTestServer,
  stopEconaraTestServer,
  type TestActorsBundle,
  type TestActorFixture,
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
  name: string;
  version: number;
  ownerActorId: string;
  createdByActorType: "human" | "agent" | "system";
  isGeneratedOutput: boolean;
  generatedByCapability?: string;
  provenance: {
    capabilityName?: string;
    operationId?: string;
    ledgerSequence?: number;
    merkleRoot?: string;
  };
}

interface GraphLinkDto {
  id: string;
  fileId: string;
  targetType: string;
  targetId: string;
  relation: string;
  exists?: boolean;
  resolved?: {
    exists?: boolean;
    label?: string;
    summary?: string;
  };
}

interface FileDetailResponse {
  success?: boolean;
  file: FileNodeDto;
  versions: Array<{
    id: string;
    version: number;
    contentSha256: string;
    authorActorId: string;
  }>;
  shares: Array<{ id: string; granteeActorId?: string }>;
  graphLinks: GraphLinkDto[];
  deploymentBindings: unknown[];
  audits?: unknown[];
}

interface LinksResponse {
  success?: boolean;
  links?: GraphLinkDto[];
  graphLinks?: GraphLinkDto[];
  link?: GraphLinkDto;
  graphLink?: GraphLinkDto;
}

describe("Tier 1 (F5-F6): Enterprise Graph Linker & Unified File Control Plane", () => {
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

  async function createSampleFile(
    actor = actors.collaborator,
    overrides: Record<string, unknown> = {}
  ): Promise<FileNodeDto> {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const res = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor,
        body: {
          name: `graph-control-${suffix}.json`,
          content: JSON.stringify({ id: suffix, kind: "e2e-test" }),
          mimeType: "application/json",
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
          ...overrides,
        },
      }
    );
    assert.equal(res.status, 201, `Create sample file failed: ${res.rawText}`);
    assert.ok(res.data);
    return res.data.file;
  }

  async function uploadNamedProjectFile(actor: TestActorFixture, name: string, content: string) {
    const { baseUrl } = getServer();
    const scope = new URLSearchParams({
      companyId: actor.companyId, workspaceId: "ws-fleet-ops", projectId: "proj-contract-settlement", name,
    });
    const uploaded = await requestJson<{ id: string }>(baseUrl, `/api/core/files?${scope}`, {
      method: "POST", headers: { Authorization: `Bearer ${actor.accessKey}`, "Content-Type": "application/octet-stream" },
      body: Buffer.from(content),
    });
    assert.equal(uploaded.status, 201, uploaded.rawText);
    assert.ok(uploaded.data?.id);
    const detail = await requestJson<FileDetailResponse>(baseUrl, `/api/files/${uploaded.data.id}`, { actor: actors.executive });
    assert.equal(detail.status, 200, detail.rawText);
    assert.ok(detail.data);
    return detail.data;
  }

  // =========================================================================
  // F5: Enterprise Knowledge Graph Linker
  // =========================================================================

  it("[F5-T1-01] links file to seeded Ontology unit, resource_type, and resource targets and resolves live metadata", async () => {
    const srv = getServer();
    const file = await createSampleFile(actors.executive);

    const targets = [
      { targetType: "ontology_unit", targetId: "USD", relation: "GOVERNED_BY_ONTOLOGY" },
      { targetType: "ontology_resource_type", targetId: "currency", relation: "GOVERNED_BY_ONTOLOGY" },
      { targetType: "ontology_resource", targetId: "usd-escrow", relation: "GOVERNED_BY_ONTOLOGY" },
    ];

    for (const target of targets) {
      const linkRes = await requestJson<LinksResponse>(
        srv.baseUrl,
        `/api/files/${file.id}/links`,
        {
          method: "POST",
          actor: actors.executive,
          body: { ...target, verifyTarget: true },
        }
      );
      assert.equal(linkRes.status, 201, `Failed linking ${target.targetType}: ${linkRes.rawText}`);
    }

    const listRes = await requestJson<LinksResponse>(
      srv.baseUrl,
      `/api/files/${file.id}/links`,
      { actor: actors.executive }
    );
    assert.equal(listRes.status, 200, listRes.rawText);
    assert.ok(listRes.data);
    const links = listRes.data.links ?? listRes.data.graphLinks ?? [];
    assert.equal(links.length, 3);
    for (const target of targets) {
      const found = links.find(
        (l) => l.targetType === target.targetType && l.targetId === target.targetId
      );
      assert.ok(found, `Missing resolved link for ${target.targetType}:${target.targetId}`);
      if (found.resolved) {
        assert.equal(found.resolved.exists, true);
      }
    }
  });

  it("[F5-T1-02] links files to native 5W1H capabilities and keeps BYOC execution unavailable", async () => {
    const srv = getServer();
    const file = await createSampleFile(actors.developer);

    for (const targetId of ["files:create", "files:read"]) {
      const capLink = await requestJson<LinksResponse>(srv.baseUrl, `/api/files/${file.id}/links`, {
        method: "POST", actor: actors.developer,
        body: { targetType: "capability", targetId, relation: "REFERENCES", verifyTarget: true },
      });
      assert.equal(capLink.status, 201, capLink.rawText);
    }
    const byocDisabled = await requestJson<{ error?: string }>(srv.baseUrl, "/api/byoc/tpl_dynamic_freight_pricing", {
      method: "POST",
      actor: actors.developer,
      body: { companyId: actors.developer.companyId },
    });
    assert.equal(byocDisabled.status, 503, byocDisabled.rawText);
    assert.equal(byocDisabled.data?.error, "Code deployment requires an isolated executor.");

    const listRes = await requestJson<LinksResponse>(srv.baseUrl, `/api/files/${file.id}/links`, {
      actor: actors.developer,
    });
    assert.equal(listRes.status, 200, listRes.rawText);
    assert.ok(listRes.data);
    const links = listRes.data.links ?? listRes.data.graphLinks ?? [];
    assert.deepEqual(links.map(({ targetType, targetId }) => [targetType, targetId]).sort(), [
      ["capability", "files:create"], ["capability", "files:read"],
    ]);
  });

  it("[F5-T1-03] links file to live runtime operation and genesis ledger_entry targets", async () => {
    const srv = getServer();
    const file = await createSampleFile(actors.executive);

    const invocation = await requestJson<{ record: { id: string; actionName: string } }>(srv.baseUrl, "/api/runtime", {
      method: "POST", actor: actors.executive,
      body: { action: "invoke", actionName: "files:read", input: { fileId: file.id } },
    });
    assert.equal(invocation.status, 200, invocation.rawText);
    assert.equal(invocation.data?.record.actionName, "files:read");
    const opId = invocation.data.record.id;
    const opsRes = await requestJson<{
      success: boolean;
      operations: Array<{ id: string }>;
      ledgerEntries: Array<{ sequence: number; hash: string }>;
    }>(srv.baseUrl, "/api/runtime?section=operations", { actor: actors.executive });
    assert.equal(opsRes.status, 200, opsRes.rawText);
    assert.ok(opsRes.data);
    assert.ok(opsRes.data.operations.some(({ id }) => id === opId));
    const ledgerEntry = opsRes.data.ledgerEntries.find(({ sequence }) => sequence === 0);
    assert.ok(ledgerEntry);

    const opLink = await requestJson<LinksResponse>(srv.baseUrl, `/api/files/${file.id}/links`, {
      method: "POST",
      actor: actors.executive,
      body: {
        targetType: "operation",
        targetId: opId,
        relation: "BELONGS_TO_WORKFLOW",
        verifyTarget: true,
      },
    });
    assert.equal(opLink.status, 201, opLink.rawText);

    const ledgerSeqLink = await requestJson<LinksResponse>(
      srv.baseUrl,
      `/api/files/${file.id}/links`,
      {
        method: "POST",
        actor: actors.executive,
        body: {
          targetType: "ledger_entry",
          targetId: String(ledgerEntry.sequence),
          relation: "RECORDED_IN_LEDGER",
          verifyTarget: true,
        },
      }
    );
    assert.equal(ledgerSeqLink.status, 201, ledgerSeqLink.rawText);

    const ledgerHashLink = await requestJson<LinksResponse>(
      srv.baseUrl,
      `/api/files/${file.id}/links`,
      {
        method: "POST",
        actor: actors.executive,
        body: {
          targetType: "ledger_entry",
          targetId: ledgerEntry.hash,
          relation: "REFERENCES",
          verifyTarget: true,
        },
      }
    );
    assert.equal(ledgerHashLink.status, 201, ledgerHashLink.rawText);
  });

  it("[F5-T1-04] links a file to an immutable deployment and its native ledger record", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const content = JSON.stringify({ model: "surge", suffix });
    const file = await createSampleFile(actors.executive, {
      name: `dep-kn-${suffix}.json`,
      content,
    });

    const depRes = await requestJson<{ deployment: { id: string; ledgerSequence: number } }>(
      srv.baseUrl,
      "/api/deployments",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          projectId: "proj-contract-settlement",
          workspaceId: "ws-fleet-ops",
          name: `kg-dep-${suffix}`,
          targetEnv: "staging",
          sourceFileId: file.id,
          pinnedContentSha256: sha256Hex(content),
          pinnedVersion: 1,
        },
      }
    );
    assert.equal(depRes.status, 201, depRes.rawText);
    assert.ok(depRes.data);
    const { id: deploymentId, ledgerSequence } = depRes.data.deployment;
    assert.ok(Number.isInteger(ledgerSequence));

    const depLink = await requestJson<LinksResponse>(srv.baseUrl, `/api/files/${file.id}/links`, {
      method: "POST",
      actor: actors.executive,
      body: {
        targetType: "deployment",
        targetId: deploymentId,
        relation: "DEPLOYED_AS",
        verifyTarget: true,
      },
    });
    assert.equal(depLink.status, 201, depLink.rawText);

    const ledgerLink = await requestJson<LinksResponse>(srv.baseUrl, `/api/files/${file.id}/links`, {
      method: "POST",
      actor: actors.executive,
      body: {
        targetType: "ledger_entry",
        targetId: String(ledgerSequence),
        relation: "RECORDED_IN_LEDGER",
        verifyTarget: true,
      },
    });
    assert.equal(ledgerLink.status, 201, ledgerLink.rawText);

    const listRes = await requestJson<LinksResponse>(srv.baseUrl, `/api/files/${file.id}/links`, {
      actor: actors.executive,
    });
    assert.equal(listRes.status, 200, listRes.rawText);
    assert.ok(listRes.data);
    const links = listRes.data.links ?? listRes.data.graphLinks ?? [];
    assert.ok(links.some((l) => l.targetType === "deployment" && l.targetId === deploymentId));
    assert.ok(links.some((l) => l.targetType === "ledger_entry" && l.targetId === String(ledgerSequence)));
  });

  it("[F5-T1-05] surfaces graphLinks in GET /api/files/[fileId] and detaches link via DELETE /links?linkId=", async () => {
    const srv = getServer();
    const file = await createSampleFile(actors.collaborator);

    const attachRes = await requestJson<LinksResponse>(srv.baseUrl, `/api/files/${file.id}/links`, {
      method: "POST",
      actor: actors.collaborator,
      body: {
        targetType: "ontology_unit",
        targetId: "TEU",
        relation: "GOVERNED_BY_ONTOLOGY",
        verifyTarget: true,
      },
    });
    assert.equal(attachRes.status, 201, attachRes.rawText);
    assert.ok(attachRes.data);
    const linkId = attachRes.data.link?.id ?? attachRes.data.graphLink?.id;
    assert.ok(linkId, `Expected created link id in ${attachRes.rawText}`);

    const detailBefore = await requestJson<FileDetailResponse>(
      srv.baseUrl,
      `/api/files/${file.id}`,
      { actor: actors.collaborator }
    );
    assert.equal(detailBefore.status, 200, detailBefore.rawText);
    assert.ok(detailBefore.data);
    assert.ok(detailBefore.data.graphLinks.some((l) => l.id === linkId));

    const delRes = await requestJson<{ success?: boolean }>(
      srv.baseUrl,
      `/api/files/${file.id}/links?linkId=${encodeURIComponent(linkId)}`,
      { method: "DELETE", actor: actors.collaborator }
    );
    assert.equal(delRes.status, 200, delRes.rawText);

    const listAfter = await requestJson<LinksResponse>(srv.baseUrl, `/api/files/${file.id}/links`, {
      actor: actors.collaborator,
    });
    assert.equal(listAfter.status, 200, listAfter.rawText);
    assert.ok(listAfter.data);
    const linksAfter = listAfter.data.links ?? listAfter.data.graphLinks ?? [];
    assert.equal(linksAfter.some((l) => l.id === linkId), false);
  });

  // =========================================================================
  // F6: Unified File Control Plane & Persistence
  // =========================================================================

  it("[F6-T1-01] exposes identical file identity, owner, scope, and version across company, workspace, and project queries", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const { file } = await uploadNamedProjectFile(actors.collaborator, `unified-scope-${suffix}.txt`, `unified-${suffix}`);

    const queries = [
      `/api/files?level=company&q=${encodeURIComponent(suffix)}`,
      `/api/files?level=workspace&workspaceId=ws-fleet-ops&q=${encodeURIComponent(suffix)}`,
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&q=${encodeURIComponent(suffix)}`,
    ];

    for (const q of queries) {
      const res = await requestJson<{ success?: boolean; files: FileNodeDto[] }>(srv.baseUrl, q, {
        actor: actors.collaborator,
      });
      assert.equal(res.status, 200, `Query ${q} failed: ${res.rawText}`);
      assert.ok(res.data);
      const found = res.data.files.find((f) => f.id === file.id);
      assert.ok(found, `File ${file.id} missing in ${q}`);
      assert.equal(found.ownerActorId, actors.collaborator.actorId);
      assert.equal(found.scope.level, "project");
      assert.equal(found.scope.workspaceId, "ws-fleet-ops");
      assert.equal(found.scope.projectId, "proj-contract-settlement");
      assert.equal(found.version, file.version);
    }
  });

  it("[F6-T1-02] records monotonic FileVersion history across create (v1), edit (v2), and rename (v3)", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const v1Content = `v1-body-${suffix}`;
    const v2Content = `v2-body-${suffix}`;
    const { file } = await uploadNamedProjectFile(actors.collaborator, `versions-a-${suffix}.txt`, v1Content);

    const editRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${file.id}`,
      {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "edit", expectedVersion: 1, content: v2Content },
      }
    );
    assert.equal(editRes.status, 200, editRes.rawText);

    const renameRes = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      `/api/files/${file.id}`,
      {
        method: "PATCH",
        actor: actors.collaborator,
        body: { action: "rename", expectedVersion: 2, name: `versions-b-${suffix}.txt` },
      }
    );
    assert.equal(renameRes.status, 200, renameRes.rawText);

    const detailRes = await requestJson<FileDetailResponse>(
      srv.baseUrl,
      `/api/files/${file.id}`,
      { actor: actors.collaborator }
    );
    assert.equal(detailRes.status, 200, detailRes.rawText);
    assert.ok(detailRes.data);
    assert.equal(detailRes.data.file.version, 3);
    assert.ok(detailRes.data.versions.length >= 3);
    const v1 = detailRes.data.versions.find((v) => v.version === 1);
    const v2 = detailRes.data.versions.find((v) => v.version === 2);
    assert.ok(v1 && v2);
    assert.equal(v1.contentSha256, sha256Hex(v1Content));
    assert.equal(v2.contentSha256, sha256Hex(v2Content));
    assert.equal(v1.authorActorId, actors.collaborator.actorId);
    assert.equal(v2.authorActorId, "actor:root:admin");
  });

  it("[F6-T1-03] records AI agent provenance and anchors file mutations in a verifiable hash-chained ledger", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const content = JSON.stringify({ generated: true, suffix });
    const { file, versions } = await uploadNamedProjectFile(actors.agent, `agent-output-${suffix}.json`, content);

    assert.equal(file.ownerActorId, actors.agent.actorId);
    assert.equal(file.createdByActorType, "agent");
    assert.equal(versions[0].authorActorId, actors.agent.actorId);
    assert.equal(versions[0].contentSha256, sha256Hex(content));
    assert.ok(Number.isInteger(file.provenance.ledgerSequence));

    const opsRes = await requestJson<{
      success: boolean;
      integrity: { valid: boolean; totalEntries: number };
      ledgerEntries: Array<{ sequence: number; type: string; payload: { actorId: string; fileId: string } }>;
    }>(srv.baseUrl, "/api/runtime?section=operations", { actor: actors.executive });
    assert.equal(opsRes.status, 200, opsRes.rawText);
    assert.ok(opsRes.data);
    assert.equal(opsRes.data.integrity.valid, true);
    const entry = opsRes.data.ledgerEntries.find(({ sequence }) => sequence === file.provenance.ledgerSequence);
    assert.equal(entry?.type, "FILE_CREATE_FILE");
    assert.equal(entry.payload.actorId, actors.agent.actorId);
    assert.equal(entry.payload.fileId, file.id);
  });

  it("[F6-T1-04] records verifiable audit and ledger trail across create, edit, share, and soft-delete", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const opsBefore = await requestJson<{
      success: boolean;
      integrity: { valid: boolean; totalEntries: number };
    }>(srv.baseUrl, "/api/runtime?section=operations", { actor: actors.executive });
    assert.equal(opsBefore.status, 200);
    assert.ok(opsBefore.data);
    const countBefore = opsBefore.data.integrity.totalEntries;

    const file = await createSampleFile(actors.collaborator, {
      name: `audit-trail-${suffix}.txt`,
      content: "step-1",
    });

    const editRes = await requestJson(srv.baseUrl, `/api/files/${file.id}`, {
      method: "PATCH",
      actor: actors.collaborator,
      body: { action: "edit", expectedVersion: 1, content: "step-2" },
    });
    assert.equal(editRes.status, 200, editRes.rawText);

    const shareRes = await requestJson(srv.baseUrl, `/api/files/${file.id}/shares`, {
      method: "POST",
      actor: actors.collaborator,
      body: { granteeActorId: actors.viewer.actorId, permissions: ["read"] },
    });
    assert.equal(shareRes.status, 201, shareRes.rawText);

    const delRes = await requestJson(srv.baseUrl, `/api/files/${file.id}`, {
      method: "DELETE",
      actor: actors.collaborator,
    });
    assert.equal(delRes.status, 200, delRes.rawText);

    const opsAfter = await requestJson<{
      success: boolean;
      integrity: { valid: boolean; totalEntries: number };
    }>(srv.baseUrl, "/api/runtime?section=operations", { actor: actors.executive });
    assert.equal(opsAfter.status, 200);
    assert.ok(opsAfter.data);
    assert.equal(opsAfter.data.integrity.valid, true);
    assert.ok(
      opsAfter.data.integrity.totalEntries > countBefore,
      "Expected ledger entries to increase after create/edit/share/delete"
    );
  });

  it("[F6-T1-05] persists FileNode, FileFolder, FileVersion, and FileShareGrant consistently across queries", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const folderRes = await requestJson<{ success?: boolean; folder: { id: string; name: string } }>(
      srv.baseUrl,
      "/api/files/folders",
      {
        method: "POST",
        actor: actors.collaborator,
        body: {
          name: `PersistFolder-${suffix}`,
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(folderRes.status, 201, folderRes.rawText);
    assert.ok(folderRes.data);
    const folderId = folderRes.data.folder.id;

    const file = await createSampleFile(actors.collaborator, {
      name: `persist-file-${suffix}.txt`,
      content: `persist-v1-${suffix}`,
      parentFolderId: folderId,
    });

    const shareRes = await requestJson<{ success?: boolean; share?: { id: string }; grant?: { id: string } }>(
      srv.baseUrl,
      `/api/files/${file.id}/shares`,
      {
        method: "POST",
        actor: actors.collaborator,
        body: { granteeActorId: actors.viewer.actorId, permissions: ["read"] },
      }
    );
    assert.equal(shareRes.status, 201, shareRes.rawText);

    const detail = await requestJson<FileDetailResponse>(
      srv.baseUrl,
      `/api/files/${file.id}`,
      { actor: actors.collaborator }
    );
    assert.equal(detail.status, 200, detail.rawText);
    assert.ok(detail.data);
    assert.equal(detail.data.file.id, file.id);
    assert.ok(detail.data.versions.length >= 1);
    assert.ok(detail.data.shares.some((s) => s.granteeActorId === actors.viewer.actorId));

    const foldersList = await requestJson<{
      success?: boolean;
      folders: Array<{ id: string; name: string }>;
    }>(
      srv.baseUrl,
      "/api/files/folders?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement",
      { actor: actors.collaborator }
    );
    assert.equal(foldersList.status, 200, foldersList.rawText);
    assert.ok(foldersList.data);
    assert.ok(foldersList.data.folders.some((fld) => fld.id === folderId));
  });
});
