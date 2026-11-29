import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { startEconaraTestServer } from "../files/_harness";
import { consoleBrowserEnabled, launchConsoleBrowser } from "./console-browser";

async function servePublisher(context: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "econara-embedded-publisher-"));
  const keyPath = join(directory, "publisher.key");
  const certificatePath = join(directory, "publisher.pem");
  context.after(() => rm(directory, { recursive: true, force: true }));
  execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1", "-subj", "/CN=127.0.0.2",
    "-addext", "subjectAltName=IP:127.0.0.2", "-keyout", keyPath, "-out", certificatePath], { stdio: "ignore" });
  const server = createServer({ key: await readFile(keyPath), cert: await readFile(certificatePath) }, (_request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>File version details</title>
      <h1>File version details</h1><button id="inspect" disabled>Inspect selected version</button><p role="status" id="result">Waiting for connection</p>
      <script>
      const protocol = 'econara.app.v1';
      const button = document.getElementById('inspect');
      const status = document.getElementById('result');
      let parentOrigin, challenge, port;
      function inspect(requestId) {
        port.postMessage({ protocol, type: 'inspect-file-version', requestId, fileId: 'publisher-cannot-select-this' });
      }
      addEventListener('message', (event) => {
        if (event.source !== parent || event.data?.protocol !== protocol) return;
        if (event.data.type === 'connect') {
          parentOrigin = event.origin;
          challenge = event.data.challenge;
          parent.postMessage({ protocol, type: 'ready', challenge }, parentOrigin);
        }
        if (event.data.type === 'channel' && event.origin === parentOrigin && event.data.challenge === challenge && event.ports.length === 1) {
          port = event.ports[0];
          port.onmessage = ({ data }) => {
            if (data.protocol !== protocol) return;
            if (data.type === 'selection-ready') button.disabled = false;
            if (data.type === 'action-error') status.textContent = data.code;
            if (data.type === 'file-version-result') status.textContent = data.result.fileId + ' ' + data.result.version + ' ' + data.result.contentSha256;
          };
          inspect('before-selection');
        }
      });
      button.addEventListener('click', () => { button.disabled = true; inspect('chosen-version'); });
      </script></html>`);
  });
  server.listen(0, "127.0.0.2");
  await once(server, "listening");
  context.after(() => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `https://127.0.0.2:${address.port}`;
}

test("a project installation serves the same selected file version to a worker and an authorized agent", { timeout: 100_000 }, async (context) => {
  const publisher = "econara.file-inspection";
  const origin = consoleBrowserEnabled ? await servePublisher(context) : "https://publisher.example.test";
  const server = await startEconaraTestServer({ mode: "start", env: { ECONARA_APP_PUBLISHERS: JSON.stringify({ [publisher]: [origin] }) } });
  context.after(() => server.stop());

  async function request(path: string, { body, key = server.operatorKey, status = 200, idempotencyKey = randomUUID() }: {
    body?: object; key?: string; status?: number; idempotencyKey?: string;
  } = {}) {
    const response = await fetch(server.baseUrl + path, { method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json();
    assert.equal(response.status, status, `${path}: ${data.error ?? response.status}`);
    return data;
  }

  const { companyId } = await request("/api/core/hierarchy");
  const company = new URLSearchParams({ companyId }).toString();
  const { workspace } = await request(`/api/core/hierarchy?${company}`, { body: { action: "create_workspace", name: "Operations" }, status: 201 });
  const workspaceScope = `${company}&workspaceId=${workspace.id}`;
  const { project } = await request(`/api/core/hierarchy?${workspaceScope}`, { body: { action: "create_project", name: "Published records" }, status: 201 });
  const { project: sibling } = await request(`/api/core/hierarchy?${workspaceScope}`, { body: { action: "create_project", name: "Private records" }, status: 201 });
  const projectScope = `${workspaceScope}&projectId=${project.id}`;
  const siblingScope = `${workspaceScope}&projectId=${sibling.id}`;
  const scopes = [workspaceScope, projectScope, siblingScope];

  async function member(name: string, kind: "human" | "agent", roleId: string) {
    const access = `/api/core/access?${company}`;
    const { member } = await request(access, { body: { action: "create_actor", name, kind }, status: 201 });
    for (const scope of scopes) await request(`/api/core/access?${scope}`, { body: { action: "grant_role", actorId: member.actorId, roleId } });
    const { key } = await request(access, { body: { action: "issue_key", actorId: member.actorId, label: "App acceptance" }, status: 201 });
    return key as string;
  }

  const manager = await member("App manager", "human", "role:core:manager");
  const agent = await member("App reader", "agent", "role:core:viewer");
  const name = "inspection.txt";
  const content = "Stored inspection evidence";
  const files = `/api/core/files?${projectScope}`;
  const { id: folderId } = await request(files, { key: manager, status: 201,
    body: { action: "create_folder", parentFolderId: null, name: "Field notes" } });
  const upload = await fetch(`${server.baseUrl}${files}&name=${name}&folder=${folderId}`, {
    method: "POST", headers: { Authorization: `Bearer ${manager}`, "Content-Type": "application/octet-stream" }, body: content,
  });
  assert.equal(upload.status, 201);
  const { id: fileId } = await upload.json();
  const replace = await fetch(`${server.baseUrl}${files}&replace=${fileId}&version=1`, {
    method: "POST", headers: { Authorization: `Bearer ${manager}`, "Content-Type": "application/octet-stream" }, body: "Revised evidence",
  });
  assert.equal(replace.status, 200);
  const digest = createHash("sha256").update(content).digest("hex");
  const manifest = JSON.parse(await readFile("docs/app-platform/file-version.manifest.json", "utf8"));
  Object.assign(manifest, { publisherId: publisher, manifestVersion: "pilot-draft-2",
    interfaces: { embedded: { entry: "index.html" }, web: { launchUrl: `${origin}/records`, clientId: "publisher-web" } },
  });
  const { release } = await request(`/api/core/apps?${company}`, { body: { action: "publish", manifest }, status: 201 });
  const endpoint = `/api/core/apps?${projectScope}`;
  let installationId: string;
  let agentRequestKey = randomUUID();

  if (consoleBrowserEnabled) {
    const { browser, options, label } = await launchConsoleBrowser();
    context.after(() => browser.close());
    const page = await browser.newPage({ ...options, ignoreHTTPSErrors: true });
    page.setDefaultTimeout(20_000);
    await page.goto(`${server.baseUrl}/sign-in`);
    await page.getByLabel("Access key", { exact: true }).fill(manager);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**/overview");
    await page.goto(`${server.baseUrl}/projects/${project.id}?channel=apps`);
    await page.getByRole("button", { name: "Review permissions" }).click();
    const dialog = page.getByRole("dialog");
    const agents = dialog.getByLabel("Allow authorized agents to run granted actions");
    const sharing = dialog.getByLabel("Allow the embedded app to inspect file metadata you select and share");
    assert.equal(await agents.isChecked(), false);
    assert.equal(await sharing.isChecked(), false);
    await agents.check();
    await sharing.check();
    await dialog.getByRole("button", { name: "Install app", exact: true }).click();
    await page.getByRole("button", { name: "Open app", exact: true }).click();
    await page.waitForURL((url: URL) => url.searchParams.has("app"));
    const deepLink = new URL(page.url());
    assert.equal(deepLink.searchParams.get("channel"), "apps");
    installationId = deepLink.searchParams.get("app")!;
    await page.getByRole("button", { name: "Field notes", exact: true }).click();
    await page.getByLabel("File", { exact: true }).selectOption(fileId);
    assert.equal(await page.getByLabel("Version", { exact: true }).inputValue(), "2");
    await page.goto(`${server.baseUrl}/projects/${project.id}?channel=files&file=${fileId}`);
    const history = page.getByRole("link", { name: "Download version 1", exact: true }).locator("..");
    await history.getByText("Open with", { exact: true }).click();
    await history.getByRole("link", { name: "File version details · Inspect file version", exact: true }).click();
    await page.waitForURL((url: URL) => url.searchParams.get("app") === installationId && url.searchParams.get("file") === fileId);
    assert.equal(new URL(page.url()).searchParams.get("version"), "1");
    assert.equal(new URL(page.url()).searchParams.get("action"), "inspect-version");
    assert.equal(new URL(page.url()).pathname, `/projects/${project.id}`);
    await page.getByText(`${name} · Version 1`, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Open embedded view" }).click();
    const frame = page.frameLocator('iframe[title="File version details"]');
    await frame.getByText("selection_required", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Allow one embedded inspection" }).click();
    await frame.getByRole("button", { name: "Inspect selected version" }).click();
    await frame.getByText(`${fileId} 1 ${digest}`, { exact: true }).waitFor();
    await page.getByText(digest, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Prepare agent request" }).click();
    const handoff = await page.getByLabel("Agent request", { exact: true }).inputValue();
    assert.ok(handoff.includes(`POST ${server.baseUrl}${endpoint}`));
    assert.ok(handoff.includes(`"installationId": "${installationId}"`));
    assert.ok(handoff.includes(`"fileId": "${fileId}"`));
    assert.ok(handoff.includes('"version": 1'));
    const key = /^Idempotency-Key: (.+)$/m.exec(handoff)?.[1];
    assert.ok(key);
    agentRequestKey = key as ReturnType<typeof randomUUID>;
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole("button", { name: "All apps", exact: true }).click();
    await page.waitForURL((url: URL) => !url.searchParams.has("app"));
    context.diagnostic(`The HTTPS publisher frame and direct agent handoff worked with ${label}.`);
  } else {
    const { installation } = await request(endpoint, { key: manager, status: 201, body: {
      action: "install", releaseId: release.id, grantedPermissions: ["files.version.metadata"], allowAgents: true, shareEmbeddedMetadata: true,
    } });
    installationId = installation.id;
    const { launch } = await request(endpoint, { key: manager, body: { action: "launch", installationId, mode: "embedded" } });
    assert.equal(launch.url, `${origin}/index.html`);
    const read = await request(endpoint, { key: manager, body: { action: "invoke", installationId, actionId: "inspect-version", input: { fileId, version: 1 }, channel: "embedded" } });
    assert.deepEqual(read.result, { fileId, version: 1, contentSha256: digest });
  }

  const action = { action: "invoke", installationId, actionId: "inspect-version", input: { fileId, version: 1 } };
  const inspection = await request(endpoint, { key: agent, body: action, idempotencyKey: agentRequestKey });
  assert.deepEqual(inspection.result, { fileId, version: 1, contentSha256: digest });
  assert.equal((await request(endpoint, { key: agent, body: action, idempotencyKey: agentRequestKey })).operationId, inspection.operationId);
  const isolated = await request(`/api/core/apps?${siblingScope}`, { key: agent });
  assert.deepEqual(isolated.installations, []);
  await request(`/api/core/apps?${siblingScope}`, { key: agent, body: action, status: 404 });
  await request(endpoint, { key: manager, body: { action: "suspend", installationId } });
  await request(endpoint, { key: agent, body: action, status: 409 });
});
