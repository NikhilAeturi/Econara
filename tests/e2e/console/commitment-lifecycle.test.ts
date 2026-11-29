import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { keyBindingMessage } from "../../../src/lib/core/signing-message";
import { generateKeyPair, signPayload } from "../../../src/lib/crypto/keys";
import { verifyScopedAuditEvidence } from "../../../src/lib/core/scoped-audit";
import type { CoreInboxAlertPage } from "../../../src/lib/core/inbox-types";
import type { ExecutableContract } from "../../../src/lib/contracts/types";
import { startEconaraTestServer } from "../files/_harness";
import { launchConsoleBrowser, consoleBrowserEnabled } from "./console-browser";

type SigningRequest = { message: string; publicKey: string };
type ContractView = {
  id: string; state: string; version: number; contractHash: string; signed?: SigningRequest;
  proposal?: { id: string; state: string; signed?: SigningRequest };
};
type Actor = { actorId: string; key: string; privateKey?: string };

test("amendments, mutual termination, and expired offers remain correct after a production restart", { timeout: 100_000 }, async (context) => {
  const storage = {
    dataDir: await mkdtemp(join(tmpdir(), "econara-commitment-lifecycle-")),
    operatorKey: randomBytes(32).toString("base64url"),
  };
  let server = await startEconaraTestServer({ mode: "start", storage });
  context.after(async () => {
    try { await server.stop(); } finally { await rm(storage.dataDir, { recursive: true, force: true }); }
  });

  async function request(path: string, body?: object, key = storage.operatorKey, status = 200) {
    const response = await fetch(server.baseUrl + path, {
      method: body ? "POST" : "GET", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, `${path}: ${result.error ?? response.status}`);
    return result;
  }

  const { companyId } = await request("/api/core/hierarchy");
  const companyQuery = new URLSearchParams({ companyId }).toString();
  const { workspace } = await request(`/api/core/hierarchy?${companyQuery}`,
    { action: "create_workspace", name: "Compliance" }, undefined, 201);
  const workspaceQuery = `${companyQuery}&workspaceId=${workspace.id}`;
  const { project } = await request(`/api/core/hierarchy?${workspaceQuery}`,
    { action: "create_project", name: "Lift inspection" }, undefined, 201);
  const projectQuery = `${workspaceQuery}&projectId=${project.id}`;
  const { resource } = await request(`/api/core/resources?${companyQuery}`,
    { action: "register_resource", name: "Inspection windows", unit: "units", amount: 40 }, undefined, 201);
  for (const query of [workspaceQuery, projectQuery]) {
    await request(`/api/hierarchy/snapshot?${query}`, { action: "allocate", amount: 20, resourceId: resource.id });
  }

  async function addParty(name: string, roleId: string, bindKey: boolean): Promise<Actor> {
    const access = `/api/core/access?${companyQuery}`;
    const { member } = await request(access, { action: "create_actor", name, kind: "human" }, undefined, 201);
    const actorId = member.actorId as string;
    for (const query of [companyQuery, workspaceQuery, projectQuery]) {
      await request(`/api/core/access?${query}`, { action: "grant_role", actorId, roleId });
    }
    const { key } = await request(access, { action: "issue_key", actorId, label: "Lifecycle acceptance" }, undefined, 201);
    if (!bindKey) return { actorId, key };
    const pair = generateKeyPair();
    await request(`/api/core/signing-keys?${companyQuery}`, {
      publicKey: pair.publicKey, signature: signPayload(keyBindingMessage(companyId, actorId, pair.publicKey), pair.privateKey),
    }, key, 201);
    return { actorId, key, privateKey: pair.privateKey };
  }
  const proposer = await addParty("Compliance requester", "role:core:requester", true);
  const reviewer = await addParty("Independent inspector", "role:core:viewer", !consoleBrowserEnabled);
  const scopes = {
    company: `/api/core/commitments?${companyQuery}`, workspace: `/api/core/commitments?${workspaceQuery}`,
    project: `/api/core/commitments?${projectQuery}`,
  };
  const projectUrl = `${server.baseUrl}/projects/${project.id}?channel=commitments-slas`;
  let page;
  if (consoleBrowserEnabled) {
    const { browser, options, label } = await launchConsoleBrowser();
    context.after(() => browser.close());
    page = await browser.newPage(options);
    page.setDefaultTimeout(20_000);
    await page.goto(`${server.baseUrl}/sign-in`);
    await page.getByLabel("Access key", { exact: true }).fill(reviewer.key);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**/overview");
    await page.goto(projectUrl);
    await page.getByRole("button", { name: "Enable signing", exact: true }).click();
    await page.getByText("Signing key registered.", { exact: true }).waitFor();
    context.diagnostic(`Commitment preview and key registration exercised using ${label}.`);
  }

  async function view(endpoint: string, contractId: string, actor: Actor) {
    const { commitments } = await request(endpoint, undefined, actor.key) as { commitments: ContractView[] };
    const current = commitments.find(({ id }) => id === contractId);
    assert.ok(current);
    return current;
  }
  async function sign(endpoint: string, contractId: string, actor: Actor, proposal = false) {
    const current = await view(endpoint, contractId, actor);
    const signatureRequest = proposal ? current.proposal?.signed : current.signed;
    assert.ok(signatureRequest && actor.privateKey);
    return request(endpoint, {
      action: proposal ? "sign_proposal" : "sign", contractId,
      ...(proposal ? { proposalId: current.proposal!.id } : {}),
      signature: signPayload(signatureRequest.message, actor.privateKey),
    }, actor.key);
  }
  const dueDate = new Date(Date.now() + 3 * 86400_000).toISOString();
  const draftFields = {
    action: "draft", title: "Inspect lift", terms: "Inspect and record the registered lift.",
    counterpartyId: reviewer.actorId, resourceId: resource.id, amount: 2, dueDate,
  };
  const { contract: original } = await request(scopes.project, draftFields, proposer.key, 201) as { contract: ExecutableContract };
  const contractId = original.id;
  await sign(scopes.project, contractId, proposer);
  if (page) {
    await page.reload();
    await page.locator(`[id="${contractId}"]`).getByRole("button", { name: "Countersign", exact: true }).click();
    await page.getByRole("button", { name: "Confirm signature", exact: true }).click();
    await page.getByText("Signature recorded.", { exact: true }).waitFor();
  } else await sign(scopes.project, contractId, reviewer);

  await request(scopes.project, { action: "cancel", contractId }, proposer.key, 409);
  await request(scopes.project, { action: "activate", contractId }, proposer.key);
  const amendment = {
    action: "draft_amendment", contractId, expectedVersion: 1, amount: 3, title: "Inspect both lifts",
    resourceId: resource.id, terms: "Inspect and record both registered lifts.", dueDate,
  };
  if (page) {
    await page.reload();
    await page.getByRole("button", { name: "Draft amendment", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Title").fill(amendment.title);
    await dialog.getByLabel("Amount").fill("3");
    await dialog.getByLabel("Terms").fill(amendment.terms);
    await dialog.getByRole("button", { name: "Save amendment draft", exact: true }).click();
    await page.getByText("Amendment draft saved.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Sign proposal", exact: true }).click();
    await page.getByRole("button", { name: "Confirm proposal signature", exact: true }).click();
    await page.getByText("Proposal signature recorded.", { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } else {
    await request(scopes.project, amendment, reviewer.key, 201);
    await sign(scopes.project, contractId, reviewer, true);
  }
  const offered = await view(scopes.project, contractId, proposer);
  assert.equal(offered.version, 1);
  assert.equal(offered.contractHash, original.contractHash);
  assert.equal(offered.proposal?.state, "proposed");
  const { contract: revised } = await sign(scopes.project, contractId, proposer, true) as { contract: ExecutableContract };
  assert.equal(revised.version, 2);
  assert.equal(revised.parentContractHash, original.contractHash);
  assert.equal(revised.state, "active");
  assert.equal(revised.commitments[0].quantity.amount, 3);
  assert.equal(revised.commitments[0].dueDate, dueDate);
  await request(scopes.project, amendment, reviewer.key, 409);

  await request(scopes.project, { action: "draft_termination", contractId, expectedVersion: 2, reason: "The inspection was moved to a separate agreement." }, proposer.key, 201);
  await sign(scopes.project, contractId, proposer, true);
  assert.equal((await view(scopes.project, contractId, proposer)).state, "active");
  if (page) {
    await page.reload();
    await page.getByRole("button", { name: "Countersign proposal", exact: true }).click();
    await page.getByRole("button", { name: "Confirm proposal signature", exact: true }).click();
    await page.getByText("Proposal signature recorded.", { exact: true }).waitFor();
  } else await sign(scopes.project, contractId, reviewer, true);
  assert.equal((await view(scopes.project, contractId, proposer)).state, "terminated");

  const { contract: workspaceOffer } = await request(scopes.workspace, draftFields, proposer.key, 201);
  await request(scopes.project, { action: "cancel", contractId: workspaceOffer.id }, proposer.key, 404);
  await sign(scopes.workspace, workspaceOffer.id, proposer);
  await request(scopes.workspace, { action: "cancel", contractId: workspaceOffer.id }, reviewer.key);
  assert.equal((await view(scopes.workspace, workspaceOffer.id, reviewer)).state, "terminated");

  const expiresAt = new Date(Date.now() + 5_000).toISOString();
  const { contract: expiring } = await request(scopes.company, { ...draftFields, dueDate: expiresAt, title: "Expiring inspection offer" }, proposer.key, 201);
  const alertsUrl = `/api/core/inbox?${companyQuery}&filter=alerts`;
  const privateDraft = await request(alertsUrl, undefined, reviewer.key) as CoreInboxAlertPage;
  assert.ok(!privateDraft.alerts.some((alert) => "contractId" in alert && alert.contractId === expiring.id));
  await sign(scopes.company, expiring.id, proposer);
  const beforeExpiry = await request(alertsUrl, undefined, reviewer.key) as CoreInboxAlertPage;
  assert.ok(beforeExpiry.alerts.some((alert) => alert.kind === "commitment_due" && alert.contractId === expiring.id));
  await server.stop("SIGKILL");
  await delay(Math.max(0, Date.parse(expiresAt) + 100 - Date.now()));
  server = await startEconaraTestServer({ mode: "start", storage });
  assert.equal((await view(scopes.company, expiring.id, reviewer)).state, "expired");
  assert.equal((await view(scopes.project, contractId, reviewer)).state, "terminated");
  const { alerts } = await request(alertsUrl, undefined, reviewer.key) as CoreInboxAlertPage;
  const missed = alerts.filter((alert) => alert.kind === "commitment_missed" && alert.contractId === expiring.id);
  assert.equal(missed.length, 1);
  assert.equal(missed[0].acknowledgedAt, null);
  if (page) {
    await page.goto(`${server.baseUrl}/inbox?${companyQuery}&view=alerts`);
    const alert = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: expiring.metadata.title }) });
    await alert.getByRole("button", { name: "Mark as read" }).click();
    await alert.getByRole("button", { name: "Mark as read" }).waitFor({ state: "hidden" });
    await alert.getByRole("link", { name: "Open commitment" }).click();
    await page.locator(`[id="${expiring.id}"]`).getByText("Expired", { exact: true }).waitFor();
  } else await request(alertsUrl, { action: "acknowledge", id: missed[0].id }, reviewer.key);
  const inbox = await request(alertsUrl, undefined, reviewer.key) as CoreInboxAlertPage;
  assert.ok(inbox.alerts.find(({ id }) => id === missed[0].id)?.acknowledgedAt);
  const audit = await request(`/api/audit?${projectQuery}&category=commitment&traceId=${contractId}&format=evidence`);
  assert.ok(verifyScopedAuditEvidence(audit, audit.signerPublicKey));
  assert.ok(audit.entries.some(({ type }) => type === "CONTRACT_AMENDMENT_COMMITTED"));
  assert.ok(audit.entries.some(({ type }) => type === "CONTRACT_TERMINATED"));
  const expiredAudit = await request(`/api/audit?${companyQuery}&category=commitment&traceId=${expiring.id}`);
  assert.equal(expiredAudit.entries.filter(({ type }: { type: string }) => type === "CONTRACT_DEADLINE_MISSED").length, 1);
  assert.equal(expiredAudit.entries.filter(({ type }: { type: string }) => type === "CORE_INBOX_DEADLINE").length, 2);
});
