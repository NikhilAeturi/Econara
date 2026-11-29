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
  type TestActorsBundle,
  uploadMultipart,
} from "./_harness";

interface FileNodeDTO {
  id: string;
  companyId: string;
  name: string;
  version: number;
}

interface FilesListResponse {
  success?: boolean;
  error?: string;
  files?: FileNodeDTO[];
  folders?: Array<{ id: string; name: string }>;
  total?: number;
  scope?: { level: string; companyId: string; workspaceId?: string; projectId?: string };
}

interface FileCreateResponse {
  success?: boolean;
  error?: string;
  file?: FileNodeDTO;
}

interface ErrorResponse {
  success?: boolean;
  error?: string;
  code?: string;
}

describe("Tier 2 BVA & Security: HTTP/Streaming API & 3-Level UI Surfaces (F10–F13)", () => {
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

  // ── F10: Fail-Closed Authenticated HTTP & Streaming API ──

  it("[F10-T2-01] rejects unauthenticated File and deployment requests even with actor headers", async () => {
    const suffix = randomUUID().slice(0, 8);
    const seedRes = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `auth-probe-${suffix}.txt`,
        content: "probe",
      },
    });
    assert.equal(seedRes.status, 201, `Seed file create failed: ${seedRes.rawText}`);
    assert.ok(seedRes.data?.file?.id);
    const fileId = seedRes.data.file.id;

    const unauthCalls: Array<{ method: string; path: string; body?: unknown }> = [
      { method: "GET", path: "/api/core/files" },
      { method: "GET", path: "/api/files" },
      { method: "GET", path: `/api/files/${fileId}/download` },
      { method: "POST", path: "/api/files", body: { level: "company", name: "x.txt", content: "x" } },
      { method: "GET", path: `/api/files/${fileId}` },
      { method: "PATCH", path: `/api/files/${fileId}`, body: { action: "rename", expectedVersion: 1, name: "y.txt" } },
      { method: "DELETE", path: `/api/files/${fileId}` },
      { method: "GET", path: `/api/files/${fileId}/content` },
      { method: "POST", path: `/api/files/${fileId}/copy`, body: { newName: "copy.txt" } },
      { method: "GET", path: `/api/files/${fileId}/versions` },
      { method: "GET", path: `/api/files/${fileId}/shares` },
      { method: "GET", path: `/api/files/${fileId}/links` },
      { method: "GET", path: "/api/files/folders" },
      { method: "GET", path: "/api/files/sources" },
      { method: "GET", path: "/api/deployments?projectId=proj-contract-settlement" },
      { method: "POST", path: "/api/deployments", body: { projectId: "proj-contract-settlement", name: "unauth", targetEnv: "staging", pinnedContentSha256: "a".repeat(64), pinnedVersion: 1 } },
    ];

    for (const call of unauthCalls) {
      const res = await requestJson<ErrorResponse>(baseUrl(), call.path, {
        method: call.method,
        headers: { "x-actor-id": actors.executive.actorId, "x-company-id": actors.executive.companyId },
        body: call.body,
      });
      assert.equal(
        res.status,
        401,
        `Expected 401 on unauthenticated ${call.method} ${call.path}, got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data, `Expected JSON 401 error on ${call.method} ${call.path}`);
      assert.equal(typeof res.data.error, "string");
    }
  });

  it("[F10-T2-02] binds the named credential to its tenant and reserves compatibility endpoints for the operator", async () => {
    const named = { authorization: `Bearer ${actors.executive.accessKey}` };
    const deniedCompatibility = await requestJson<ErrorResponse>(baseUrl(), "/api/files", { headers: named });
    assert.equal(deniedCompatibility.status, 403, deniedCompatibility.rawText);
    assert.equal(typeof deniedCompatibility.data?.error, "string");

    const wrongCompany = await requestJson<ErrorResponse>(
      baseUrl(), `/api/core/files?companyId=${encodeURIComponent(actors.crossCompany.companyId)}`, { headers: named }
    );
    assert.equal(wrongCompany.status, 404, wrongCompany.rawText);
    assert.equal(typeof wrongCompany.data?.error, "string");

    const ownCompany = await requestJson<{ companyId: string }>(baseUrl(), "/api/core/hierarchy", {
      headers: { ...named, "x-company-id": actors.crossCompany.companyId },
    });
    assert.equal(ownCompany.status, 200, ownCompany.rawText);
    assert.equal(ownCompany.data?.companyId, actors.executive.companyId);
  });

  it("[F10-T2-03] returns structured 400 JSON error on malformed JSON request bodies", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "company",
        name: `malformed-target-${suffix}.txt`,
        content: "ok",
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const endpoints: Array<{ method: string; path: string }> = [
      { method: "POST", path: "/api/files" },
      { method: "PATCH", path: `/api/files/${fileId}` },
      { method: "POST", path: "/api/files/folders" },
      { method: "POST", path: "/api/files/sources" },
      { method: "POST", path: "/api/deployments" },
    ];

    for (const ep of endpoints) {
      const res = await requestJson<ErrorResponse>(baseUrl(), ep.path, {
        method: ep.method,
        actor: actors.executive,
        headers: { "content-type": "application/json" },
        body: "{not-valid-json",
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for malformed JSON on ${ep.method} ${ep.path}, got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data, `Expected JSON 400 error on ${ep.method} ${ep.path}`);
      assert.equal(res.data.success, false);
    }
  });

  it("[F10-T2-04] rejects malformed or unparseable x-capbac-token header cleanly without 500 (401/403)", async () => {
    const corruptTokens = ["not.a.valid.token", "eyJub3QiOiJ0b2tlbiJ9", "{broken-json"];

    for (const badToken of corruptTokens) {
      const res = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
        actor: actors.executive,
        headers: { "x-capbac-token": badToken },
      });
      assert.equal(res.status, 401, res.rawText);
      assert.equal(res.data?.code, "ERR_CAPBAC_TOKEN");
    }
  });

  it("rejects fabricated provenance and validates the actual Files upload bytes", async () => {
    const suffix = randomUUID().slice(0, 8);
    const name = `ingest-${suffix}.txt`;
    const create = (body: Record<string, unknown>) => requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST", actor: actors.executive, body: { name, ...body },
    });
    for (const invalid of [{}, { contentBase64: "$invalid$" }, { content: "authored", generatedByCapability: "fabricated" }]) {
      const response = await create(invalid);
      assert.equal(response.status, 400, response.rawText);
    }
    const wrongHash = await create({ content: "authored", expectedSha256: "f".repeat(64) });
    assert.equal(wrongHash.status, 422, wrongHash.rawText);
    const artifact = await create({ content: "", category: "artifact" });
    assert.equal(artifact.status, 201, artifact.rawText);
    const fileId = artifact.data?.file?.id;
    assert.ok(fileId);
    assert.equal((await requestRaw(baseUrl(), `/api/files/${fileId}/content`, { actor: actors.executive })).body.length, 0);
    const generated = await requestJson<{ files: Array<{ id: string }> }>(baseUrl(), `/api/files?view=generated_outputs&q=${suffix}`, { actor: actors.executive });
    assert.equal(generated.status, 200, generated.rawText);
    assert.deepEqual(generated.data?.files, []);
  });

  it("[F10-T2-05] rejects missing ?shareId / ?linkId on DELETE and unknown PATCH action (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "company",
        name: `bad-params-${suffix}.txt`,
        content: "params",
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    const missingShareId = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${fileId}/shares`,
      { method: "DELETE", actor: actors.executive }
    );
    assert.equal(
      missingShareId.status,
      400,
      `Expected 400 when DELETE /shares omits ?shareId, got ${missingShareId.status}: ${missingShareId.rawText}`
    );

    const missingLinkId = await requestJson<ErrorResponse>(
      baseUrl(),
      `/api/files/${fileId}/links`,
      { method: "DELETE", actor: actors.executive }
    );
    assert.equal(
      missingLinkId.status,
      400,
      `Expected 400 when DELETE /links omits ?linkId, got ${missingLinkId.status}: ${missingLinkId.rawText}`
    );

    const badAction = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}`, {
      method: "PATCH",
      actor: actors.executive,
      body: {
        action: "unknown_patch_action",
        expectedVersion: 1,
      },
    });
    assert.equal(
      badAction.status,
      400,
      `Expected 400 for invalid PATCH action, got ${badAction.status}: ${badAction.rawText}`
    );
    assert.ok(badAction.data);
    assert.equal(badAction.data.success, false);
  });

  // ── F11: Vetted React UI Registry & Primitives ──

  it("[F11-T2-01] returns clean 404 HTML page for unknown /files subroute without 500 error", async () => {
    const validRes = await requestRaw(baseUrl(), "/files", { actor: actors.executive, redirect: "manual" });
    assert.equal(validRes.status, 200, "Baseline /files route must return 200");

    const unknownRes = await requestRaw(
      baseUrl(),
      `/files/nonexistent-subroute-${randomUUID().slice(0, 8)}`,
      { actor: actors.executive, redirect: "manual" }
    );
    assert.equal(unknownRes.status, 404, `Expected 404 for unknown /files subroute, got ${unknownRes.status}`);
    const html = unknownRes.body.toString("utf8");
    assert.ok(
      html.includes("<!DOCTYPE html") || html.includes("<html"),
      "Expected HTML document for Next.js 404 page"
    );
    assert.equal(html.includes("Internal Server Error"), false);
  });

  it("[F11-T2-02] handles nonexistent workspaceId on ?tab=files without returning 500 Internal Server Error", async () => {
    const res = await requestRaw(
      baseUrl(),
      `/workspaces/ws-nonexistent-${randomUUID().slice(0, 8)}?tab=files`,
      { actor: actors.executive, redirect: "manual" }
    );
    assert.ok(
      res.status === 200 || res.status === 404,
      `Expected 200 or 404 for unknown workspace ?tab=files, got ${res.status}`
    );
    const html = res.body.toString("utf8");
    assert.equal(html.includes("Internal Server Error"), false);
    assert.equal(html.includes("Application error:"), false);
  });

  it("[F11-T2-03] handles nonexistent project channel query without crashing SSR (never 500)", async () => {
    const res = await requestRaw(
      baseUrl(),
      `/projects/contract-settlement?channel=nonexistent-${randomUUID().slice(0, 6)}`,
      { actor: actors.executive, redirect: "manual" }
    );
    assert.ok(
      res.status === 200 || res.status === 404,
      `Expected 200 or 404 for unknown project channel, got ${res.status}`
    );
    const html = res.body.toString("utf8");
    assert.equal(html.includes("Application error:"), false);
    assert.equal(html.includes("Internal Server Error"), false);
  });

  it("[F11-T2-04] escapes malicious script query parameters on /files SSR route (XSS guard)", async () => {
    const xssPayload = "<script>alert('econara-xss')</script>";
    const res = await requestRaw(baseUrl(), `/files?q=${encodeURIComponent(xssPayload)}`, { actor: actors.executive, redirect: "manual" });
    assert.equal(res.status, 200, `Expected 200 on /files with query param, got ${res.status}`);
    const html = res.body.toString("utf8");
    assert.equal(
      html.includes("<script>alert('econara-xss')</script>"),
      false,
      "Raw unescaped <script> tag from query string must NEVER appear in SSR HTML"
    );
  });

  it("[F11-T2-05] renders secondary seeded workspace and project file surfaces without SSR errors", async () => {
    const wsRes = await requestRaw(baseUrl(), "/workspaces/ws-emea-ops?tab=files", { actor: actors.executive, redirect: "manual" });
    assert.equal(wsRes.status, 200, `GET /workspaces/ws-emea-ops?tab=files returned ${wsRes.status}`);
    const wsHtml = wsRes.body.toString("utf8");
    assert.equal(wsHtml.includes("Application error:"), false);

    const projRes = await requestRaw(baseUrl(), "/projects/route-eu?channel=files", { actor: actors.executive, redirect: "manual" });
    assert.equal(projRes.status, 200, `GET /projects/route-eu?channel=files returned ${projRes.status}`);
    const projHtml = projRes.body.toString("utf8");
    assert.equal(projHtml.includes("Application error:"), false);
  });

  // ── F12: Unified Files Workbench UI (API Backing Contracts) ──

  it("[F12-T2-01] rejects invalid organizational view filter parameter on GET /api/files (400)", async () => {
    const res = await requestJson<ErrorResponse>(
      baseUrl(),
      "/api/files?level=company&view=invalid_org_view",
      { actor: actors.executive }
    );
    assert.equal(
      res.status,
      400,
      `Expected 400 for invalid view filter, got ${res.status}: ${res.rawText}`
    );
    assert.ok(res.data);
    assert.equal(res.data.success, false);
  });

  it("[F12-T2-02] rejects invalid provider and category query filters on GET /api/files (400)", async () => {
    const badProvider = await requestJson<ErrorResponse>(
      baseUrl(),
      "/api/files?level=company&provider=unknown_provider",
      { actor: actors.executive }
    );
    assert.equal(
      badProvider.status,
      400,
      `Expected 400 for invalid provider filter, got ${badProvider.status}: ${badProvider.rawText}`
    );
    assert.ok(badProvider.data);
    assert.equal(badProvider.data.success, false);

    const badCategory = await requestJson<ErrorResponse>(
      baseUrl(),
      "/api/files?level=company&category=unknown_category",
      { actor: actors.executive }
    );
    assert.equal(
      badCategory.status,
      400,
      `Expected 400 for invalid category filter, got ${badCategory.status}: ${badCategory.rawText}`
    );
    assert.ok(badCategory.data);
    assert.equal(badCategory.data.success, false);
  });

  it("[F12-T2-03] serves binary non-UTF8 inline preview with safe binary Content-Type and inline disposition", async () => {
    const suffix = randomUUID().slice(0, 8);
    const binBytes = Buffer.from([0x00, 0xff, 0xfe, 0x45, 0x43, 0x4f, 0x4e]);

    const uploadRes = await uploadMultipart<FileCreateResponse>(baseUrl(), "/api/files", {
      actor: actors.executive,
      fields: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        category: "artifact",
      },
      files: [
        {
          fieldName: "file",
          filename: `preview-bin-${suffix}.bin`,
          content: binBytes,
          contentType: "application/octet-stream",
        },
      ],
    });
    assert.equal(uploadRes.status, 201, `Binary upload failed: ${uploadRes.rawText}`);
    assert.ok(uploadRes.data?.file?.id);

    const previewRes = await requestRaw(
      baseUrl(),
      `/api/files/${uploadRes.data.file.id}/content?inline=1`,
      { actor: actors.executive }
    );
    assert.equal(previewRes.status, 200);
    assert.equal(Buffer.compare(previewRes.body, binBytes), 0);
    const ct = previewRes.headers.get("content-type") ?? "";
    assert.equal(ct.includes("text/html"), false, "Binary preview must never serve text/html");
    const cd = previewRes.headers.get("content-disposition") ?? "";
    assert.ok(cd.toLowerCase().includes("inline"), `Expected inline Content-Disposition, got '${cd}'`);
  });

  it("[F12-T2-04] returns clean empty workbench state (files=[], folders=[], total=0) for fresh tenant", async () => {
    const res = await requestJson<FilesListResponse>(
      baseUrl(),
      `/api/files?level=project&workspaceId=${encodeURIComponent(
        actors.crossCompany.workspaceId
      )}&projectId=${encodeURIComponent(actors.crossCompany.projectId)}`,
      { actor: actors.crossCompany }
    );
    assert.equal(res.status, 200, `Empty workbench query failed: ${res.rawText}`);
    assert.ok(res.data);
    assert.ok(Array.isArray(res.data.files));
    assert.ok(Array.isArray(res.data.folders));
    assert.equal(res.data.files.length, 0);
    assert.equal(res.data.folders.length, 0);
    assert.equal(res.data.total, 0);

    const scope = new URLSearchParams({
      workspaceId: actors.crossCompany.workspaceId,
      projectId: actors.crossCompany.projectId,
    });
    const scoped = await requestJson<{ fileList: unknown[]; folders: unknown[] }>(baseUrl(), `/api/core/files?${scope}`, {
      headers: { authorization: `Bearer ${actors.crossCompany.accessKey}` },
    });
    assert.equal(scoped.status, 200, scoped.rawText);
    assert.deepEqual(scoped.data?.fileList, []);
    assert.deepEqual(scoped.data?.folders, []);
  });

  it("[F12-T2-05] rejects empty, whitespace-only, or slash-containing filenames on PATCH rename (400)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createRes = await requestJson<FileCreateResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
        name: `rename-guard-${suffix}.txt`,
        content: "rename",
      },
    });
    assert.equal(createRes.status, 201);
    assert.ok(createRes.data?.file?.id);
    const fileId = createRes.data.file.id;

    for (const badName of ["", "   ", "dir/nested.txt", "../escape.txt"]) {
      const res = await requestJson<ErrorResponse>(baseUrl(), `/api/files/${fileId}`, {
        method: "PATCH",
        actor: actors.executive,
        body: {
          action: "rename",
          expectedVersion: 1,
          name: badName,
        },
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for invalid rename '${badName}', got ${res.status}: ${res.rawText}`
      );
      assert.ok(res.data);
      assert.equal(res.data.success, false);
    }
  });

  // ── F13: Three-Level Scoped UI & Auth Wiring ──

  it("[F13-T2-01] lets the viewer read their project channels and denies channel changes", async () => {
    const path = "/api/hierarchy/projects/proj-route-eu/channels";
    const headers = { authorization: `Bearer ${actors.viewer.accessKey}` };
    const current = await requestJson<{ channels: Array<{ slug: string; enabled: boolean }> }>(baseUrl(), path, { headers });
    assert.equal(current.status, 200, current.rawText);
    assert.equal(current.data?.channels.find(({ slug }) => slug === "files")?.enabled, true);

    const denied = await requestJson<ErrorResponse>(baseUrl(), path, {
      method: "POST",
      headers,
      body: { action: "toggle", channelSlug: "files", enabled: false },
    });
    assert.equal(denied.status, 403, denied.rawText);
    assert.equal(typeof denied.data?.error, "string");

    const after = await requestJson(baseUrl(), path, { headers });
    assert.equal(after.status, 200, after.rawText);
    assert.deepEqual(after.data, current.data);
  });

  it("[F13-T2-02] rejects mismatched project and workspace coordinates in scoped file routes", async () => {
    const correctScope = "/api/core/files?workspaceId=ws-fleet-ops&projectId=proj-contract-settlement";
    const mismatch = "/api/core/files?workspaceId=ws-emea-ops&projectId=proj-contract-settlement";
    const headers = { authorization: `Bearer ${actors.executive.accessKey}` };
    const name = `ws-bound-${randomUUID()}.txt`;
    const createRes = await requestJson<{ id: string }>(baseUrl(), `${correctScope}&name=${name}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/octet-stream" },
      body: Buffer.from("fleet-only"),
    });
    assert.equal(createRes.status, 201, createRes.rawText);
    const fileId = createRes.data?.id;
    assert.ok(fileId);

    const correct = await requestRaw(baseUrl(), `${correctScope}&download=${fileId}`, { headers });
    assert.equal(correct.status, 200);
    assert.equal(correct.body.toString("utf8"), "fleet-only");

    for (const path of [mismatch, `${mismatch}&download=${fileId}`]) {
      const mismatched = await requestJson<ErrorResponse>(baseUrl(), path, { headers });
      assert.equal(mismatched.status, 404, mismatched.rawText);
      assert.equal(typeof mismatched.data?.error, "string");
    }
  });

  it("[F13-T2-03] rejects uploading a level=project file without workspaceId or projectId (400)", async () => {
    const suffix = randomUUID().slice(0, 8);

    const noWorkspace = await requestJson<ErrorResponse>(baseUrl(), "/api/files", {
      method: "POST",
      actor: actors.executive,
      body: {
        level: "project",
        projectId: "proj-contract-settlement",
        name: `no-ws-${suffix}.txt`,
        content: "missing workspaceId",
      },
    });
    assert.equal(
      noWorkspace.status,
      400,
      `Expected 400 when level=project omits workspaceId, got ${noWorkspace.status}: ${noWorkspace.rawText}`
    );
    assert.ok(noWorkspace.data);
    assert.equal(noWorkspace.data.success, false);
  });

  it("[F13-T2-04] hides company-atlas workspace coordinates from a separate named tenant", async () => {
    const headers = { authorization: `Bearer ${actors.signedFounder.accessKey}` };
    const ownWorkspace = await requestJson(baseUrl(), `/api/core/files?workspaceId=${actors.signedTenant.workspaceId}`, { headers });
    assert.equal(ownWorkspace.status, 200, ownWorkspace.rawText);

    const atlas = await requestJson(baseUrl(), "/api/core/files?workspaceId=ws-fleet-ops", {
      headers: { authorization: `Bearer ${actors.executive.accessKey}` },
    });
    assert.equal(atlas.status, 200, atlas.rawText);
    for (const path of [
      "/api/core/files?workspaceId=ws-fleet-ops",
      "/api/core/files?companyId=company-atlas&workspaceId=ws-fleet-ops",
    ]) {
      const crossWorkspace = await requestJson<ErrorResponse>(baseUrl(), path, { headers });
      assert.equal(crossWorkspace.status, 404, crossWorkspace.rawText);
      assert.equal(typeof crossWorkspace.data?.error, "string");
    }
  });

  it("[F13-T2-05] serves all three SSR scope routes with named authentication and excludes secret keys", async () => {
    const routes = [
      "/files",
      "/workspaces/ws-fleet-ops?tab=files",
      "/projects/contract-settlement?channel=files",
    ];

    for (const route of routes) {
      const res = await requestRaw(baseUrl(), route, {
        headers: { authorization: `Bearer ${actors.executive.accessKey}` },
        redirect: "manual",
      });
      assert.equal(res.status, 200, `GET ${route} with named authentication returned ${res.status}`);
      const html = res.body.toString("utf8");
      assert.equal(html.includes("Application error:"), false);
      assert.equal(html.includes("founderPrivateKeyHex"), false);
      assert.equal(html.includes("BEGIN PRIVATE KEY"), false);
    }
  });
});
