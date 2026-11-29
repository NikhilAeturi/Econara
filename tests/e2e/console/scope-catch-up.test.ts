import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { ScopeCatchUpPage } from "../../../src/lib/core/scope-catch-up-types";
import { startEconaraTestServer } from "../files/_harness";

test("catch-up keeps scoped sources and per-actor checkpoints across restart", { timeout: 90_000 }, async (context) => {
  const storage = {
    operatorKey: randomBytes(32).toString("base64url"),
    dataDir: await mkdtemp(join(tmpdir(), "econara-catch-up-")),
  };
  const boot = () => startEconaraTestServer({ mode: "start", storage, startupTimeoutMs: 25_000 });
  let server: Awaited<ReturnType<typeof boot>> | undefined;
  context.after(async () => {
    try { await server?.stop(); }
    finally { await rm(storage.dataDir, { recursive: true, force: true }); }
  });
  server = await boot();

  async function request<T = unknown>(path: string, options: { key?: string; body?: object; status?: number } = {}) {
    const response = await fetch(server!.baseUrl + path, {
      method: options.body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${options.key ?? storage.operatorKey}`,
        ...(options.body ? { "Content-Type": "application/json", "Idempotency-Key": randomUUID() } : {}),
      },
      body: options.body && JSON.stringify(options.body),
      signal: AbortSignal.timeout(10_000),
    });
    const result = await response.json() as T & { error?: string };
    assert.equal(response.status, options.status ?? 200, `${path}: ${result.error ?? ""}`);
    return result;
  }

  const { workspace } = await request<{ workspace: { id: string } }>("/api/core/hierarchy", {
    body: { action: "create_workspace", name: "Pump maintenance" }, status: 201,
  });
  const { workspace: privateWorkspace } = await request<{ workspace: { id: string } }>("/api/core/hierarchy", {
    body: { action: "create_workspace", name: "Restricted engineering" }, status: 201,
  });
  const workspaceQuery = new URLSearchParams({ workspaceId: workspace.id }).toString();
  const privateQuery = new URLSearchParams({ workspaceId: privateWorkspace.id }).toString();
  const { project } = await request<{ project: { id: string } }>(`/api/core/hierarchy?${workspaceQuery}`, {
    body: { action: "create_project", name: "Pump repair" }, status: 201,
  });
  const projectQuery = `${workspaceQuery}&projectId=${encodeURIComponent(project.id)}`;

  const { member } = await request<{ member: { actorId: string } }>("/api/core/access", {
    body: { action: "create_actor", kind: "agent", name: "Maintenance scheduler" }, status: 201,
  });
  const { key } = await request<{ key: string }>("/api/core/access", {
    body: { action: "issue_key", actorId: member.actorId, label: "Catch-up acceptance" }, status: 201,
  });
  for (const scope of [workspaceQuery, projectQuery]) {
    await request(`/api/core/access?${scope}`, {
      body: { action: "grant_role", actorId: member.actorId, roleId: "role:core:requester" },
    });
  }

  const { resource } = await request<{ resource: { id: string } }>("/api/core/resources", {
    body: { action: "register_resource", name: "Maintenance capacity", amount: 10, unit: "units" }, status: 201,
  });
  for (const scope of [workspaceQuery, projectQuery]) {
    await request(`/api/hierarchy/snapshot?${scope}`, { body: { action: "allocate", resourceId: resource.id, amount: 8 } });
  }

  async function upload(scope: string, name: string) {
    const response = await fetch(`${server!.baseUrl}/api/core/files?${scope}&name=${encodeURIComponent(name)}`, {
      method: "POST", headers: { Authorization: `Bearer ${storage.operatorKey}`, "Content-Type": "application/octet-stream" },
      body: name, signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, 201);
    return (await response.json() as { id: string }).id;
  }

  const workspacePath = `/api/core/catch-up?${workspaceQuery}`;
  const projectPath = `/api/core/catch-up?${projectQuery}`;
  const privatePath = `/api/core/catch-up?${privateQuery}`;
  const start = { action: "start" };
  const read = (path: string) => request<ScopeCatchUpPage>(path, { key });
  const mark = (path: string, ids: string[], status?: number) =>
    request(path, { key, body: { action: "mark_reviewed", ids }, status });

  await upload(projectQuery, "Previous notes.txt");
  assert.deepEqual(await read(workspacePath), { since: null, items: [], hasMore: false });
  await request(workspacePath, { key, body: start });
  await request(projectPath, { key, body: start });
  await request(workspacePath, { body: start });
  await request(privatePath, { body: start });
  assert.deepEqual((await read(projectPath)).items, []);
  await request(privatePath, { key, status: 403 });
  await request(privatePath, { key, body: start, status: 403 });

  const file = await upload(projectQuery, "Pump test record.txt");
  await upload(privateQuery, "Private calibration.txt");
  const hidden = (await request<ScopeCatchUpPage>(privatePath)).items[0];
  assert.ok(hidden);
  await mark(workspacePath, [hidden.id], 409);

  const workflowPath = `/api/core/workflows?${projectQuery}`;
  const { workflowId } = await request<{ workflowId: string }>(workflowPath, {
    key, status: 201, body: { action: "start", workflowName: "resource-fulfillment", version: "1",
      input: { resourceId: resource.id, amount: 2, reason: "Reserve capacity for pump maintenance." } },
  });
  async function execution(state: string) {
    for (let attempts = 0; attempts < 80; attempts++) {
      const { execution } = await request<{ execution: { state: string; operationId?: string } }>(
        `${workflowPath}&workflowId=${encodeURIComponent(workflowId)}`, { key });
      if (execution.state === state) return execution;
      await delay(50);
    }
    assert.fail(`The workflow did not become ${state}.`);
  }
  const pending = await execution("paused");
  assert.ok(pending.operationId);
  const note = "The pump review confirmed the requested capacity.";
  await request(`/api/core/operations?${projectQuery}`, { body: { action: "approve", operationId: pending.operationId, note } });
  await execution("completed");

  const displayed = await read(workspacePath);
  assert.ok(displayed.since);
  assert.equal(displayed.hasMore, false);
  assert.deepEqual(displayed.items.map(({ source }) => source), ["file", "operation", "operation", "workflow"]);
  assert.equal(displayed.items[0].sourceId, file);
  assert.equal(displayed.items[1].detail, note);
  assert.equal(displayed.items[3].sourceId, workflowId);

  const lateA = await upload(projectQuery, "Inspection results.txt");
  const lateB = await upload(projectQuery, "Repair completion.txt");
  assert.equal((await read(workspacePath)).hasMore, true);
  await mark(workspacePath, [displayed.items[1].id], 409);
  await mark(workspacePath, displayed.items.map(({ id }) => id));
  await mark(workspacePath, displayed.items.map(({ id }) => id));
  await request(workspacePath, { key, body: start });
  const tail = await read(workspacePath);
  assert.deepEqual(tail.items.map(({ sourceId }) => sourceId), [lateA, lateB]);
  assert.equal((await read(projectPath)).items[0].sourceId, file);
  assert.equal((await request<ScopeCatchUpPage>(workspacePath)).items[0].sourceId, file);

  await server.stop();
  server = await boot();
  assert.deepEqual(await read(workspacePath), tail);
  await mark(workspacePath, tail.items.map(({ id }) => id));
  assert.deepEqual((await read(workspacePath)).items, []);
});
