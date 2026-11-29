import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startEconaraTestServer } from "../files/_harness";

test("installed partner app grants govern a real file revision and survive restart", { timeout: 60_000 }, async (context) => {
  const publisherOrigin = "https://work.partner.example";
  const env = { ECONARA_APP_PUBLISHERS: JSON.stringify({ "example.conformance": [publisherOrigin, "https://127.0.0.1:9443"] }) };
  const storage = { dataDir: await mkdtemp(join(tmpdir(), "econara-app-platform-")), operatorKey: randomBytes(32).toString("base64url") };
  const boot = (configuration = env) => startEconaraTestServer({ mode: "start", storage, env: configuration });
  let server = await boot();
  context.after(async () => {
    try { await server.stop(); } finally { await rm(storage.dataDir, { recursive: true, force: true }); }
  });

  async function request(path: string, options: { key?: string; body?: object | string; expected?: number; idem?: string } = {}) {
    const headers = new Headers({ Authorization: `Bearer ${options.key ?? storage.operatorKey}` });
    if (options.body) headers.set("Content-Type", typeof options.body === "string" ? "application/octet-stream" : "application/json");
    if (options.idem) headers.set("Idempotency-Key", options.idem);
    const response = await fetch(server.baseUrl + path, { headers, method: options.body ? "POST" : "GET", signal: AbortSignal.timeout(10_000),
      body: typeof options.body === "string" ? options.body : options.body && JSON.stringify(options.body),
    });
    const result = await response.json();
    assert.equal(response.status, options.expected ?? 200, `${path} – ${result.error ?? response.status}`);
    return result;
  }

  const { companyId } = await request("/api/core/hierarchy");
  const company = new URLSearchParams({ companyId }).toString();
  const { workspace } = await request(`/api/core/hierarchy?${company}`, { body: { action: "create_workspace", name: "Publishing pilot" }, expected: 201 });
  const workspaceQuery = `${company}&workspaceId=${encodeURIComponent(workspace.id)}`;
  const project = async (name: string) => (await request(`/api/core/hierarchy?${workspaceQuery}`, {
    body: { action: "create_project", name }, expected: 201,
  })).project;
  const scope = `${workspaceQuery}&projectId=${encodeURIComponent((await project("Work records")).id)}`;
  const otherScope = `${workspaceQuery}&projectId=${encodeURIComponent((await project("Separate records")).id)}`;
  const appRoute = `/api/core/apps?${scope}`;

  async function actor(name: string, kind: string, roleId: string) {
    const { member } = await request(`/api/core/access?${company}`, { body: { action: "create_actor", name, kind }, expected: 201 });
    for (const selection of [workspaceQuery, scope]) await request(`/api/core/access?${selection}`, {
      body: { action: "grant_role", actorId: member.actorId, roleId },
    });
    return (await request(`/api/core/access?${company}`, {
      body: { action: "issue_key", actorId: member.actorId, label: "App acceptance" }, expected: 201,
    })).key as string;
  }

  const manager = await actor("App manager", "human", "role:core:manager");
  const worker = await actor("File worker", "human", "role:core:viewer");
  const agent = await actor("Version inspector", "agent", "role:core:viewer");
  const manifest = JSON.parse(await readFile(join(process.cwd(), "docs/app-platform/file-version.manifest.json"), "utf8"));
  manifest.manifestVersion = "pilot-draft-2";
  manifest.permissions["files.version.metadata"].required = false;
  manifest.interfaces = {
    embedded: { entry: "app/index.html" }, web: { clientId: "partner-web", launchUrl: `${publisherOrigin}/open` },
    native: { macos: { clientId: "partner-mac", setupUrl: `${publisherOrigin}/setup`, appLink: `${publisherOrigin}/device` } },
  };
  const publish = (overrides: Record<string, unknown> = {}, key?: string, expected = 201) => request(`/api/core/apps?${company}`, {
    body: { action: "publish", manifest, embeddedOrigin: publisherOrigin, ...overrides }, key, expected,
  });
  await publish({ embeddedOrigin: "https://127.0.0.1:9443" }, undefined, 403);
  await publish({ embeddedOrigin: "https://unapproved.example" }, undefined, 403);
  await publish({ embeddedOrigin: undefined, manifest: { ...manifest,
    interfaces: { web: { clientId: "web", launchUrl: `${publisherOrigin}/open?context=private` } },
  } }, undefined, 403);
  const { release } = await publish();
  assert.match(release.digest, /^[a-f0-9]{64}$/);
  await publish({ manifest: { ...manifest, name: "Changed manifest" } }, undefined, 409);
  assert.deepEqual((await request(appRoute, { key: worker })).releases, []);
  const install = { action: "install", releaseId: release.id, grantedPermissions: [], allowAgents: false };
  await request(appRoute, { key: worker, body: install, expected: 403 });
  const { installation } = await request(appRoute, { key: manager, body: install, expected: 201 });
  assert.equal((await request(appRoute, { key: worker })).installations[0].actions.length, 0);

  const bytes = "Actual file revision one";
  const { id: fileId } = await request(`/api/core/files?${scope}&name=revision.txt`, { body: bytes, expected: 201 });
  await request(`/api/core/files?${scope}&replace=${encodeURIComponent(fileId)}&version=1`, { body: "Actual revision two" });
  const otherFile = await request(`/api/core/files?${otherScope}&name=private.txt`, { body: "Separate file", expected: 201 });
  const command = { action: "invoke", installationId: installation.id, actionId: "inspect-version", input: { fileId, version: 1 } };
  const invoke = (key: string, expected = 200, body: object = command, idem = randomUUID()) => request(appRoute, { key, body, idem, expected });
  await invoke(worker, 403);
  const configure = { action: "configure", installationId: installation.id, grantedPermissions: ["files.version.metadata"], allowAgents: false };
  const { installation: enabled } = await request(appRoute, { key: manager, body: { ...configure, expectedRevision: 1 } });
  await request(appRoute, { key: manager, body: { ...configure, expectedRevision: 1 }, expected: 409 });
  await invoke(agent, 403);
  await invoke(worker, 403, { ...command, channel: "embedded" });
  await invoke(worker, 404, { ...command, input: { fileId: otherFile.id, version: 1 } });
  const idem = randomUUID();
  const inspected = await invoke(worker, 200, command, idem);
  assert.deepEqual(inspected.result, { fileId, version: 1, contentSha256: createHash("sha256").update(bytes).digest("hex") });
  assert.deepEqual(await invoke(worker, 200, command, idem), inspected);
  await invoke(worker, 409, { ...command, input: { fileId, version: 2 } }, idem);
  const change = { ...configure, allowAgents: true, shareEmbeddedMetadata: true, expectedRevision: enabled.revision };
  await request(appRoute, { key: manager, body: change });
  assert.deepEqual((await invoke(agent)).result, inspected.result);
  assert.deepEqual((await invoke(worker, 200, { ...command, channel: "embedded" })).result, inspected.result);
  await invoke(agent, 403, { ...command, channel: "embedded" });
  const launch = (mode: string, key = worker, expected = 200) => request(appRoute, { key, expected,
    body: { action: "launch", installationId: installation.id, mode },
  });
  const embedded = await launch("embedded");
  assert.deepEqual(embedded.launch, { mode: "embedded", url: `${publisherOrigin}/app/index.html`, origin: publisherOrigin, kind: "embedded" });
  assert.equal((await launch("web")).launch.url, `${publisherOrigin}/open`);
  assert.equal((await launch("native:macos")).launch.fallbackUrl, `${publisherOrigin}/setup`);
  await launch("web", agent, 403);
  await request(`/api/core/apps?${otherScope}`, { body: { action: "suspend", installationId: installation.id }, expected: 404 });
  const audit = await request(`/api/audit?${scope}&category=app&traceId=${inspected.operationId}`);
  assert.equal(audit.entries.length, 1);
  assert.equal(audit.entries[0].hash, inspected.evidence.hash);

  await server.stop("SIGKILL");
  server = await boot();
  assert.deepEqual(await invoke(worker, 200, command, idem), inspected);
  await request(appRoute, { key: manager, body: { action: "suspend", installationId: installation.id } });
  await invoke(worker, 409, command, idem);
  await launch("embedded", worker, 409);
  await request(appRoute, { key: manager, body: { action: "resume", installationId: installation.id } });
  assert.deepEqual((await invoke(agent)).result, inspected.result);
  await server.stop("SIGKILL");
  server = await boot({ ECONARA_APP_PUBLISHERS: "{}" });
  assert.equal((await request(appRoute, { key: worker })).installations[0].available, false);
  await invoke(agent, 403);
  await request(appRoute, { key: manager, body: { action: "uninstall", installationId: installation.id } });
  assert.deepEqual((await request(appRoute, { key: worker })).installations, []);
});
