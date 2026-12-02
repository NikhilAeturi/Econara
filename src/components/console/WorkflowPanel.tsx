"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, Play, RefreshCw } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { HierarchyScope, ScopedResourceAllocation } from "@/lib/hierarchy/types";
import type { WorkflowState, TaskStatus } from "@/lib/workflows/types";
import { scopeParams } from "./ResourceGovernance";

type Definition = {
  name: string;
  version: string;
  displayName: string;
  description: string;
  finish?: "inspect" | "reserve" | "fulfill"; resourceId?: string; maximumAmount?: number;
  tasks: { name: string; label: string }[];
};
type Execution = {
  workflowId: string;
  workflowName: string; displayName?: string;
  workflowVersion: string;
  scope: HierarchyScope;
  launchedBy?: { id: string; name: string };
  state: WorkflowState;
  waitingReason?: string;
  operationId?: string;
  tasks?: Record<string, { taskName: string; status: TaskStatus; attemptCount: number; error?: string; result?: Record<string, unknown> }>;
  completedCount: number;
  startedAt: string;
  completedAt?: string;
  error?: string;
  canResume?: boolean;
  dlq?: Array<{ id: string; taskName: string; lastError: string; status: string; canRetry?: boolean }>;
};
type WorkflowData = { definitions: Definition[]; resources: ScopedResourceAllocation[]; canStart: boolean; canPublish: boolean; executions: Execution[]; total: number };
type WorkflowDetail = { definitions: Definition[]; execution: Execution };
const labels: Record<WorkflowState, string> = {
  pending: "Queued", running: "Running", paused: "Paused", completed: "Completed",
  compensating: "Reversing changes", compensated: "Changes reversed", failed: "Failed", cancelled: "Cancelled",
};
const numbers = new Intl.NumberFormat(undefined, { maximumFractionDigits: 9 });

export function WorkflowPanel({ scope, rollup = false }: { scope: HierarchyScope; rollup?: boolean }) {
  const { permissions, workspaces, projects } = useHierarchy();
  const endpoint = `/api/core/workflows?${scopeParams(scope)}`;
  const focusedId = useSearchParams().get("workflowId");
  const [page, setPage] = useState(1);
  const { data, error, loading, refresh } = useConsoleQuery<WorkflowData | WorkflowDetail>(
    scope.companyId ? `${endpoint}&rollup=${rollup}&${focusedId ? `workflowId=${encodeURIComponent(focusedId)}` : `page=${page}`}` : undefined, 5_000,
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [mutationError, setMutationError] = useState("");
  const idempotency = useRef<{ command: string; key: string }>(null);
  const [finish, setFinish] = useState("fulfill");
  const [checks, setChecks] = useState<Array<{ id: string; name: string; dependencies: string; type: string; targetId: string; expected: string; timeout: string; retries: string; codes: string }>>([]);
  const [selected, setSelected] = useState("resource-fulfillment");
  const definition = data?.definitions.find(({ name }) => name === selected) ?? data?.definitions[0];
  const listing = data && "executions" in data ? data : undefined;
  const runs = data && "execution" in data ? [data.execution] : listing?.executions;
  const resources = listing?.resources.filter(({ totalCapacity }) => totalCapacity > 0) ?? [];

  async function submit(target: string, body: object, label: string, idempotent = false) {
    setBusy(label);
    setNotice("");
    setMutationError("");
    const command = JSON.stringify(body);
    if (idempotent && idempotency.current?.command !== command) {
      idempotency.current = { command, key: crypto.randomUUID() };
    }
    try {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (idempotent && idempotency.current) headers.set("Idempotency-Key", idempotency.current.key);
      const response = await fetch(target, { method: "POST", headers, body: command });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The workflow could not be saved.");
      if (idempotent) idempotency.current = null;
      await refresh();
      return true;
    } catch (failure) {
      setMutationError(failure instanceof Error ? failure.message : "The workflow could not be saved.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!definition) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (await submit(endpoint, {
      action: "start", workflowName: definition.name, version: definition.version,
      input: definition.finish === "inspect" ? {} : { resourceId: fields.get("resourceId"), amount: Number(fields.get("amount")), reason: fields.get("reason") },
    }, "start", true)) {
      form.reset();
      if (page > 1) setPage(1);
      setNotice(definition.finish === "inspect" ? "Inspection run recorded." : "Workflow started. The request will appear in the reviewer’s Inbox.");
    }
  }

  async function recover(run: Execution, dlqId?: string) {
    if (await submit(`/api/core/workflows?${scopeParams(run.scope)}`, dlqId
      ? { action: "retry", workflowId: run.workflowId, dlqId }
      : { action: "resume", workflowId: run.workflowId }, run.workflowId)) {
      setNotice("Workflow updated.");
    }
  }

  return <section className="console-panel console-stack">
    <div className="console-row">
      <div>
        <h2>Workflows</h2>
        <p className="console-muted">Run repeatable multi-step checks and capacity workflows. Resource-consuming workflows pause for human approval before deducting capacity.</p>
      </div>
      <button className="console-button console-button-secondary" type="button" onClick={() => void refresh()} aria-label="Refresh workflows">
        <RefreshCw size={15} aria-hidden />
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
    {mutationError && <p role="alert">{mutationError}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status">Loading workflows…</p>}
    {definition && !focusedId && <div className="console-stack">
      {data && data.definitions.length > 1 && <label>Workflow version<select className="form-input" value={definition.name} onChange={event => setSelected(event.target.value)}>
        {data.definitions.map(item => <option key={item.name} value={item.name}>{item.displayName} · v{item.version}</option>)}</select></label>}
      <h3>{definition.displayName}</h3>
      <p className="console-muted">{definition.description}</p>
      {listing?.canStart && definition.finish === "inspect" && <form onSubmit={start}><button className="console-button" disabled={!!busy}>Run inspection</button></form>}
      {listing?.canStart && definition.finish !== "inspect" && resources.length === 0 && <p className="console-muted">Allocate capacity to this scope to start a workflow.</p>}
      {listing?.canStart && definition.finish !== "inspect" && resources.length > 0 && <form className="console-stack" onSubmit={start}>
        <div className="console-fields">
          <label>Resource<select className="form-input" name="resourceId" required>
            {resources.filter(item => !definition.resourceId || definition.resourceId === item.resourceId).map(({ resourceId, resourceName, availableCapacity, unit }) =>
              <option value={resourceId} key={resourceId}>{resourceName} ({numbers.format(availableCapacity)} {unit} available)</option>)}
          </select></label>
          <label>Amount<input className="form-input" name="amount" max={definition.maximumAmount} type="number" min="0.000000001" step="any" required /></label>
        </div>
        <label className="console-label">Purpose<textarea className="form-input" name="reason" required maxLength={500} rows={2} /></label>
        <div><button className="console-button" disabled={Boolean(busy)}><Play size={15} aria-hidden />{busy === "start" ? "Starting…" : "Start workflow"}</button></div>
      </form>}
    </div>}
    {listing?.canPublish && <details className="console-disclosure"><summary>Publish a scoped workflow</summary>
      <form className="console-stack" onSubmit={async event => {
        event.preventDefault(); const form = event.currentTarget; const fields = Object.fromEntries(new FormData(form));
        const steps = checks.map(({ id: _id, dependencies, timeout, retries, codes, ...check }) => ({ ...check,
          timeoutMs: timeout ? Number(timeout) : undefined,
          retry: retries ? { attempts: Number(retries), codes: codes.split(",").map(code => code.trim()).filter(Boolean) } : undefined,
          dependencies: dependencies.split(",").map(s => s.trim()).filter(Boolean) }));
        const definition = { ...fields, checks: steps, version: Number(fields.version), ...(finish !== "inspect" && { maximumAmount: Number(fields.maximumAmount) }) };
        if (await submit(endpoint, { action: "publish", definition }, "publish")) {
          form.reset(); setChecks([]); setNotice("Workflow version published.");
        }
      }}>
        <div className="console-fields"><label>Name<input name="displayName" className="form-input" required maxLength={100}/></label>
          <label>Workflow identifier<input name="slug" className="form-input" required pattern="[a-z][a-z0-9\-]{0,63}"/></label>
          <label>Version<input name="version" className="form-input" type="number" required min={1} defaultValue={1}/></label></div>
        <label>Description<input name="description" className="form-input" required maxLength={500}/></label>
        <label>Outcome<select aria-label="Outcome" name="finish" className="form-input" value={finish} onChange={e => setFinish(e.target.value)}>
          <option value="fulfill">Fulfill after human approval</option><option value="reserve">Reserve after human approval</option><option value="inspect">Record inspection results</option></select></label>
        {finish !== "inspect" && <div className="console-fields"><label>Permitted resource<select name="resourceId" className="form-input">{listing.resources.map(item =>
          <option key={item.resourceId} value={item.resourceId}>{item.resourceName}</option>)}</select></label>
          <label>Maximum per run<input name="maximumAmount" className="form-input" type="number" step="any" required min="0.000000001"/></label>
        </div>}
        {checks.map((check, index) => {
          function edit(field: string, value: string) { setChecks(previous => previous.map(item => item.id === check.id ? { ...item, [field]: value } : item)); }
          return <fieldset className="console-fields" key={check.id}><legend>Check {index + 1}</legend>
            <label>Step identifier<input className="form-input" required value={check.name} onChange={e => edit("name", e.target.value)} /></label>
            <label>Check<select className="form-input" value={check.type} onChange={e => edit("type", e.target.value)}><option value="available_capacity">Minimum available capacity</option>
              <option value="file_digest">File content SHA-256</option><option value="commitment_state">Commitment state</option></select></label>
            <label>Record ID<input className="form-input" required value={check.targetId} onChange={e => edit("targetId", e.target.value)}/></label>
            <label>Required value<input className="form-input" required value={check.expected} onChange={e => edit("expected", e.target.value)}/></label>
            <label>Prerequisite step identifiers (comma-separated)<input className="form-input" value={check.dependencies} onChange={e => edit("dependencies", e.target.value)}/></label>
            <label>Time limit in milliseconds (optional)<input className="form-input" type="number" min={1} max={300000} value={check.timeout} onChange={e => edit("timeout", e.target.value)}/></label>
            <label>Attempt limit (optional)<input className="form-input" type="number" min={1} max={5} value={check.retries} onChange={e => edit("retries", e.target.value)}/></label>
            {check.retries && <label>Retry error codes (comma-separated)<input className="form-input" required value={check.codes} onChange={e => edit("codes", e.target.value)}/></label>}
            <button type="button" onClick={() => setChecks(checks.filter(item => item.id !== check.id))}>Remove check</button>
          </fieldset>;
        })}
        {checks.length < 12 && <button type="button" className="console-button console-button-secondary" onClick={() => setChecks([...checks,
          { id: crypto.randomUUID(), name: "", type: "available_capacity", dependencies: "", targetId: "", expected: "", timeout: "", retries: "", codes: "ERR_CHECK_UNMET" }])}>Add check</button>}
        <button className="console-button" disabled={!!busy}>Publish version</button>
      </form></details>}
    {data && runs && <div className={definition && !focusedId ? "console-divider console-stack" : "console-stack"}>
      <div className="console-row">
        <h3>{focusedId ? "Workflow run" : "Workflow runs"}</h3>
        {focusedId && <Link href={`/automations?companyId=${encodeURIComponent(scope.companyId)}`}>All workflows</Link>}
      </div>
      {runs.length === 0 && <p className="console-muted">No runs in this view.</p>}
      <ul className="console-list console-operations">{runs.map((run) => {
        const runDefinition = data.definitions.find(({ name, version }) => name === run.workflowName && version === run.workflowVersion);
        const workspace = workspaces.find(({ id }) => id === run.scope?.workspaceId);
        const project = projects.find(({ id }) => id === run.scope?.projectId);
        const status = run.waitingReason === "approval" ? "Awaiting approval" : labels[run.state];
        const retryable = run.dlq?.filter((entry) => entry.status === "unresolved" && entry.canRetry) ?? [];
        return <li key={run.workflowId} className="console-stack">
          <div className="console-row">
            <strong>{runDefinition?.displayName || run.displayName || run.workflowName}</strong>
            <span className="console-status" data-state={run.waitingReason === "approval" ? "requested" : run.state === "completed" ? "fulfilled" : run.state}>{status}</span>
          </div>
          <p className="console-muted">
            {[run.launchedBy?.name, workspace?.name, project?.name].filter(Boolean).join(" · ")}
            {run.launchedBy && " · "}
            <time dateTime={run.startedAt}>{new Date(run.startedAt).toLocaleString()}</time>
          </p>
          {run.error && run.waitingReason !== "approval" && <p className="console-wrap">{run.error}</p>}
          <details className="console-disclosure">
            <summary>{run.completedCount} completed {run.completedCount === 1 ? "step" : "steps"}</summary>
            <ul className="console-list">
              {Object.values(run.tasks ?? {}).map((task) => <li className="console-row" key={task.taskName}>
                <span>{runDefinition?.tasks.find(({ name }) => name === task.taskName)?.label ?? task.taskName}</span>
                <span className="console-muted">{task.status.replaceAll("_", " ")}</span>
                {task.result && <code className="console-wrap">{JSON.stringify(task.result)}</code>}
              </li>)}
            </ul>
            <p className="console-muted console-wrap">{run.workflowId}</p>
          </details>
          <div className="console-actions">
            {run.waitingReason === "approval" && <Link href={`/inbox?companyId=${encodeURIComponent(scope.companyId)}`}>Open Inbox</Link>}
            {run.canResume && retryable.length === 0 && <button className="console-button" type="button" disabled={Boolean(busy)} onClick={() => void recover(run)}>
              {busy === run.workflowId ? "Updating…" : "Resume workflow"}
            </button>}
            {retryable.map((entry) =>
              <button key={entry.id} className="console-button console-button-secondary" type="button" disabled={Boolean(busy)} onClick={() => void recover(run, entry.id)}>
                Retry {runDefinition?.tasks.find(({ name }) => name === entry.taskName)?.label ?? entry.taskName}
              </button>)}
            {(permissions.administer || (run.scope?.projectId ? permissions.manageProjects.includes(run.scope.projectId)
              : run.scope?.workspaceId && permissions.manageWorkspaces.includes(run.scope.workspaceId))) && <a className="console-button console-button-secondary" href={`/api/audit?${scopeParams(run.scope ?? scope)}&workflowId=${encodeURIComponent(run.workflowId)}`} download>
              <Download size={15} aria-hidden /> Workflow evidence
            </a>}
          </div>
        </li>;
      })}</ul>
      {listing && (listing.total > 50 || page > 1) && <div className="console-row" aria-label="Workflow pagination">
        <button type="button" className="console-button console-button-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {Math.max(1, Math.ceil(listing.total / 50))}</span>
        <button type="button" className="console-button console-button-secondary" disabled={page * 50 >= listing.total} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </div>}
  </section>;
}
