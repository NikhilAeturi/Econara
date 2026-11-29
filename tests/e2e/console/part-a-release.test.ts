import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { verifyWorkflowEvidence, type WorkflowEvidence } from "../../../src/lib/core/workflow-evidence";
import { verifyScopedAuditEvidence } from "../../../src/lib/core/scoped-audit";
import type { AuditPage, ScopedAuditEvidence } from "../../../src/lib/core/audit-types";
import type { CoreInboxPage } from "../../../src/lib/core/inbox-types";
import type { CoreMetrics } from "../../../src/lib/core/metrics";
import type { ResourceOperationEvent } from "../../../src/lib/core/resource-types";
import type { ScopedResourceAllocation } from "../../../src/lib/hierarchy/types";
import { startEconaraTestServer } from "../files/_harness";
import { desktopShellFits, launchConsoleBrowser, consoleBrowserEnabled } from "./console-browser";

type Actor = { actorId: string; key: string };
type Workflow = {
  workflowId: string;
  state: string;
  waitingReason?: string;
  operationId?: string;
};
const reason = "Reserve time for an equipment inspection";
const decisionNote = "Inspection window independently approved";

async function approveInBrowser(baseUrl: string, projectId: string, reviewer: Actor) {
  const { browser, options, label } = await launchConsoleBrowser();
  try {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(15_000);
    await page.goto(`${baseUrl}/inbox`);
    await page.getByLabel("Access key", { exact: true }).fill(reviewer.key);
    await page.getByLabel("Access key", { exact: true }).press("Enter");
    await page.waitForURL("**/overview");
    const session = await page.request.get(`${baseUrl}/api/session`);
    assert.equal(session.status(), 200);
    assert.equal((await session.json()).actor.actorId, reviewer.actorId);
    await page.goto(`${baseUrl}/projects/${projectId}?channel=agent-operations`);
    await page.getByRole("heading", { name: "Quarterly inspection" }).waitFor();
    await page.getByText("Awaiting approval", { exact: true }).waitFor();
    const errors: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
    await page.getByText(reason, { exact: true }).waitFor();
    const requestCard = page.getByRole("listitem").filter({ has: page.getByText(reason, { exact: true }) });
    await requestCard.locator("summary").filter({ hasText: /^Decision brief$/ }).click();
    await requestCard.getByText(/Approval would hold/).waitFor();
    assert.match(await requestCard.getByRole("link", { name: "Signed request receipt" }).getAttribute("href"), /[?&]receipt=/);
    if (!options.isMobile) await page.waitForFunction(desktopShellFits, undefined, { timeout: 5000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "Inbox must fit a selected viewport");
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await page.getByLabel("Decision note").fill(decisionNote);
    const [response] = await Promise.all([
      page.waitForResponse((candidate: { url(): string; request(): { method(): string } }) =>
        new URL(candidate.url()).pathname === "/api/core/operations" && candidate.request().method() === "POST"),
      page.getByRole("button", { name: "Confirm decision", exact: true }).click(),
    ]);
    assert.equal(response.status(), 200);
    assert.deepEqual(errors, []);
    return label;
  } finally {
    await browser.close();
  }
}

test("a fresh company runs and recovers an agent workflow with independent, verifiable approval", { timeout: 90_000 }, async (context) => {
  const storage = {
    dataDir: await mkdtemp(join(tmpdir(), "econara-part-a-release-")),
    operatorKey: randomBytes(32).toString("base64url"),
  };
  const boot = () => startEconaraTestServer({ mode: "start", storage, startupTimeoutMs: 20_000 });
  let server: Awaited<ReturnType<typeof boot>> | undefined;
  context.after(async () => {
    try {
      await server?.stop();
    } finally {
      await rm(storage.dataDir, { recursive: true, force: true });
    }
  });
  server = await boot();

  const request = async <T = object>(path: string, {
    key = storage.operatorKey, body, status = 200, idempotencyKey = randomUUID(),
  }: { key?: string | null; body?: object; status?: number; idempotencyKey?: string } = {}) => {
    const headers = new Headers();
    if (key) headers.set("Authorization", `Bearer ${key}`);
    if (body) {
      headers.set("Content-Type", "application/json");
      headers.set("Idempotency-Key", idempotencyKey);
    }
    const response = await fetch(server!.baseUrl + path, {
      method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json() as T & { error?: string };
    assert.equal(response.status, status, `${path}: ${data.error ?? response.status}`);
    return data;
  };

  await request("/api/core/hierarchy", { key: null, status: 401 });
  const { companyId: otherCompanyId } = await request<{ companyId: string }>("/api/core/hierarchy");
  const { companyId } = await request<{ companyId: string }>("/api/core/hierarchy", {
    body: { action: "create_company", name: "Equipment Operations" }, status: 201,
  });
  const companyQuery = new URLSearchParams({ companyId }).toString();
  const access = `/api/core/access?${companyQuery}`;
  const createActor = async (name: string, kind: "human" | "agent", key?: string): Promise<Actor> => {
    const { member } = await request<{ member: { actorId: string } }>(access, {
      key, body: { action: "create_actor", name, kind }, status: 201,
    });
    const credential = await request<{ key: string }>(access, {
      key, body: { action: "issue_key", label: "Acceptance test", actorId: member.actorId }, status: 201,
    });
    return { actorId: member.actorId, key: credential.key };
  };
  const admin = await createActor("Equipment administrator", "human");
  await request(access, { body: { action: "grant_role", actorId: admin.actorId, roleId: "role:admin" } });
  const { workspace } = await request<{ workspace: { id: string } }>(`/api/core/hierarchy?${companyQuery}`, {
    key: admin.key, body: { action: "create_workspace", name: "Maintenance" }, status: 201,
  });
  const { workspace: otherWorkspace } = await request<{ workspace: { id: string } }>(`/api/core/hierarchy?${companyQuery}`, {
    key: admin.key, body: { action: "create_workspace", name: "Shipping" }, status: 201,
  });
  const workspaceQuery = new URLSearchParams({ companyId, workspaceId: workspace.id }).toString();
  const { project } = await request<{ project: { id: string } }>(`/api/core/hierarchy?${workspaceQuery}`, {
    key: admin.key, body: { action: "create_project", name: "Quarterly inspection" }, status: 201,
  });
  const projectQuery = new URLSearchParams({ companyId, workspaceId: workspace.id, projectId: project.id }).toString();
  const { resource } = await request<{ resource: { id: string } }>(`/api/core/resources?${companyQuery}`, {
    key: admin.key, body: { action: "register_resource", name: "Inspection capacity", unit: "units", amount: 100 }, status: 201,
  });
  for (const [scope, amount] of [[workspaceQuery, 60], [projectQuery, 20]] as const) {
    await request(`/api/hierarchy/snapshot?${scope}`, {
      key: admin.key, body: { action: "allocate", resourceId: resource.id, amount },
    });
  }
  const agent = await createActor("Maintenance scheduling agent", "agent", admin.key);
  const reviewer = await createActor("Equipment reviewer", "human", admin.key);
  const manager = await createActor("Equipment scope manager", "human", admin.key);
  const grantManager = (scope: string) => request(`/api/core/access?${scope}`, {
    key: admin.key, body: { action: "grant_role", actorId: manager.actorId, roleId: "role:core:manager" },
  });
  await grantManager(workspaceQuery);
  for (const scope of [workspaceQuery, projectQuery]) {
    for (const [actor, role] of [[agent, "requester"], [reviewer, "approver"]] as const) {
      await request(`/api/core/access?${scope}`, {
        key: admin.key, body: { action: "grant_role", actorId: actor.actorId, roleId: `role:core:${role}` },
      });
    }
  }
  const overview = await request<{ companyId: string; workspaces: Array<{ id: string }>; projects: Array<{ id: string }> }>(
    "/api/core/hierarchy", { key: agent.key },
  );
  assert.equal(overview.companyId, companyId);
  assert.deepEqual(overview.workspaces.map(({ id }) => id), [workspace.id]);
  assert.deepEqual(overview.projects.map(({ id }) => id), [project.id]);
  await request(`/api/core/hierarchy?companyId=${otherCompanyId}`, { key: agent.key, status: 404 });
  const otherWorkspaceQuery = new URLSearchParams({ companyId, workspaceId: otherWorkspace.id }).toString();
  await request(`/api/core/inbox?${otherWorkspaceQuery}`, { key: reviewer.key, status: 403 });
  await request(`/api/core/workflows?${otherWorkspaceQuery}`, { key: agent.key, status: 403 });

  const workflowPath = `/api/core/workflows?${projectQuery}`;
  const operationsPath = `/api/core/operations?${projectQuery}`;
  const inboxPath = `/api/core/inbox?${companyQuery}&rollup=true`;
  const launch = {
    action: "start", workflowName: "resource-fulfillment", version: "1",
    input: { resourceId: resource.id, amount: 4, reason },
  };
  await request(workflowPath, { key: reviewer.key, body: launch, status: 403 });
  const launchKey = randomUUID();
  const { workflowId } = await request<{ workflowId: string }>(workflowPath, {
    key: agent.key, body: launch, idempotencyKey: launchKey, status: 201,
  });
  assert.ok(workflowId);

  const awaitExecution = async (state: string) => {
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      const { executions } = await request<{ executions: Workflow[] }>(workflowPath, { key: agent.key });
      const workflow = executions.find((execution) => execution.workflowId === workflowId);
      if (workflow?.state === state) return workflow;
      await delay(100);
    }
    assert.fail(`Workflow ${workflowId} did not reach ${state} after 12 seconds`);
  };
  const waiting = await awaitExecution("paused");
  const operationId = waiting.operationId;
  assert.equal(waiting.waitingReason, "approval");
  assert.ok(operationId);
  const { signerPublicKey } = await request<{ signerPublicKey: string }>(`${operationsPath}&receipt=${operationId}`, { key: agent.key });
  await request(operationsPath, { key: agent.key, body: { action: "approve", operationId }, status: 403 });
  const inbox = await request<CoreInboxPage>(inboxPath, { key: reviewer.key });
  assert.equal(inbox.pending, 1);
  assert.equal(inbox.unread, 1);
  const approval = inbox.items.find(({ kind, operation }) => kind === "approval_requested" && operation.id === operationId);
  assert.ok(approval);
  const acknowledgment = { action: "acknowledge", id: approval.id };
  await request(inboxPath, { key: agent.key, body: acknowledgment, status: 404 });
  const { acknowledgedAt } = await request<{ acknowledgedAt: string }>(inboxPath, { key: reviewer.key, body: acknowledgment });
  assert.ok(acknowledgedAt);

  await server.stop("SIGKILL");
  server = await boot();
  const replay = await request<{ workflowId: string }>(workflowPath, {
    key: agent.key, body: launch, idempotencyKey: launchKey, status: 201,
  });
  assert.equal(replay.workflowId, workflowId);
  assert.equal((await awaitExecution("paused")).operationId, operationId);
  const restoredInbox = await request<CoreInboxPage>(inboxPath, { key: reviewer.key });
  assert.equal(restoredInbox.pending, 1);
  assert.equal(restoredInbox.unread, 0);
  assert.equal(restoredInbox.items.find(({ id }) => id === approval.id)?.acknowledgedAt, acknowledgedAt);

  if (consoleBrowserEnabled) {
    const label = await approveInBrowser(server.baseUrl, project.id, reviewer);
    context.diagnostic(`Independent approval completed using ${label}.`);
  } else {
    const headers = { Origin: server.baseUrl, "Content-Type": "application/json" };
    const session = await fetch(`${server.baseUrl}/api/session`, {
      method: "POST", headers, body: JSON.stringify({ key: reviewer.key }),
    });
    assert.equal(session.status, 200);
    const cookie = session.headers.getSetCookie().find((value) => value.startsWith("econara_actor="));
    assert.ok(cookie);
    assert.match(cookie, /(?:^|;\s*)HttpOnly(?:;|$)/i);
    const approved = await fetch(server.baseUrl + operationsPath, {
      method: "POST", headers: { ...headers, Cookie: cookie.split(";")[0], "Idempotency-Key": randomUUID() },
      body: JSON.stringify({ action: "approve", operationId, note: decisionNote }),
    });
    assert.equal(approved.status, 200, await approved.text());
  }
  await awaitExecution("completed");
  const auditPath = `/api/audit?${companyQuery}&workflowId=${workflowId}`;
  await request(auditPath, { key: agent.key, status: 403 });
  const evidence = await request<WorkflowEvidence>(auditPath, { key: admin.key });
  assert.equal(verifyWorkflowEvidence(evidence, signerPublicKey), true);
  assert.equal(verifyWorkflowEvidence({ ...evidence, state: "failed" }, signerPublicKey), false);
  assert.equal(evidence.companyId, companyId);
  assert.equal(evidence.workflowId, workflowId);
  assert.equal(evidence.state, "completed");
  assert.ok(evidence.checkpoints.some(({ state }) => state === "paused"));
  const receiptEvents = evidence.receipts.map(({ entry }) => entry.payload.event as ResourceOperationEvent);
  assert.deepEqual(receiptEvents.map(({ transition }) => transition), ["request", "approve", "fulfill"]);
  assert.equal(receiptEvents[0].actor.id, agent.actorId);
  assert.equal(receiptEvents[1].actor.id, reviewer.actorId);
  assert.equal(receiptEvents[1].operation.note, decisionNote);
  assert.equal(receiptEvents[2].actor.id, agent.actorId);
  assert.equal(receiptEvents[2].triggeredByWorkflow, workflowId);
  assert.equal(receiptEvents[2].operation.status, "fulfilled");
  const metrics = await request<CoreMetrics>(`/api/core/metrics?${projectQuery}&days=7`, { key: agent.key });
  assert.equal(metrics.approvals.requested, 1);
  assert.equal(metrics.approvals.approved, 1);
  assert.equal(metrics.approvals.pending, 0);
  assert.equal(metrics.workflows.started, 1);
  assert.equal(metrics.workflows.completed, 1);
  assert.equal(metrics.capacity.consumed, 1);
  const activity = await request<{ entries: Array<{ type: string }> }>(`/api/hierarchy/snapshot?${projectQuery}`, { key: agent.key });
  assert.ok(activity.entries.some(({ type }) => type === "WORKFLOW_CHECKPOINT"));

  const projectAudit = `/api/audit?${projectQuery}`;
  const rollupAudit = `/api/audit?${workspaceQuery}&rollup=true&traceId=${workflowId}`;
  await request(`/api/audit?${companyQuery}`, { key: manager.key, status: 403 });
  await request(`/api/audit?${otherWorkspaceQuery}`, { key: manager.key, status: 403 });
  await request(projectAudit, { key: reviewer.key, status: 403 });
  assert.equal((await request<AuditPage>(rollupAudit, { key: manager.key })).totalMatches, 0);
  await grantManager(projectQuery);
  assert.ok((await request<AuditPage>(rollupAudit, { key: manager.key })).totalMatches > 3);
  const hierarchyAudit = await request<AuditPage>(`${projectAudit}&category=hierarchy&actorId=${admin.actorId}`, { key: manager.key });
  assert.deepEqual(hierarchyAudit.entries.map(({ type }) => type), ["project_created"]);
  const auditSelection = await request<ScopedAuditEvidence>(
    `${projectAudit}&category=resource&traceId=${workflowId}&actorId=${reviewer.actorId}&format=evidence`, { key: manager.key },
  );
  assert.ok(verifyScopedAuditEvidence(auditSelection, signerPublicKey));
  assert.deepEqual(auditSelection.entries.map(({ status }) => status), ["approve"]);
  assert.equal(auditSelection.entries[0].actorId, reviewer.actorId);
  assert.equal(verifyScopedAuditEvidence({ ...auditSelection, scope: evidence.scope, entries: [] }, signerPublicKey), false);
  assert.ok(!JSON.stringify(auditSelection).includes(decisionNote));

  const balances = [[companyQuery, 96, 40, 56], [workspaceQuery, 56, 40, 16], [projectQuery, 16, 16, 0]] as const;
  for (const [scope, totalCapacity, availableCapacity, reservedCapacity] of balances) {
    const { resources } = await request<{ resources: ScopedResourceAllocation[] }>(`/api/core/operations?${scope}`, { key: admin.key });
    const allocation = resources.find(({ resourceId }) => resourceId === resource.id);
    assert.ok(allocation);
    assert.equal(allocation.totalCapacity, totalCapacity);
    assert.equal(allocation.availableCapacity, availableCapacity);
    assert.equal(allocation.reservedCapacity, reservedCapacity);
  }

  const { operation: transfer } = await request<{ operation: { id: string } }>(operationsPath, {
    key: admin.key, status: 201, body: { action: "request", resourceId: resource.id, amount: 1,
      reason: "Transfer capacity to shipping", destination: { workspaceId: otherWorkspace.id } },
  });
  const transferAudit = `${projectAudit}&traceId=${transfer.id}`;
  assert.equal((await request<AuditPage>(transferAudit, { key: manager.key })).totalMatches, 0);
  assert.equal((await request<AuditPage>(transferAudit, { key: admin.key })).totalMatches, 1);
});
