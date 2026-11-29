import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startEconaraTestServer } from "../files/_harness";
import { signPayload, generateKeyPair } from "../../../src/lib/crypto/keys";
import { desktopShellFits, launchConsoleBrowser, consoleBrowserEnabled } from "./console-browser";
import { keyBindingMessage } from "../../../src/lib/core/signing-message";
import { verifyScopedAuditEvidence } from "../../../src/lib/core/scoped-audit";

test("scoped policy, constrained delegations, signed collateral, workflow versions and stored file controls survive restart", { timeout: 120_000 }, async t => {
  const storage = { dataDir: await mkdtemp(join(tmpdir(), "econara-governance-")), operatorKey: randomBytes(32).toString("base64url") };
  const boot = () => startEconaraTestServer({ mode: "start", storage });
  let server = await boot();
  t.after(async () => { try { await server.stop(); } finally { await rm(storage.dataDir, { recursive: true, force: true }); } });
  async function api(path: string, body?: object, key = storage.operatorKey, status = 200) {
    const response = await fetch(server.baseUrl + path, { method: body ? "POST" : "GET", signal: AbortSignal.timeout(15000),
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      body: body && JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, status, path + " " + JSON.stringify(result.error));
    return result;
  }
  const { companyId } = await api("/api/core/hierarchy");
  const company = "companyId=" + companyId;
  const { workspace } = await api("/api/core/hierarchy?" + company, { action: "create_workspace", name: "Maintenance" }, undefined, 201);
  const ws = company + "&workspaceId=" + workspace.id;
  const { project } = await api("/api/core/hierarchy?" + ws, { action: "create_project", name: "Inspection" }, undefined, 201);
  const projectScope = ws + "&projectId=" + project.id;
  const endpoint = (name: string) => "/api/core/" + name + "?" + projectScope;
  const { resource } = await api("/api/core/resources?" + company, { action: "register_resource", name: "Slots", unit: "units", amount: 40 }, undefined, 201);
  for (const scope of [ws, projectScope]) await api("/api/hierarchy/snapshot?" + scope, { action: "allocate", resourceId: resource.id, amount: 20 });
  const adjust = { action: "adjust_capacity", resourceId: resource.id, expectedTotal: 40, newTotal: 42, reason: "Verified count", commandId: randomUUID() };
  const result = await api("/api/core/resources?" + company, adjust, undefined, 201);
  assert.deepEqual(await api("/api/core/resources?" + company, adjust, undefined, 201), result);
  await api("/api/core/resources?" + company, { ...adjust, commandId: randomUUID() }, undefined, 409);
  await api("/api/core/resources?" + company, { ...adjust, expectedTotal: 42, newTotal: 3, commandId: randomUUID() }, undefined, 409);

  async function member(name: string, role: string) {
    const access = "/api/core/access?" + company;
    const { member } = await api(access, { action: "create_actor", name, kind: "human" }, undefined, 201);
    const actorId = member.actorId;
    await api("/api/core/access?" + ws, { action: "grant_role", actorId, roleId: role });
    await api(endpoint("access"), { action: "grant_role", actorId, roleId: role });
    const { key } = await api(access, { action: "issue_key", actorId, label: name }, undefined, 201);
    const pair = generateKeyPair();
    await api("/api/core/signing-keys?" + company, { publicKey: pair.publicKey,
      signature: signPayload(keyBindingMessage(companyId, actorId, pair.publicKey), pair.privateKey) }, key, 201);
    return { actorId, key: key as string, pair };
  }
  const manager = await member("Project manager", "role:core:manager");
  const delegated = await member("Planner", "role:core:viewer");
  const recipient = await member("Assistant", "role:core:viewer");
  async function issue(issuer: typeof manager, subject: typeof manager, amount: number, depth: number, until: string, parent?: string, status = 200) {
    const grants = endpoint("delegations");
    const { keys } = await api(grants, undefined, issuer.key);
    const { token, message } = await api(grants, { action: "prepare", subject: subject.actorId, amount, resourceId: resource.id,
      until, depth, parent, keyId: keys[0].keyId }, issuer.key);
    await api(grants, { action: "issue", token: { ...token, signature: signPayload(message, issuer.pair.privateKey) } }, issuer.key, status);
    return token.tokenId as string;
  }
  const until = new Date(Date.now() + 86400000).toISOString();
  const root = await issue(manager, delegated, 8, 1, until);
  await issue(delegated, recipient, 9, 0, until, root, 403);
  const child = await issue(delegated, recipient, 4, 0, until, root);
  const request = { action: "request", amount: 4, reason: "Schedule inspection", resourceId: resource.id, delegationId: child };
  await api(endpoint("operations"), { ...request, amount: 5 }, recipient.key, 403);
  await api(endpoint("operations"), request, recipient.key, 201);
  const workflow = { slug: "inspection", version: 1, displayName: "Reserve inspection", description: "Independent reservation",
    finish: "reserve", resourceId: resource.id, maximumAmount: 4 };
  const { name } = await api(endpoint("workflows"), { action: "publish", definition: workflow }, manager.key, 201);
  await api(endpoint("workflows"), { action: "publish", definition: { ...workflow, maximumAmount: 8 } }, manager.key, 409);
  const start = { action: "start", workflowName: name, version: "1", input: { resourceId: resource.id, amount: 3, reason: "Inspection" } };
  await api("/api/core/workflows?" + ws, start, undefined, 404);
  const run = await api(endpoint("workflows"), start, manager.key, 201);
  assert.equal(run.state, "paused");

  const policy = { reminderMinutes: 30, escalateMinutes: 60, approvalMinutes: 45, recoveryMinutes: 20, quietStartUtc: 23, quietEndUtc: 6 };
  await api(endpoint("inbox"), { action: "set_policy", revision: 0, policy }, manager.key);
  await api(endpoint("inbox"), { action: "set_policy", revision: 0, policy }, manager.key, 409);
  const contractApi = endpoint("commitments");
  const { contract } = await api(contractApi, { action: "draft", title: "Inspection", terms: "Use one slot", amount: 1, resourceId: resource.id,
    dueDate: until, counterpartyId: delegated.actorId, escrowAmount: 2, serviceLevels: [{ metric: "amount", comparator: "gte", targetValue: 2 },
      { metric: "observed:temperature", comparator: "lte", targetValue: 25 }] }, manager.key, 201);
  async function sign(actor: typeof manager, proposal = false) {
    const { commitments } = await api(contractApi, undefined, actor.key);
    const row = commitments.find((c: { id: string }) => c.id === contract.id);
    const source = proposal ? row.proposal : row;
    return api(contractApi, { action: proposal ? "sign_proposal" : "sign", contractId: contract.id, proposalId: source.id,
      signature: signPayload(source.signed.message, actor.pair.privateKey) }, actor.key);
  }
  await sign(manager); await sign(delegated);
  await api(contractApi, { action: "activate", contractId: contract.id }, delegated.key, 403);
  await api(contractApi, { action: "activate", contractId: contract.id }, manager.key);
  const capacity = async () => (await api(endpoint("operations"), undefined, manager.key)).resources.find((r: { resourceId: string }) => r.resourceId === resource.id);
  assert.equal((await capacity()).reservedCapacity, 2);
  const files = endpoint("files");
  async function upload(url: string, bytes: string, key: string, expected: number) {
    const response = await fetch(server.baseUrl + url, { method: "POST", body: bytes, headers: { Authorization: "Bearer " + key, "Content-Type": "application/octet-stream" } });
    const json = await response.json(); assert.equal(response.status, expected, JSON.stringify(json)); return json;
  }
  const { id: fileId } = await upload(files + "&name=log.txt", "one", manager.key, 201);
  await api(files, { action: "share", fileId, actorId: delegated.actorId, expiresAt: until }, manager.key);
  await upload(files + "&replace=" + fileId + "&version=1", "two", delegated.key, 200);
  await upload(files + "&replace=" + fileId + "&version=1", "three", delegated.key, 409);
  await api(files, { action: "link_resource", resourceId: resource.id, fileId }, manager.key);
  const details = await api(files + "&details=" + fileId, undefined, manager.key);
  assert.equal(details.versions.length, 2); assert.equal(details.links[0].targetId, resource.id);
  await api(files, { action: "revoke_share", fileId, grantId: details.shares[0].id }, manager.key);
  await upload(files + "&replace=" + fileId + "&version=2", "three", delegated.key, 403);
  await api(files, { action: "restore_version", fileId, version: 2, sourceVersion: 1 }, manager.key);
  await api(files, { action: "copy", fileId, name: "log-copy.txt" }, manager.key);
  const inspect = { slug: "verify-evidence", version: 1, displayName: "Verify evidence", description: "Verify file and commitment",
    finish: "inspect", checks: [
      { name: "verify-file", type: "file_digest", targetId: fileId, expected: createHash("sha256").update("one").digest("hex"), dependencies: [] },
      { name: "verify-contract", type: "commitment_state", targetId: contract.id, expected: "active", dependencies: ["verify-file"] },
    ] };
  const { name: inspectionName } = await api(endpoint("workflows"), { action: "publish", definition: inspect }, manager.key, 201);
  await api(endpoint("workflows"), { action: "publish", definition: { ...inspect, checks: [
    { ...inspect.checks[0], dependencies: ["verify-contract"] }, inspect.checks[1],
  ] } }, manager.key, 400);
  const startInspection = () => api(endpoint("workflows"), { action: "start", workflowName: inspectionName, version: "1", input: {} }, manager.key, 201);
  const checked = await startInspection(); assert.equal(checked.state, "completed"); assert.equal(checked.completedCount, 2);
  await api("/api/core/access?" + company, { action: "grant_role", actorId: manager.actorId, roleId: "role:admin" });
  for (const version of [1, 2]) await api(files, { action: "promote", fileId, name: "Inspection log", targetEnv: "staging", version }, manager.key);
  const pins = (await api(files + "&details=" + fileId, undefined, manager.key)).pins;
  await api(files, { action: "rollback", fileId, current: pins.find((p: { pinnedVersion: number }) => p.pinnedVersion === 2).id,
    target: pins.find((p: { pinnedVersion: number }) => p.pinnedVersion === 1).id }, manager.key);
  const activity = await fetch(server.baseUrl + endpoint("stream"), { headers: { Authorization: "Bearer " + manager.key }, signal: AbortSignal.timeout(5000) });
  const reader = activity.body!.getReader();
  try { assert.match(new TextDecoder().decode((await reader.read()).value), /event: activity/); } finally { await reader.cancel(); }

  await server.stop(); server = await boot();
  assert.equal((await startInspection()).state, "completed");
  const restoredPins = (await api(files + "&details=" + fileId, undefined, manager.key)).pins;
  assert.deepEqual(restoredPins.filter((p: { status: string }) => p.status === "active").map((p: { pinnedVersion: number }) => p.pinnedVersion), [1]);
  assert.equal((await capacity()).reservedCapacity, 2);
  assert.deepEqual((await api(endpoint("inbox") + "&filter=alerts", undefined, manager.key)).policy, policy);
  await api(endpoint("delegations"), { action: "revoke", tokenId: root, reason: "Duty ended" }, manager.key);
  await api(endpoint("operations"), request, recipient.key, 403);
  await api(endpoint("operations"), { action: "approve", operationId: run.execution.operationId }, undefined);
  const resumed = await api(endpoint("workflows") + "&workflowId=" + run.workflowId, undefined, manager.key);
  assert.equal(resumed.execution.workflowVersion, "1");
  const evidence = await api("/api/audit?" + projectScope + "&format=evidence&action=files:update&footprintKey=" + encodeURIComponent("files/" + fileId + "/head"), undefined, manager.key);
  assert.equal(evidence.entries.length, 1); assert.ok(verifyScopedAuditEvidence(evidence, evidence.signerPublicKey));
  const bytes = await fetch(server.baseUrl + files + "&download=" + fileId, { headers: { Authorization: "Bearer " + delegated.key } });
  assert.equal(await bytes.text(), "one");
  const performed = await api(endpoint("operations"), { action: "request", resourceId: resource.id, amount: 1, reason: "Complete inspection" }, manager.key, 201);
  for (const action of ["approve", "fulfill"]) await api(endpoint("operations"), { action, operationId: performed.operation.id });
  await api(contractApi, { action: "fulfill", contractId: contract.id, operationId: performed.operation.id }, manager.key, 409);
  const keyId = (await api(endpoint("delegations"), undefined, delegated.key)).keys[0].keyId;
  const observation = { contractId: contract.id, metric: "observed:temperature", value: 20, keyId };
  const prepared = await api(contractApi, { ...observation, action: "prepare_observation" }, delegated.key);
  const signed = { ...observation, action: "observe", signature: signPayload(prepared.message, delegated.pair.privateKey) };
  await api(contractApi, { ...signed, value: 18 }, delegated.key, 403);
  await api(contractApi, signed, delegated.key);
  const breach = await api(contractApi, { action: "fulfill", contractId: contract.id, operationId: performed.operation.id }, manager.key);
  assert.equal(breach.contract.state, "breached"); assert.equal(breach.contract.closedReason, "sla_breached");
  if (consoleBrowserEnabled) {
    const { browser, options } = await launchConsoleBrowser();
    try {
      const page = await browser.newPage(options);
      page.setDefaultTimeout(15000);
      await page.goto(server.baseUrl + "/sign-in");
      await page.getByLabel("Access key", { exact: true }).fill(manager.key);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForURL("**/overview");
      await page.goto(server.baseUrl + "/automations?" + projectScope);
      await page.getByLabel("Workflow version").selectOption(inspectionName);
      if (!options.isMobile) await page.waitForFunction(desktopShellFits, undefined, { timeout: 5000 });
      await page.getByRole("button", { name: "Run inspection" }).click();
      await page.getByText("Inspection run recorded.", { exact: true }).waitFor();
      await page.getByText("Publish a scoped workflow", { exact: true }).click();
      await page.getByLabel("Outcome", { exact: true }).selectOption("inspect");
      await page.getByRole("button", { name: "Add check" }).click();
      await page.getByLabel("Step identifier", { exact: true }).fill("check-capacity");
      await page.getByLabel("Record ID", { exact: true }).fill(resource.id);
      await page.getByLabel("Required value").fill("1");
      await page.getByLabel("Name", { exact: true }).fill("Scoped inspection");
      await page.getByLabel("Workflow identifier").fill("scoped-inspection");
      await page.getByLabel("Description", { exact: true }).fill("Confirm capacity");
      await page.getByRole("button", { name: "Publish version", exact: true }).click();
      await page.getByText("Workflow version published.", { exact: true }).waitFor();
    } finally { await browser.close(); }
  }
  await api(contractApi, { action: "dispute", contractId: contract.id, reason: "Inspect collateral" }, delegated.key);
  await api(contractApi, { action: "draft_termination", expectedVersion: 1, contractId: contract.id, reason: "Both parties agree" }, manager.key, 201);
  await sign(manager, true); await sign(delegated, true);
  assert.equal((await capacity()).reservedCapacity, 3);
});
