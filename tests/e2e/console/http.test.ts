import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startEconaraTestServer } from "../files/_harness";

test("the production console authenticates scoped actors and records independent approval", async (context) => {
  const server = await startEconaraTestServer({ mode: "start" });
  context.after(() => server.stop());
  const request = async (path: string, init: { status?: number; body?: object; key?: string | null } = {}) => {
    const headers = new Headers();
    const key = init.key === undefined ? server.operatorKey : init.key;
    if (key) headers.set("Authorization", `Bearer ${key}`);
    if (init.body) {
      headers.set("Content-Type", "application/json");
      headers.set("Idempotency-Key", randomUUID());
    }
    const response = await fetch(server.baseUrl + path, {
      headers,
      method: init.body ? "POST" : "GET",
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    const data = await response.json();
    assert.equal(response.status, init.status ?? 200, `${path}: ${data.error ?? response.status}`);
    return data;
  };

  assert.deepEqual(await request("/api/health", { key: null }), { ready: true });
  await request("/api/core/hierarchy", { key: null, status: 401 });
  await request("/api/core/my-work?rollup=true", { key: null, status: 401 });
  const { workspace } = await request("/api/core/hierarchy", {
    body: { action: "create_workspace", name: "Operations" }, status: 201,
  });
  const projectQuery = `workspaceId=${workspace.id}`;
  const { project } = await request(`/api/core/hierarchy?${projectQuery}`, {
    body: { action: "create_project", name: "Scheduling" }, status: 201,
  });
  const { resource } = await request("/api/core/resources", {
    body: { action: "register_resource", name: "Production capacity", unit: "units", amount: 100 }, status: 201,
  });
  for (const [scope, amount] of [[projectQuery, 65], [`${projectQuery}&projectId=${project.id}`, 30]] as const) {
    await request(`/api/hierarchy/snapshot?${scope}`, {
      body: { action: "allocate", resourceId: resource.id, amount },
    });
  }
  const createActor = async (name: string, kind: "human" | "agent", roleId: string) => {
    const { member } = await request("/api/core/access", { body: { action: "create_actor", name, kind }, status: 201 });
    for (const scope of [projectQuery, `${projectQuery}&projectId=${project.id}`]) {
      await request(`/api/core/access?${scope}`, { body: { action: "grant_role", actorId: member.actorId, roleId } });
    }
    const issued = await request("/api/core/access", {
      status: 201,
      body: { action: "issue_key", actorId: member.actorId, label: "Integration test" },
    });
    return { key: issued.key as string, actorId: member.actorId as string };
  };
  const requester = await createActor("Scheduling agent", "agent", "role:core:requester");
  const approver = await createActor("Operations reviewer", "human", "role:core:approver");
  const operations = `/api/core/operations?${projectQuery}&projectId=${project.id}`;
  const { operation } = await request(operations, {
    key: requester.key, status: 201,
    body: { action: "request", resourceId: resource.id, amount: 12, reason: "Reserve the production window" },
  });
  const myWork = "/api/core/my-work?rollup=true";
  const review = await request(`${myWork}&page=5&limit=1`, { key: approver.key });
  assert.equal(review.total, 1);
  assert.equal(review.page, 1);
  assert.equal(review.items[0].id, `approval:${operation.id}`);
  const target = new URL(review.items[0].href, server.baseUrl);
  assert.equal(target.pathname, "/operations");
  assert.equal(target.searchParams.get("operationId"), operation.id);
  const focused = await request(`/api/core${target.pathname}${target.search}`, { key: approver.key });
  assert.equal(focused.operations.length, 1);
  assert.equal(focused.operations[0].canReview, true);
  await request(`/api/core/operations?operationId=${operation.id}`, { status: 404 });
  assert.deepEqual((await request(myWork, { key: requester.key })).items, []);
  await request(operations, {
    key: requester.key, status: 403, body: { action: "approve", operationId: operation.id },
  });
  const approval = await request(operations, {
    key: approver.key, body: { action: "approve", operationId: operation.id },
  });
  assert.equal(approval.operation.status, "reserved");
  assert.deepEqual((await request(myWork, { key: approver.key })).items, []);
  const reservation = await request(myWork, { key: requester.key });
  assert.equal(reservation.items[0]?.id, `reservation:${operation.id}`);
  const { receipts } = await request(`${operations}&receipt=${operation.id}`, { key: requester.key });
  assert.equal(receipts.length, 2);
  assert.equal(receipts[1].entry.payload.event.actor.id, approver.actorId);
  assert.deepEqual((await request(`/api/core/workflows?${projectQuery}&projectId=${project.id}`, { key: requester.key })).executions, []);

  const selection = `${projectQuery}&projectId=${project.id}`;
  const retention = `/api/core/retention?${selection}`;
  const recordId = randomUUID();
  const details = `Restricted test ${randomUUID()}`;
  await request(retention, { body: { action: "create", recordId, category: "case_context", details, retentionDays: 30 }, status: 201 });
  await request(retention, { key: approver.key, status: 403 });
  const audit = await request(`/api/audit?${selection}&category=retention&traceId=${recordId}&format=evidence`);
  assert.ok(!JSON.stringify(audit).includes(details));
  assert.equal((await request(retention, { body: { action: "reveal", recordId } })).details, details);
  await request(retention, { body: { action: "erase", recordId } });
  await request(retention, { body: { action: "reveal", recordId }, status: 410 });
  const { records } = await request(retention);
  assert.equal(records[0].recordId, recordId);
  assert.ok(records[0].redactedAt);
});
