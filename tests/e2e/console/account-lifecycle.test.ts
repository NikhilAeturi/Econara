import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startEconaraTestServer } from "../files/_harness";
import { launchConsoleBrowser, consoleBrowserEnabled } from "./console-browser";

type Identity = { actorId: string; roles: string[]; offboardedAt?: string };
type Key = { key: string; credential: { id: string; actorId: string; rotatedFrom?: string } };
type Invite = { token: string; invite: { id: string; actorId: string; expiresAt: string } };

async function exerciseAccountUI(baseUrl: string, operatorKey: string, actorId: string) {
  const { browser, options, label } = await launchConsoleBrowser();
  try {
    const admin = await browser.newPage(options);
    admin.setDefaultTimeout(15_000);
    await admin.goto(`${baseUrl}/sign-in`);
    await admin.getByLabel("Access key", { exact: true }).fill(operatorKey);
    await admin.getByRole("button", { name: "Sign in", exact: true }).click();
    await admin.waitForURL("**/overview");
    await admin.goto(`${baseUrl}/people-access`);
    await admin.getByLabel("Manage identity").selectOption(actorId);
    await admin.getByRole("button", { name: "Create invitation", exact: true }).click();
    const link = await admin.getByLabel("Share privately. This link works once and expires in 24 hours.").inputValue();
    assert.equal(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    const recipient = await browser.newPage(options);
    recipient.setDefaultTimeout(15_000);
    await recipient.goto(link);
    await recipient.getByRole("button", { name: "Accept invitation", exact: true }).click();
    await recipient.getByRole("heading", { name: "Save your access key" }).waitFor();
    const currentKey = await recipient.getByLabel("Personal access key", { exact: true }).inputValue();
    assert.equal(new URL(recipient.url()).hash, "");
    assert.equal(await recipient.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await recipient.getByRole("link", { name: "Continue to Econara", exact: true }).click();
    await recipient.waitForURL("**/overview");
    await recipient.goto(`${baseUrl}/settings`);
    await recipient.getByRole("button", { name: "Rotate my key", exact: true }).click();
    await recipient.getByLabel("Current access key", { exact: true }).fill(currentKey);
    await recipient.getByRole("button", { name: "Confirm rotation", exact: true }).click();
    await recipient.getByLabel("Save your new access key. It is shown once.").waitFor();
    assert.equal(await recipient.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    return label;
  } finally {
    await browser.close();
  }
}

test("account onboarding, rotation, recovery, and offboarding survive a production restart", { timeout: 80_000 }, async (context) => {
  const storage = { dataDir: await mkdtemp(join(tmpdir(), "econara-account-lifecycle-")), operatorKey: randomBytes(32).toString("base64url") };
  const boot = () => startEconaraTestServer({ mode: "start", storage, startupTimeoutMs: 20_000 });
  let server: Awaited<ReturnType<typeof boot>> | undefined;
  context.after(async () => {
    await server?.stop();
    await rm(storage.dataDir, { recursive: true, force: true });
  });
  server = await boot();

  async function request<T = object>(path: string, options: {
    body?: object; status?: number; key?: string | null; cookie?: string; sameOrigin?: boolean;
  } = {}) {
    const key = options.cookie || options.key === null ? undefined : options.key ?? storage.operatorKey;
    const headers = new Headers();
    if (key) headers.set("Authorization", `Bearer ${key}`);
    if (options.cookie) headers.set("Cookie", options.cookie);
    if (options.sameOrigin) headers.set("Origin", server!.baseUrl);
    if (options.body) headers.set("Content-Type", "application/json");
    const response = await fetch(`${server!.baseUrl}${path}`, {
      headers, method: options.body ? "POST" : "GET", body: options.body && JSON.stringify(options.body), signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json() as T & { error?: string };
    if (options.status !== undefined) assert.equal(response.status, options.status, `${path}: ${data.error ?? response.status}`);
    const cookie = response.headers.getSetCookie().find((value) => value.startsWith("econara_actor=ecs1."))?.split(";")[0];
    return { data, cookie, status: response.status, headers: response.headers };
  }

  const access = (body: object, status = 200, query = "") => request(`/api/core/access${query}`, { body, status });
  const member = async (name: string, kind: "human" | "agent") =>
    (await request<{ member: Identity }>("/api/core/access", { body: { action: "create_actor", name, kind }, status: 201 })).data.member;
  const invite = async (actorId: string, purpose: "onboard" | "recover" = "onboard") =>
    (await request<Invite>("/api/core/access", { body: { action: "invite", actorId, purpose }, status: 201 })).data;
  const issue = async (actorId: string) =>
    (await request<Key>("/api/core/access", { body: { action: "issue_key", actorId, label: "Account integration" }, status: 201 })).data;
  const redeem = (token: string, status?: number) => request<Key>("/api/session", {
    key: null, sameOrigin: true, body: { action: "redeem_invite", token }, status,
  });

  const person = await member("Named person", "human");
  const { data: { workspace } } = await request<{ workspace: { id: string } }>("/api/core/hierarchy", {
    body: { action: "create_workspace", name: "Account verification" }, status: 201,
  });
  const workspaceQuery = `?workspaceId=${workspace.id}`;
  const { data: { project } } = await request<{ project: { id: string } }>(`/api/core/hierarchy${workspaceQuery}`, {
    body: { action: "create_project", name: "Identity scope" }, status: 201,
  });
  const projectQuery = `${workspaceQuery}&projectId=${project.id}`;
  for (const query of ["", workspaceQuery, projectQuery]) {
    await access({ action: "grant_role", actorId: person.actorId, roleId: "role:core:viewer" }, 200, query);
  }
  const disabledInvite = await invite(person.actorId);
  const invitation = await invite(person.actorId);
  const lifetime = Date.parse(invitation.invite.expiresAt) - Date.now();
  assert.ok(lifetime > 23 * 3_600_000 && lifetime <= 24 * 3_600_000);
  await redeem(disabledInvite.token, 401);
  await request("/api/session", { key: null, body: { action: "redeem_invite", token: invitation.token }, status: 403 });
  const redemption = await Promise.all([redeem(invitation.token), redeem(invitation.token)]);
  assert.deepEqual(redemption.map(({ status }) => status).sort(), [201, 401]);
  const accepted = redemption.find(({ status }) => status === 201)!;
  assert.equal(accepted.data.credential.actorId, person.actorId);
  assert.equal(accepted.headers.get("cache-control"), "private, no-store");
  assert.ok(accepted.cookie);
  await request(`/api/core/operations${projectQuery}`, { cookie: accepted.cookie, status: 200 });
  await request("/api/core/access", { cookie: accepted.cookie, sameOrigin: true, body: { action: "offboard", actorId: person.actorId }, status: 403 });

  const inactiveBrowserSecret = await issue(person.actorId);
  await request("/api/session", { cookie: accepted.cookie, sameOrigin: true, body: { action: "rotate" }, status: 403 });
  await request("/api/session", { cookie: accepted.cookie, sameOrigin: true, body: { action: "rotate", key: inactiveBrowserSecret.key }, status: 403 });
  const rotated = await request<Key>("/api/session", { cookie: accepted.cookie, sameOrigin: true, body: { action: "rotate", key: accepted.data.key }, status: 201 });
  assert.equal(rotated.data.credential.rotatedFrom, accepted.data.credential.id);
  assert.ok(rotated.cookie);
  await request("/api/session", { cookie: rotated.cookie, status: 200 });
  await request("/api/session", { cookie: accepted.cookie, status: 401 });
  await request("/api/session", { key: accepted.data.key, status: 401 });

  const additional = await issue(person.actorId);
  const recovery = await invite(person.actorId, "recover");
  await request("/api/session", { cookie: rotated.cookie, status: 401 });
  await request("/api/session", { key: additional.key, status: 401 });
  const recovered = await redeem(recovery.token, 201);
  assert.equal(recovered.data.credential.actorId, person.actorId);
  assert.ok(recovered.cookie);
  await request(`/api/core/operations${projectQuery}`, { cookie: recovered.cookie, status: 200 });

  const agent = await member("Named integration", "agent");
  const originalAgentKey = await issue(agent.actorId);
  const agentRotation = await request<Key>("/api/session", { key: originalAgentKey.key, body: { action: "rotate" }, status: 201 });
  assert.equal(agentRotation.cookie, undefined);
  await request("/api/session", { key: originalAgentKey.key, status: 401 });
  await request("/api/session", { key: agentRotation.data.key, status: 200 });
  const adminRotation = await request<Key>("/api/core/access", {
    body: { action: "rotate_key", credentialId: agentRotation.data.credential.id }, status: 201,
  });
  await request("/api/session", { key: agentRotation.data.key, status: 401 });
  await request("/api/session", { key: adminRotation.data.key, status: 200 });

  await access({ action: "offboard", actorId: person.actorId });
  const invitedPerson = await member("Pending invitation", "human");
  const pending = await invite(invitedPerson.actorId);
  await access({ action: "offboard", actorId: invitedPerson.actorId });
  await redeem(pending.token, 401);
  await request("/api/session", { cookie: recovered.cookie, status: 401 });
  await access({ action: "issue_key", actorId: person.actorId, label: "Disabled" }, 409);
  await access({ action: "grant_role", actorId: person.actorId, roleId: "role:core:viewer" }, 409, projectQuery);

  await server.stop("SIGKILL");
  server = await boot();
  await redeem(invitation.token, 401);
  await redeem(pending.token, 401);
  await request("/api/session", { key: recovered.data.key, status: 401 });
  await request("/api/session", { key: adminRotation.data.key, status: 200 });
  const { data } = await request<{ members: Identity[]; bindings: { actorId: string }[] }>("/api/core/access", { status: 200 });
  assert.ok(data.members.find(({ actorId }) => actorId === person.actorId)?.offboardedAt);
  assert.deepEqual(data.members.find(({ actorId }) => actorId === person.actorId)?.roles, []);
  assert.ok(!data.bindings.some(({ actorId }) => actorId === person.actorId));
  const listing = JSON.stringify(data);
  assert.ok(!listing.includes(invitation.token) && !listing.includes(recovered.data.key) && !listing.includes('"digest"'));

  if (consoleBrowserEnabled) {
    const invitee = await member("Browser onboarding", "human");
    await access({ action: "grant_role", actorId: invitee.actorId, roleId: "role:core:viewer" });
    const label = await exerciseAccountUI(server.baseUrl, storage.operatorKey, invitee.actorId);
    context.diagnostic(`Invitation and rotation completed using ${label}.`);
  }
});
