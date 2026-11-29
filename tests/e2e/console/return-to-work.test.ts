import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startEconaraTestServer } from "../files/_harness";
import { returnToWork } from "../../../src/lib/core/return-link";
import { consoleBrowserEnabled, desktopShellFits, launchConsoleBrowser } from "./console-browser";

test("a worker can reopen an exact file across sign-in and restart, until project access is revoked", { timeout: 120_000 }, async t => {
  const storage = { dataDir: await mkdtemp(join(tmpdir(), "econara-return-")), operatorKey: randomBytes(32).toString("base64url") };
  const boot = () => startEconaraTestServer({ mode: "start", storage });
  let server = await boot();
  t.after(async () => { try { await server.stop(); } finally { await rm(storage.dataDir, { recursive: true, force: true }); } });

  async function api(path: string, body?: object, key = storage.operatorKey, status = 200) {
    const response = await fetch(server.baseUrl + path, {
      method: body ? "POST" : "GET", body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000),
      headers: { Authorization: "Bearer " + key, "Idempotency-Key": randomUUID(), "Content-Type": "application/json" },
    });
    const result = await response.json();
    assert.equal(response.status, status, path + " " + JSON.stringify(result.error));
    return result;
  }
  const { companyId } = await api("/api/core/hierarchy");
  const c = "?companyId=" + companyId;
  const { workspace } = await api("/api/core/hierarchy" + c, { action: "create_workspace", name: "Operations" }, undefined, 201);
  const w = c + "&workspaceId=" + workspace.id;
  const { project } = await api("/api/core/hierarchy" + w, { action: "create_project", name: "Shift planning" }, undefined, 201);
  const p = w + "&projectId=" + project.id;
  const roleId = "role:core:manager";
  async function member(name: string) {
    const { member } = await api("/api/core/access" + c, { action: "create_actor", kind: "human", name }, undefined, 201);
    for (const scope of [w, p]) await api("/api/core/access" + scope, { action: "grant_role", roleId, actorId: member.actorId });
    const { key } = await api("/api/core/access" + c, { action: "issue_key", actorId: member.actorId, label: name }, undefined, 201);
    return { actorId: member.actorId, key: key as string };
  }
  const worker = await member("Shift planner");
  const peer = await member("Shift coordinator");
  const files = "/api/core/files" + p;
  const { id: folder } = await api(files, { action: "create_folder", name: "Schedules", parentFolderId: null }, worker.key, 201);
  const upload = await fetch(server.baseUrl + files + "&folder=" + folder + "&name=roster.txt", {
    method: "POST", headers: { Authorization: "Bearer " + worker.key, "Content-Type": "application/octet-stream" },
    body: "Friday shift begins at 09:00 UTC.\n",
  });
  assert.equal(upload.status, 201);
  const { id: file } = await upload.json();
  const place = { workspaceId: workspace.id, projectId: project.id, view: "files", folder, file };
  const endpoint = "/api/core/workplace" + c;
  const empty = { recent: null, start: null };
  assert.deepEqual(await api(endpoint, undefined, worker.key), empty);
  const { recent } = await api(endpoint, { action: "visit", place: { ...place, folder: undefined } }, worker.key);
  assert.equal(recent.section, "roster.txt");
  assert.equal(new URL(recent.href, server.baseUrl).searchParams.get("folder"), folder);
  await api(endpoint, { action: "pin", place: { ...place, url: "https://example.org" } }, worker.key, 400);
  await api(endpoint, { action: "pin", place: { ...place, projectId: "missing" } }, worker.key, 404);
  assert.equal(returnToWork("//example.org"), undefined);
  assert.equal(returnToWork("/files?file=one&key=sensitive"), "/files?file=one");
  const appLink = "/projects/project-a?channel=apps&app=my-app&file=roster&action=inspect&version=2";
  assert.equal(returnToWork(appLink), appLink);

  if (consoleBrowserEnabled) {
    const { browser, options } = await launchConsoleBrowser();
    try {
      async function logIn(path: string) {
        const page = await browser.newPage(options);
        await page.goto(server.baseUrl + path);
        await page.getByLabel("Access key", { exact: true }).fill(worker.key);
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        return page;
      }
      const first = await logIn("/sign-in");
      await first.getByRole("link", { name: /Continue working.*roster.txt/i }).click();
      await first.getByRole("button", { name: "Set starting view", exact: true }).click();
      await first.getByRole("button", { name: "Starting view", exact: true, pressed: true }).waitFor();
      if (!options.isMobile) {
        assert.ok(await first.evaluate(desktopShellFits));
        const trigger = first.getByRole("button", { name: "Switch scope, current project Shift planning", exact: true });
        const header = await first.locator(".sidebar-header-wrapper").boundingBox();
        const bounds = await trigger.boundingBox();
        const search = await first.locator(".sidebar-nav-panel button").first().boundingBox();
        assert.ok(header && bounds && search, "Navigation controls must be visible");
        assert.ok(bounds.y >= header.y && bounds.y + bounds.height <= header.y + header.height + 1);
        assert.ok(bounds.x >= header.x && bounds.x + bounds.width <= header.x + header.width + 1);
        assert.ok(bounds.y + bounds.height <= search.y);
        await trigger.focus();
        await first.keyboard.press("Enter");
        const picker = first.getByRole("dialog", { name: "Switch scope" });
        await picker.getByRole("combobox", { name: "Workspace" }).waitFor();
        await first.keyboard.press("Escape");
        await picker.waitFor({ state: "hidden" });
        assert.ok(await trigger.evaluate((button: HTMLElement) => button === document.activeElement));
        await trigger.click();
        await picker.getByRole("combobox", { name: "Project" }).selectOption("");
        await first.getByRole("button", { name: "Switch scope, current workspace Operations", exact: true }).click();
        await picker.getByRole("combobox", { name: "Project" }).selectOption(project.id);
        await trigger.waitFor();
        await picker.waitFor({ state: "hidden" });
      }
      await first.close();
      const returning = await logIn("/sign-in");
      await returning.waitForURL((url: URL) => url.searchParams.get("file") === file);
      assert.equal(new URL(returning.url()).searchParams.get("folder"), folder);
      await returning.close();
      const shared = await logIn("/projects/" + project.id + c + "&channel=agent-operations");
      await shared.waitForURL((url: URL) => url.pathname.endsWith("/" + project.id) && url.searchParams.get("channel") === "agent-operations");
      await shared.close();
    } finally { await browser.close(); }
  } else {
    await api(endpoint, { action: "pin", place }, worker.key);
  }
  assert.equal((await api(endpoint, undefined, worker.key)).start.section, "roster.txt");
  assert.deepEqual(await api(endpoint, undefined, peer.key), empty);
  await server.stop();
  server = await boot();
  assert.equal((await api(endpoint, undefined, worker.key)).start.place.file, file);
  await api("/api/core/access" + p, { action: "revoke_role", roleId, actorId: worker.actorId });
  assert.deepEqual(await api(endpoint, undefined, worker.key), empty);
});
