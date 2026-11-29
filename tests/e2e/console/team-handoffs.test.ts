import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startEconaraTestServer } from "../files/_harness";
import { verifyScopedAuditEvidence } from "../../../src/lib/core/scoped-audit";
import { handoffHref, type TeamHandoff } from "../../../src/lib/core/handoff-types";
import { consoleBrowserEnabled, launchConsoleBrowser } from "./console-browser";

test("scoped handoffs restrict recipients and recover private, attributed decisions", { timeout: 90_000 }, async (context) => {
  const storage = { dataDir: await mkdtemp(join(tmpdir(), "econara-handoffs-")), operatorKey: randomBytes(32).toString("base64url") };
  const boot = () => startEconaraTestServer({ mode: "start", storage });
  let server = await boot();
  context.after(async () => {
    try { await server.stop(); } finally { await rm(storage.dataDir, { recursive: true, force: true }); }
  });
  const api = async <T = Record<string, unknown>>(path: string, options: {
    key?: string; body?: object; status?: number; idempotency?: string;
  } = {}) => {
    const response = await fetch(server.baseUrl + path, {
      method: options.body ? "POST" : "GET", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${options.key ?? storage.operatorKey}`, "Content-Type": "application/json",
        "Idempotency-Key": options.idempotency ?? randomUUID() },
      body: options.body && JSON.stringify(options.body),
    });
    const data = await response.json() as T & { error?: string };
    assert.equal(response.status, options.status ?? 200, `${path}: ${data.error ?? response.status}`);
    return data;
  };

  const { companyId } = await api<{ companyId: string }>("/api/core/hierarchy");
  const company = new URLSearchParams({ companyId });
  const { workspace } = await api<{ workspace: { id: string } }>(`/api/core/hierarchy?${company}`, {
    body: { action: "create_workspace", name: "Maintenance" }, status: 201,
  });
  const ws = new URLSearchParams({ companyId, workspaceId: workspace.id });
  const { project } = await api<{ project: { id: string } }>(`/api/core/hierarchy?${ws}`, {
    body: { action: "create_project", name: "Inspection" }, status: 201,
  });
  const projectScope = new URLSearchParams({ ...Object.fromEntries(ws), projectId: project.id });
  const roles = "role:core:viewer";
  const addMember = async (name: string, projectAccess: boolean) => {
    const { member } = await api<{ member: { actorId: string } }>(`/api/core/access?${company}`, {
      body: { action: "create_actor", name, kind: "human" }, status: 201,
    });
    const body = { action: "grant_role", actorId: member.actorId, roleId: roles };
    await api(`/api/core/access?${ws}`, { body });
    if (projectAccess) await api(`/api/core/access?${projectScope}`, { body });
    const { key } = await api<{ key: string }>(`/api/core/access?${company}`, {
      body: { action: "issue_key", actorId: member.actorId, label: name }, status: 201,
    });
    return { id: member.actorId, key };
  };
  const author = await addMember("Inspection lead", true);
  const recipient = await addMember("Equipment technician", true);
  const peer = await addMember("Project observer", true);
  const workspaceOnly = await addMember("Workspace coordinator", false);
  const handoffs = `/api/core/handoffs?${projectScope}`;
  const { recipients } = await api<{ recipients: Array<{ id: string }> }>(`${handoffs}&recipients=true`, { key: author.key });
  assert.deepEqual(new Set(recipients.map(({ id }) => id)), new Set([recipient.id, peer.id]));

  const text = "Check the inspection slot with facilities before 14:00.";
  const body = { action: "create", recipientId: recipient.id, nextStep: text };
  await api(handoffs, { key: author.key, body: { ...body, recipientId: workspaceOnly.id }, status: 400 });
  await api(handoffs, { body, status: 403 });
  const creationKey = randomUUID();
  const send = () => api<{ handoff: TeamHandoff }>(handoffs, { key: author.key, body, status: 201, idempotency: creationKey });
  const [{ handoff }, retry] = await Promise.all([send(), send()]);
  assert.deepEqual(retry.handoff, handoff);
  await api(handoffs, { key: author.key, body: { ...body, nextStep: "A different request" }, status: 409, idempotency: creationKey });

  const incoming = `/api/core/handoffs?${company}&view=assigned&status=open`;
  assert.equal((await api<{ total: number }>(incoming, { key: recipient.key })).total, 1);
  assert.equal((await api<{ total: number }>(incoming, { key: peer.key })).total, 0);
  await api(`${handoffs}&id=${handoff.id}`, { key: peer.key, status: 404 });
  await api(`/api/core/handoffs?${ws}&id=${handoff.id}`, { key: recipient.key, status: 404 });
  await api(handoffs, { key: author.key, body: { action: "complete", id: handoff.id }, status: 403 });
  await api(handoffs, { key: recipient.key, body: { action: "cancel", id: handoff.id }, status: 403 });

  if (consoleBrowserEnabled) {
    const { browser, options } = await launchConsoleBrowser();
    try {
      const page = await browser.newPage(options);
      page.setDefaultTimeout(15_000);
      await page.goto(server.baseUrl + "/sign-in");
      await page.getByLabel("Access key", { exact: true }).fill(recipient.key);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForURL((url: URL) => url.pathname !== "/sign-in");
      const queue = page.getByRole("region", { name: "My work", exact: true });
      await queue.getByRole("heading", { name: text }).waitFor();
      await queue.getByRole("link", { name: "Open handoff" }).click();
      await page.waitForURL((url: URL) => url.pathname === "/projects/" + project.id &&
        url.searchParams.get("handoffId") === handoff.id);
      const dialog = page.getByRole("dialog", { name: "Team handoffs" });
      await dialog.getByText(text, { exact: true }).waitFor();
      await dialog.getByRole("button", { name: "Complete handoff" }).click();
      await dialog.getByText("Handoff completed.", { exact: true }).waitFor();
      await page.goto(server.baseUrl + "/overview");
      await queue.getByText("Nothing needs your action in this view.", { exact: true }).waitFor();
    } finally {
      await browser.close();
    }
  } else {
    const completion = { action: "complete", id: handoff.id };
    const completionKey = randomUUID();
    for (let count = 0; count < 2; count++) {
      const { handoff: result } = await api<{ handoff: TeamHandoff }>(handoffs, {
        key: recipient.key, body: completion, idempotency: completionKey,
      });
      assert.equal(result.closedBy?.id, recipient.id);
      assert.equal(result.status, "completed");
    }
  }
  assert.equal((await api<{ total: number }>(incoming, { key: recipient.key })).total, 0);

  const { handoff: race } = await api<{ handoff: TeamHandoff }>(handoffs, { key: author.key, body, status: 201 });
  const raceDecisions = await Promise.all([{ action: "complete", actor: recipient }, { action: "cancel", actor: author }].map(({ action, actor }) => {
    return fetch(server.baseUrl + handoffs, {
      method: "POST", signal: AbortSignal.timeout(15_000), body: JSON.stringify({ action, id: race.id }),
      headers: { Authorization: `Bearer ${actor.key}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    });
  }));
  assert.deepEqual(raceDecisions.map(({ status }) => status).sort(), [200, 409]);
  await Promise.all(raceDecisions.map((response) => response.arrayBuffer()));

  const { handoff: toRevoke } = await api<{ handoff: TeamHandoff }>(handoffs, { key: author.key, body, status: 201 });
  await api(`/api/core/access?${projectScope}`, { body: { action: "revoke_role", actorId: recipient.id, roleId: roles } });
  await api(handoffs, { key: recipient.key, body: { action: "complete", id: toRevoke.id }, status: 403 });
  assert.equal((await api<{ total: number }>(incoming, { key: recipient.key })).total, 0);
  await api(handoffs, { key: author.key, body: { action: "cancel", id: toRevoke.id } });

  const { handoff: workspaceHandoff } = await api<{ handoff: TeamHandoff }>(`/api/core/handoffs?${ws}`, {
    key: author.key, body: { ...body, recipientId: workspaceOnly.id, nextStep: "Review the end-of-shift schedule." }, status: 201,
  });
  assert.match(handoffHref(workspaceHandoff), /\/workspaces\//);

  await server.stop();
  server = await boot();
  const restored = (await send()).handoff;
  assert.equal(restored.status, "completed");
  assert.deepEqual(restored.closedBy, { id: recipient.id, name: "Equipment technician" });
  assert.equal((await api<{ total: number }>(incoming, { key: workspaceOnly.key })).total, 1);
  assert.equal((await api<{ handoff: TeamHandoff }>(`${handoffs}&id=${toRevoke.id}`, { key: author.key })).handoff.status, "cancelled");
  assert.equal((await api<{ total: number }>(incoming, { key: recipient.key })).total, 0);

  const audit = await api<{ signerPublicKey: string; entries: Array<{ actorId: string; subjectActorId?: string }> }>(
    `/api/audit?${projectScope}&category=handoff&traceId=${handoff.id}&format=evidence`,
  );
  assert.ok(verifyScopedAuditEvidence(audit, audit.signerPublicKey));
  assert.equal(audit.entries.length, 2);
  assert.ok(audit.entries.some((entry) => entry.actorId === author.id && entry.subjectActorId === recipient.id));
  assert.ok(audit.entries.some((entry) => entry.actorId === recipient.id));
  assert.ok(!JSON.stringify(audit).includes(text));
  const raw = await api(`/api/runtime?${company}&section=operations`);
  assert.ok(!JSON.stringify(raw).includes(text));
});
