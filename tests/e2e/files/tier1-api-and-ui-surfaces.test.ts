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
  name: string;
  category: string;
  provider: string;
  version: number;
}

interface FilesListResponse {
  success?: boolean;
  files: FileNodeDto[];
  folders: Array<{ id: string; name: string }>;
  total: number;
  scope: {
    level: string;
    companyId: string;
    workspaceId?: string;
    projectId?: string;
  };
}

interface CoreFilesResponse {
  fileList: Array<{ id: string; name: string; version: number }>;
  folders: Array<{ id: string; name: string }>;
  canUpload: boolean;
}

interface FileDetailResponse {
  success?: boolean;
  file: FileNodeDto;
  versions: Array<{ id: string; version: number; contentSha256: string }>;
  shares: Array<{ id: string }>;
  graphLinks: Array<{ id: string; targetType: string; targetId: string }>;
  deploymentBindings: Array<{ id: string }>;
}

interface ChannelDto {
  id: string;
  name: string;
  slug: string;
  enabled: boolean;
  order: number;
}

describe("Tier 1 (F10-F13): HTTP/Streaming API, Vetted UI Registry, Workbench & Three-Level Views", () => {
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
  // F10: Fail-Closed Authenticated HTTP & Streaming API
  // =========================================================================

  it("[F10-T1-01] returns canonical { files, folders, total, scope } payload from GET /api/files", async () => {
    const srv = getServer();
    const res = await requestJson<FilesListResponse>(srv.baseUrl, "/api/files?level=company", {
      actor: actors.executive,
    });

    assert.equal(res.status, 200, res.rawText);
    assert.ok(res.data);
    assert.ok(Array.isArray(res.data.files));
    assert.ok(Array.isArray(res.data.folders));
    assert.equal(typeof res.data.total, "number");
    assert.ok(res.data.total >= res.data.files.length);
    assert.ok(res.data.scope);
    assert.equal(res.data.scope.level, "company");
    assert.equal(res.data.scope.companyId, "company-atlas");
  });

  it("[F10-T1-02] returns composite { file, versions, shares, graphLinks, deploymentBindings } from GET /api/files/[fileId]", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const created = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `detail-${suffix}.txt`,
          content: `detail-body-${suffix}`,
          category: "document",
          provider: "managed_cas_local",
          level: "company",
        },
      }
    );
    assert.equal(created.status, 201, created.rawText);
    assert.ok(created.data);

    const detail = await requestJson<FileDetailResponse>(
      srv.baseUrl,
      `/api/files/${created.data.file.id}`,
      { actor: actors.executive }
    );
    assert.equal(detail.status, 200, detail.rawText);
    assert.ok(detail.data);
    assert.equal(detail.data.file.id, created.data.file.id);
    assert.ok(Array.isArray(detail.data.versions) && detail.data.versions.length >= 1);
    assert.ok(Array.isArray(detail.data.shares));
    assert.ok(Array.isArray(detail.data.graphLinks));
    assert.ok(Array.isArray(detail.data.deploymentBindings));
  });

  it("[F10-T1-03] emits Content-Type, Content-Disposition (attachment vs inline), ETag, X-Content-Sha256, and Accept-Ranges", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const bodyText = `http-headers-check-${suffix}-0123456789`;
    const expectedSha = sha256Hex(bodyText);

    const created = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `headers-${suffix}.txt`,
          content: bodyText,
          mimeType: "text/plain",
          category: "document",
          provider: "managed_cas_local",
          level: "company",
        },
      }
    );
    assert.equal(created.status, 201, created.rawText);
    assert.ok(created.data);
    const fileId = created.data.file.id;

    const dlAttachment = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.executive,
    });
    assert.equal(dlAttachment.status, 200);
    assert.ok(dlAttachment.headers.get("content-type")?.includes("text/plain"));
    assert.ok(dlAttachment.headers.get("content-disposition")?.includes("attachment"));
    assert.ok(dlAttachment.headers.get("etag"));
    assert.equal(dlAttachment.headers.get("x-content-sha256"), expectedSha);
    assert.equal(dlAttachment.headers.get("accept-ranges"), "bytes");

    const dlInline = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content?inline=1`, {
      actor: actors.executive,
    });
    assert.equal(dlInline.status, 200);
    assert.ok(dlInline.headers.get("content-disposition")?.includes("inline"));

    const dlRange = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content`, {
      actor: actors.executive,
      headers: { Range: "bytes=0-9" },
    });
    assert.equal(dlRange.status, 206);
    assert.equal(dlRange.body.toString("utf8"), bodyText.slice(0, 10));
  });

  it("[F10-T1-04] accepts both multipart/form-data and application/json on POST /api/files returning 201 { file, version }", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const mp = await uploadMultipart<{
      success?: boolean;
      file?: FileNodeDto;
      version?: { version: number; contentSha256: string };
    }>(srv.baseUrl, "/api/files", {
      actor: actors.collaborator,
      fields: {
        name: `mp-${suffix}.txt`,
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        category: "document",
        provider: "managed_cas_local",
      },
      files: [{ fieldName: "file", filename: `mp-${suffix}.txt`, content: Buffer.from(`mp-${suffix}`) }],
    });
    assert.equal(mp.status, 201, mp.rawText);
    assert.ok(mp.data, `Expected JSON response for multipart upload: ${mp.rawText}`);
    assert.ok(mp.data.file?.id, `Expected file.id in multipart response: ${mp.rawText}`);
    assert.ok(mp.data.version, `Expected version in multipart response: ${mp.rawText}`);
    assert.equal(mp.data.version.version, 1);

    const js = await requestJson<{
      success?: boolean;
      file?: FileNodeDto;
      version?: { version: number; contentSha256: string };
    }>(srv.baseUrl, "/api/files", {
      method: "POST",
      actor: actors.collaborator,
      body: {
        name: `js-${suffix}.json`,
        content: JSON.stringify({ suffix }),
        mimeType: "application/json",
        category: "dataset",
        provider: "managed_cas_local",
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      },
    });
    assert.equal(js.status, 201, js.rawText);
    assert.ok(js.data, `Expected JSON response for JSON create: ${js.rawText}`);
    assert.ok(js.data.file?.id, `Expected file.id in JSON create response: ${js.rawText}`);
    assert.ok(js.data.version, `Expected version in JSON create response: ${js.rawText}`);
    assert.equal(js.data.version.version, 1);
  });

  it("[F10-T1-05] resolves omitted company ID from the named credential and isolates tenants", async () => {
    const srv = getServer();
    const founderHeaders = { authorization: `Bearer ${actors.signedFounder.accessKey}` };
    const ownerScope = new URLSearchParams({
      workspaceId: actors.signedTenant.workspaceId, projectId: actors.signedTenant.projectId,
    });
    const name = `default-tenant-${randomUUID()}.txt`;
    const upload = await requestJson<{ id: string }>(srv.baseUrl, `/api/core/files?${ownerScope}&name=${name}`, {
      method: "POST",
      headers: { ...founderHeaders, "content-type": "application/octet-stream" },
      body: Buffer.from("Recorded in the signed actor's company"),
    });
    assert.equal(upload.status, 201, upload.rawText);
    const fileId = upload.data?.id;
    assert.ok(fileId);

    const ownList = await requestJson<CoreFilesResponse>(srv.baseUrl, `/api/core/files?${ownerScope}`, { headers: founderHeaders });
    assert.equal(ownList.status, 200, ownList.rawText);
    assert.ok(ownList.data?.fileList.some((file) => file.id === fileId && file.name === name));

    const atlasList = await requestJson<CoreFilesResponse>(srv.baseUrl, "/api/core/files", {
      headers: { authorization: `Bearer ${actors.executive.accessKey}` },
    });
    assert.equal(atlasList.status, 200, atlasList.rawText);
    assert.ok(atlasList.data);
    assert.equal(atlasList.data.fileList.some((file) => file.id === fileId), false);
    const forcedTenant = await requestJson(srv.baseUrl, "/api/core/files?companyId=company-atlas", { headers: founderHeaders });
    assert.equal(forcedTenant.status, 404, forcedTenant.rawText);
  });

  // =========================================================================
  // F11: Vetted React UI Registry & Primitives
  // =========================================================================

  it("[F11-T1-01] serves Company /files SSR page with HTTP 200, valid HTML, and zero Next.js error boundaries", async () => {
    const srv = getServer();
    const res = await requestRaw(srv.baseUrl, "/files", { actor: actors.executive, redirect: "manual" });
    const html = res.body.toString("utf8");

    assert.equal(res.status, 200, `Expected 200 on /files, got ${res.status}`);
    assert.ok(res.headers.get("content-type")?.includes("text/html"));
    assert.ok(html.includes("<!DOCTYPE html>") || html.includes("<html"));
    assert.match(html, /\/_next\/static\/chunks\/app\/files\/page(?:-[^"/]+)?\.js/);
    assert.equal(html.includes("__next_error__"), false, "Unexpected __next_error__ on /files");
    assert.equal(html.includes("Application error:"), false, "Unexpected Application error on /files");
  });

  it("[F11-T1-02] serves Workspace /workspaces/ws-fleet-ops?tab=files SSR page with HTTP 200 and zero errors", async () => {
    const srv = getServer();
    const res = await requestRaw(srv.baseUrl, "/workspaces/ws-fleet-ops?tab=files", { actor: actors.executive, redirect: "manual" });
    const html = res.body.toString("utf8");

    assert.equal(res.status, 200);
    assert.ok(res.headers.get("content-type")?.includes("text/html"));
    assert.equal(html.includes("__next_error__"), false);
    assert.equal(html.includes("Application error:"), false);
  });

  it("[F11-T1-03] serves Project /projects/contract-settlement?channel=files SSR page with HTTP 200 and zero errors", async () => {
    const srv = getServer();
    const res = await requestRaw(srv.baseUrl, "/projects/contract-settlement?channel=files", { actor: actors.executive, redirect: "manual" });
    const html = res.body.toString("utf8");

    assert.equal(res.status, 200);
    assert.ok(res.headers.get("content-type")?.includes("text/html"));
    assert.equal(html.includes("__next_error__"), false);
    assert.equal(html.includes("Application error:"), false);
  });

  it("[F11-T1-04] serves compiled CSS stylesheet referenced by /files containing Econara design tokens", async () => {
    const srv = getServer();
    const pageRes = await requestRaw(srv.baseUrl, "/files", { actor: actors.executive, redirect: "manual" });
    assert.equal(pageRes.status, 200);
    const html = pageRes.body.toString("utf8");

    const cssMatches = html.match(/href="(\/_next\/static\/css\/[^"]+)"/g) ?? [];
    const firstCssTag = cssMatches[0];
    assert.ok(firstCssTag, "Expected at least one /_next/static/css/*.css link in /files HTML");

    const firstHrefMatch = firstCssTag.match(/href="([^"]+)"/);
    assert.ok(firstHrefMatch && firstHrefMatch[1]);
    const cssPath = firstHrefMatch[1].replace(/&amp;/g, "&");

    const cssRes = await requestRaw(srv.baseUrl, cssPath);
    assert.equal(cssRes.status, 200, `Failed fetching CSS ${cssPath}`);
    const cssText = cssRes.body.toString("utf8");
    assert.ok(cssText.length > 0);
    assert.ok(
      cssText.includes("--bg-") || cssText.includes("--accent") || cssText.includes("--border"),
      "Expected Econara CSS design tokens in compiled stylesheet"
    );
  });

  it("[F11-T1-05] serves Next.js client JavaScript bundle chunks referenced by /files with HTTP 200", async () => {
    const srv = getServer();
    const pageRes = await requestRaw(srv.baseUrl, "/files", { actor: actors.executive, redirect: "manual" });
    assert.equal(pageRes.status, 200);
    const html = pageRes.body.toString("utf8");

    const scriptMatches = html.match(/src="(\/_next\/static\/chunks\/[^"]+)"/g) ?? [];
    const firstScriptTag = scriptMatches[0];
    assert.ok(firstScriptTag, "Expected /_next/static/chunks/*.js script tags in /files HTML");

    const firstSrcMatch = firstScriptTag.match(/src="([^"]+)"/);
    assert.ok(firstSrcMatch && firstSrcMatch[1]);
    const chunkPath = firstSrcMatch[1].replace(/&amp;/g, "&");

    const chunkRes = await requestRaw(srv.baseUrl, chunkPath);
    assert.equal(chunkRes.status, 200, `Failed fetching JS chunk ${chunkPath}`);
    assert.ok(chunkRes.body.length > 0);
  });

  // =========================================================================
  // F12: Unified Files Workbench UI (API Backing Contracts)
  // =========================================================================

  it("[F12-T1-01] delivers workbench data (/api/files + /api/files/sources) with implemented vs planned descriptors", async () => {
    const srv = getServer();
    const [filesRes, sourcesRes] = await Promise.all([
      requestJson<FilesListResponse>(srv.baseUrl, "/api/files?level=company", {
        actor: actors.executive,
      }),
      requestJson<{
        success?: boolean;
        sources: Array<{ provider: string; implementationStatus: string }>;
        providerDescriptors: Array<{ provider: string; implementationStatus: string }>;
      }>(srv.baseUrl, "/api/files/sources", { actor: actors.executive }),
    ]);

    assert.equal(filesRes.status, 200, filesRes.rawText);
    assert.ok(filesRes.data);
    assert.ok(Array.isArray(filesRes.data.files));
    assert.ok(Array.isArray(filesRes.data.folders));

    assert.equal(sourcesRes.status, 200, sourcesRes.rawText);
    assert.ok(sourcesRes.data);
    assert.ok(Array.isArray(sourcesRes.data.providerDescriptors));
    assert.ok(
      sourcesRes.data.providerDescriptors.some((d) => d.implementationStatus === "implemented")
    );
    assert.ok(
      sourcesRes.data.providerDescriptors.some((d) => d.implementationStatus === "planned")
    );
  });

  it("[F12-T1-02] serves inline preview content and version diff payload for workbench inspector", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-wb-${suffix}`;

    const created = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.developer,
        body: {
          name: `wb-preview-${suffix}.ts`,
          content: "const x = 1;\n",
          mimeType: "text/typescript",
          category: "source_code",
          provider: "git_repo",
          repoId,
          branch: "main",
          repoPath: "src/preview.ts",
          commitMessage: "v1 preview",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(created.status, 201, created.rawText);
    assert.ok(created.data);
    const fileId = created.data.file.id;

    const edited = await requestJson(srv.baseUrl, `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.developer,
      body: {
        action: "edit",
        expectedVersion: 1,
        content: "const x = 2;\n",
        commitMessage: "v2 preview",
      },
    });
    assert.equal(edited.status, 200);

    const inlineRes = await requestRaw(srv.baseUrl, `/api/files/${fileId}/content?inline=1`, {
      actor: actors.developer,
    });
    assert.equal(inlineRes.status, 200);
    assert.ok(inlineRes.headers.get("content-disposition")?.includes("inline"));
    assert.equal(inlineRes.body.toString("utf8"), "const x = 2;\n");

    const diffRes = await requestJson<{
      success?: boolean;
      versions: Array<{ version: number }>;
      diffs?: Array<{ patch?: string }>;
      diff?: { patch?: string };
    }>(srv.baseUrl, `/api/files/${fileId}/versions?fromVersion=1&toVersion=2`, {
      actor: actors.developer,
    });
    assert.equal(diffRes.status, 200, diffRes.rawText);
    assert.ok(diffRes.data);
    const patch = diffRes.data.diff?.patch ?? diffRes.data.diffs?.[0]?.patch ?? "";
    assert.ok(patch.includes("-const x = 1;") && patch.includes("+const x = 2;"));
  });

  it("[F12-T1-03] supports combined cmdk search q, category, and provider filters for sortable table rows", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const repoId = `repo-cmdk-${suffix}`;

    const created = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.developer,
        body: {
          name: `cmdk-target-${suffix}.ts`,
          content: "export const CMDK = true;\n",
          category: "source_code",
          provider: "git_repo",
          repoId,
          branch: "main",
          repoPath: `src/cmdk-${suffix}.ts`,
          commitMessage: "cmdk search fixture",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(created.status, 201, created.rawText);
    assert.ok(created.data);

    const searchRes = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?q=${encodeURIComponent(`cmdk-target-${suffix}`)}&category=source_code&provider=git_repo`,
      { actor: actors.developer }
    );
    assert.equal(searchRes.status, 200, searchRes.rawText);
    assert.ok(searchRes.data);
    assert.equal(searchRes.data.files.length, 1);
    assert.equal(searchRes.data.files[0].id, created.data.file.id);
  });

  it("[F12-T1-04] returns unified inspector drawer bindings (versions, shares, graphLinks, deploymentBindings)", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);
    const content = `inspector-${suffix}`;

    const created = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `inspector-${suffix}.json`,
          content,
          category: "artifact",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(created.status, 201, created.rawText);
    assert.ok(created.data);
    const fileId = created.data.file.id;

    const linkRes = await requestJson(srv.baseUrl, `/api/files/${fileId}/links`, {
      method: "POST",
      actor: actors.executive,
      body: {
        targetType: "ontology_unit",
        targetId: "USD",
        relation: "GOVERNED_BY_ONTOLOGY",
        verifyTarget: true,
      },
    });
    assert.equal(linkRes.status, 201, linkRes.rawText);

    const depRes = await requestJson(srv.baseUrl, "/api/deployments", {
      method: "POST",
      actor: actors.executive,
      body: {
        projectId: "proj-contract-settlement",
        workspaceId: "ws-fleet-ops",
        name: `inspector-dep-${suffix}`,
        targetEnv: "staging",
        sourceFileId: fileId,
        pinnedContentSha256: sha256Hex(content),
        pinnedVersion: 1,
      },
    });
    assert.equal(depRes.status, 201, depRes.rawText);

    const detailRes = await requestJson<FileDetailResponse>(
      srv.baseUrl,
      `/api/files/${fileId}`,
      { actor: actors.executive }
    );
    assert.equal(detailRes.status, 200, detailRes.rawText);
    assert.ok(detailRes.data);
    assert.ok(detailRes.data.versions.length >= 1);
    assert.ok(detailRes.data.graphLinks.some((l) => l.targetId === "USD"));
    assert.ok(detailRes.data.deploymentBindings.length >= 1);
  });

  it("[F12-T1-05] serves all five workbench organizational view tabs cleanly with HTTP 200", async () => {
    const srv = getServer();
    const views = ["all", "workspaces_tree", "generated_outputs", "shared_with_me", "trash"];
    for (const view of views) {
      const res = await requestJson<FilesListResponse>(
        srv.baseUrl,
        `/api/files?view=${encodeURIComponent(view)}`,
        { actor: actors.executive }
      );
      assert.equal(res.status, 200, `Expected 200 for view=${view}: ${res.rawText}`);
      assert.ok(res.data);
      assert.ok(Array.isArray(res.data.files));
      assert.equal(typeof res.data.total, "number");
    }
  });

  // =========================================================================
  // F13: Three-Level Scoped UI & Auth Wiring
  // =========================================================================

  it("[F13-T1-01] exposes enabled Files channel (slug: 'files') on seeded projects", async () => {
    const srv = getServer();
    for (const projectId of ["proj-contract-settlement", "proj-route-eu"]) {
      const res = await requestJson<{
        success: boolean;
        channels: ChannelDto[];
      }>(srv.baseUrl, `/api/hierarchy/projects/${projectId}/channels`, { actor: actors.executive });
      assert.equal(res.status, 200, res.rawText);
      assert.ok(res.data);
      const filesChannel = res.data.channels.find((c) => c.slug === "files");
      assert.ok(filesChannel, `Expected files channel on ${projectId}`);
      assert.equal(filesChannel.enabled, true);
    }
  });

  it("[F13-T1-02] enforces three-level containment: project file surfaces in project, workspace, and company without cross-workspace bleed", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const created = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `proj-contained-${suffix}.txt`,
          content: `contained-${suffix}`,
          category: "document",
          provider: "managed_cas_local",
          level: "project",
          workspaceId: "ws-fleet-ops",
          projectId: "proj-contract-settlement",
        },
      }
    );
    assert.equal(created.status, 201, created.rawText);
    assert.ok(created.data);
    const fileId = created.data.file.id;

    for (const visibleQuery of [
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&q=${suffix}`,
      `/api/files?level=workspace&workspaceId=ws-fleet-ops&q=${suffix}`,
      `/api/files?level=company&q=${suffix}`,
    ]) {
      const res = await requestJson<FilesListResponse>(srv.baseUrl, visibleQuery, {
        actor: actors.executive,
      });
      assert.equal(res.status, 200, res.rawText);
      assert.ok(res.data?.files.some((f) => f.id === fileId), `Missing in ${visibleQuery}`);
    }

    for (const isolatedQuery of [
      `/api/files?level=workspace&workspaceId=ws-emea-ops&q=${suffix}`,
      `/api/files?level=project&workspaceId=ws-emea-ops&projectId=proj-route-eu&q=${suffix}`,
    ]) {
      const res = await requestJson<FilesListResponse>(srv.baseUrl, isolatedQuery, {
        actor: actors.executive,
      });
      assert.equal(res.status, 200, res.rawText);
      assert.equal(res.data?.files.some((f) => f.id === fileId), false, `Leaked into ${isolatedQuery}`);
    }
  });

  it("[F13-T1-03] keeps workspace-level file in workspace and company views while excluding it from child project views", async () => {
    const srv = getServer();
    const suffix = randomUUID().slice(0, 8);

    const created = await requestJson<{ success?: boolean; file: FileNodeDto }>(
      srv.baseUrl,
      "/api/files",
      {
        method: "POST",
        actor: actors.executive,
        body: {
          name: `ws-only-${suffix}.txt`,
          content: `ws-only-${suffix}`,
          category: "policy",
          provider: "managed_cas_local",
          level: "workspace",
          workspaceId: "ws-fleet-ops",
        },
      }
    );
    assert.equal(created.status, 201, created.rawText);
    assert.ok(created.data);
    const fileId = created.data.file.id;

    const wsView = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=workspace&workspaceId=ws-fleet-ops&q=${suffix}`,
      { actor: actors.executive }
    );
    assert.equal(wsView.status, 200);
    assert.ok(wsView.data?.files.some((f) => f.id === fileId));

    const coView = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=company&q=${suffix}`,
      { actor: actors.executive }
    );
    assert.equal(coView.status, 200);
    assert.ok(coView.data?.files.some((f) => f.id === fileId));

    const projView = await requestJson<FilesListResponse>(
      srv.baseUrl,
      `/api/files?level=project&workspaceId=ws-fleet-ops&projectId=proj-contract-settlement&q=${suffix}`,
      { actor: actors.executive }
    );
    assert.equal(projView.status, 200);
    assert.equal(projView.data?.files.some((f) => f.id === fileId), false);
  });

  it("[F13-T1-04] renders Project #files channel SSR and round-trips authorized channel updates cleanly", async () => {
    const srv = getServer();

    const ssrRes = await requestRaw(srv.baseUrl, "/projects/contract-settlement?channel=files", { actor: actors.executive, redirect: "manual" });
    assert.equal(ssrRes.status, 200);

    const beforeRes = await requestJson<{ success: boolean; channels: ChannelDto[] }>(
      srv.baseUrl,
      "/api/hierarchy/projects/proj-contract-settlement/channels",
      { headers: { authorization: `Bearer ${actors.executive.accessKey}` } }
    );
    assert.equal(beforeRes.status, 200);
    assert.ok(beforeRes.data);
    const originalChannels = beforeRes.data.channels;
    const filesCh = originalChannels.find((c) => c.slug === "files");
    assert.ok(filesCh);

    const updatedChannels = originalChannels.map((c) =>
      c.slug === "files" ? { ...c, name: "Files & Artifacts" } : c
    );
    let primaryErr: unknown = null;
    try {
      const patchRes = await requestJson<{ success: boolean; channels: ChannelDto[] }>(
        srv.baseUrl,
        "/api/hierarchy/projects/proj-contract-settlement/channels",
        {
          method: "POST",
          headers: { authorization: `Bearer ${actors.executive.accessKey}` },
          body: { channels: updatedChannels },
        }
      );
      assert.equal(patchRes.status, 200, patchRes.rawText);
      assert.ok(patchRes.data);
      assert.equal(
        patchRes.data.channels.find((c) => c.slug === "files")?.name,
        "Files & Artifacts"
      );
    } catch (err) {
      primaryErr = err;
      throw err;
    } finally {
      // Always restore original channel configuration
      const restoreRes = await requestJson<{ success: boolean }>(
        srv.baseUrl,
        "/api/hierarchy/projects/proj-contract-settlement/channels",
        {
          method: "POST",
          headers: { authorization: `Bearer ${actors.executive.accessKey}` },
          body: { channels: originalChannels },
        }
      );
      if (!primaryErr) {
        assert.equal(restoreRes.status, 200, restoreRes.rawText);
      }
    }
  });

  it("[F13-T1-05] reveals only the named actor's hierarchy and enforces read-only project access", async () => {
    const srv = getServer();
    const viewer = { authorization: `Bearer ${actors.viewer.accessKey}` };
    const executive = { authorization: `Bearer ${actors.executive.accessKey}` };
    type HierarchyResponse = {
      workspaces: Array<{ id: string }>;
      projects: Array<{ id: string }>;
      permissions: { administer: boolean; viewCompany: boolean; manageProjects: string[] };
    };
    const [adminHierarchy, viewerHierarchy] = await Promise.all([
      requestJson<HierarchyResponse>(srv.baseUrl, "/api/core/hierarchy", { headers: executive }),
      requestJson<HierarchyResponse>(srv.baseUrl, "/api/core/hierarchy", { headers: viewer }),
    ]);
    assert.equal(adminHierarchy.status, 200, adminHierarchy.rawText);
    assert.equal(viewerHierarchy.status, 200, viewerHierarchy.rawText);
    assert.ok(adminHierarchy.data?.permissions.administer);
    assert.ok(adminHierarchy.data.projects.some(({ id }) => id === "proj-contract-settlement"));
    assert.ok(viewerHierarchy.data);
    assert.equal(viewerHierarchy.data.permissions.administer, false);
    assert.equal(viewerHierarchy.data.permissions.viewCompany, false);
    assert.deepEqual(viewerHierarchy.data.permissions.manageProjects, []);
    assert.deepEqual(viewerHierarchy.data.workspaces.map(({ id }) => id), ["ws-emea-ops"]);
    assert.deepEqual(viewerHierarchy.data.projects.map(({ id }) => id), ["proj-route-eu"]);

    const ownProject = "/api/core/files?workspaceId=ws-emea-ops&projectId=proj-route-eu";
    const ownRead = await requestJson<CoreFilesResponse>(srv.baseUrl, ownProject, { headers: viewer });
    assert.equal(ownRead.status, 200, ownRead.rawText);
    assert.equal(ownRead.data?.canUpload, false);
    const ownWrite = await requestJson(srv.baseUrl, `${ownProject}&name=viewer-denied.txt`, {
      method: "POST",
      headers: { ...viewer, "content-type": "application/octet-stream" },
      body: Buffer.from("Access requires project write permission."),
    });
    assert.equal(ownWrite.status, 403, ownWrite.rawText);
    const crossRead = await requestJson(srv.baseUrl, "/api/core/files?workspaceId=ws-fleet-ops&projectId=proj-contract-settlement", {
      headers: viewer,
    });
    assert.equal(crossRead.status, 403, crossRead.rawText);
  });
});
