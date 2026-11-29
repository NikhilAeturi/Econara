import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startEconaraTestServer } from "../files/_harness";
import { desktopShellFits, launchConsoleBrowser, consoleBrowserEnabled } from "./console-browser";

test("the production build starts with the runtime company and empty business data", { timeout: 60_000 }, async (context) => {
  const dataDir = await mkdtemp(join(tmpdir(), "econara-clean-boot-"));
  const operatorKey = randomBytes(32).toString("base64url");
  const companyId = `company-clean-${randomUUID()}`;
  const companyName = `Clean launch ${randomUUID()}`;
  let server: Awaited<ReturnType<typeof startEconaraTestServer>> | undefined;
  context.after(async () => {
    try {
      await server?.stop();
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
  server = await startEconaraTestServer({
    mode: "start",
    storage: { dataDir, operatorKey },
    env: {
      ECONARA_COMPANY_ID: companyId, ECONARA_COMPANY_NAME: companyName,
      ECONARA_SESSION_SECRET: randomBytes(32).toString("base64url"), ECONARA_LEDGER_PRIVATE_KEY: "",
    },
  });
  const { baseUrl } = server;
  const fetchEndpoint = (path: string, key?: string) => fetch(baseUrl + path, {
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    signal: AbortSignal.timeout(8_000),
  });
  async function read(path: string) {
    const response = await fetchEndpoint(path, operatorKey);
    assert.equal(response.status, 200, path);
    return await response.json() as Record<string, unknown>;
  }

  assert.equal((await fetchEndpoint("/api/core/hierarchy")).status, 401);
  assert.equal((await fetchEndpoint("/api/core/hierarchy", randomBytes(32).toString("base64url"))).status, 401);
  assert.equal((await fetchEndpoint("/api/core/hierarchy?companyId=company-atlas", operatorKey)).status, 404);
  const hierarchy = await read("/api/core/hierarchy");
  assert.equal(hierarchy.companyId, companyId);
  assert.equal(hierarchy.companyName, companyName);
  assert.deepEqual(hierarchy.companies, [{ companyId, name: companyName }]);
  assert.deepEqual(hierarchy.workspaces, []);
  assert.deepEqual(hierarchy.projects, []);

  const collections = [
    ["/api/core/access", ["members", "bindings", "credentials", "invitations"]],
    ["/api/core/files", ["fileList", "folders"]],
    ["/api/core/commitments", ["commitments"]],
    ["/api/core/operations", ["resources", "operations"]],
    ["/api/core/workflows", ["executions"]],
    ["/api/core/inbox", ["items"]],
    ["/api/core/inbox?filter=alerts", ["alerts"]],
    ["/api/core/retention", ["records"]],
    ["/api/apps", ["apps"]],
    ["/api/presence", ["roster"]],
  ] as const;
  await Promise.all(collections.map(async ([path, fields]) => {
    const data = await read(path);
    for (const field of fields) assert.deepEqual(data[field], [], `${path} ${field}`);
  }));

  if (consoleBrowserEnabled) {
    const { browser, options, label } = await launchConsoleBrowser();
    try {
      const page = await browser.newPage(options);
      await page.goto(`${baseUrl}/sign-in`);
      await page.getByLabel("Access key", { exact: true }).fill(operatorKey);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForURL("**/overview");
      await page.goto(`${baseUrl}/onboarding`);
      const name = page.getByLabel("Company name", { exact: true });
      assert.equal(await name.inputValue(), "");
      if (!options.isMobile) {
        await page.waitForFunction(desktopShellFits, undefined, { timeout: 5000 });
        const mac = await page.evaluate(() => /Mac/i.test(navigator.platform));
        await page.keyboard.press(mac ? "Meta+k" : "Control+k");
        await page.getByRole("textbox", { name: "Find a page or scope" }).waitFor();
        await page.keyboard.press("Escape");
        await page.getByRole("textbox", { name: "Find a page or scope" }).waitFor({ state: "hidden" });
      }
      const suppliedName = `Entered by operator ${randomUUID()}`;
      await name.fill(suppliedName);
      await page.getByRole("button", { name: "Create company", exact: true }).click();
      await page.waitForURL((url: URL) => url.pathname === "/overview" && url.searchParams.has("companyId"));
      const createdId = new URL(page.url()).searchParams.get("companyId");
      const created = await read(`/api/core/hierarchy?companyId=${encodeURIComponent(createdId!)}`);
      assert.equal(created.companyName, suppliedName);
      assert.deepEqual(created.workspaces, []);
      assert.deepEqual(created.projects, []);
      context.diagnostic(`Blank onboarding and persisted company creation exercised using ${label}.`);
    } finally {
      await browser.close();
    }
  }
});
