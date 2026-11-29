"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, Download, RefreshCw } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { scopeParams } from "@/lib/hierarchy/scope-links";
import type { HierarchyScope, ScopedResourceAllocation } from "@/lib/hierarchy/types";
import type { ResourceOperation, ResourceOperationStatus, ResourceDecision } from "@/lib/core/resource-types";
import type { CoreInboxPage } from "@/lib/core/inbox-types";
import { ScopeDelegations } from "./ScopeDelegations";
import { ResourceDecisionBrief } from "./ResourceDecisionBrief";
import Modal from "@/components/Modal";

type Operation = ResourceOperation & { canReview: boolean; canComplete: boolean; canWithdraw: boolean };
type OperationData = {
  resources: ScopedResourceAllocation[];
  operations: Operation[];
  canViewResources: boolean;
  canRequest: boolean;
  pending: number;
  total: number;
};
type Registry = { units: Array<{ symbol: string; name: string }>; canManage: boolean };
type Decision = { action: ResourceDecision; operation: Operation };
const operationNames: Record<ResourceOperationStatus, string> = {
  requested: "Awaiting review",
  reserved: "Reserved",
  rejected: "Rejected",
  released: "Released",
  fulfilled: "Completed",
  withdrawn: "Withdrawn",
};
const actionNames: Record<ResourceDecision, string> = {
  approve: "Approve reservation", reject: "Reject request", release: "Release capacity",
  fulfill: "Record consumption", withdraw: "Withdraw request",
};
const pageSize = 50;
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 9 });

export { scopeParams } from "@/lib/hierarchy/scope-links";

export function useCompanyOperations(companyId: string) {
  return useConsoleQuery<OperationData>(companyId
    ? `/api/core/operations?rollup=true&companyId=${encodeURIComponent(companyId)}`
    : undefined, 15_000);
}

export function ResourceGovernance({
  scope, mode = "resources", rollup = false, inboxFilter = "review", operationId,
}: {
  scope: HierarchyScope; mode?: "resources" | "operations" | "review"; rollup?: boolean;
  inboxFilter?: "review" | "all";
  operationId?: string;
}) {
  const { activeCompanyName, workspaces, projects, permissions } = useHierarchy();
  const endpoint = `/api/core/operations?${scopeParams(scope)}`;
  const inboxEndpoint = `/api/core/inbox?${scopeParams(scope)}`;
  const inbox = mode === "review";
  const [page, setPage] = useState(1);
  const [decision, setDecision] = useState<Decision>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const retry = useRef<{ command: string; key: string }>(null);
  const operations = useConsoleQuery<OperationData>(scope.companyId && !inbox
    ? operationId ? `${endpoint}&operationId=${encodeURIComponent(operationId)}` : `${endpoint}&rollup=${rollup}&page=${page}`
    : undefined, 12_000);
  const notifications = useConsoleQuery<CoreInboxPage>(scope.companyId && inbox
    ? `${inboxEndpoint}&rollup=${rollup}&page=${page}&filter=${inboxFilter}` : undefined, 8_000);
  const { loading, error: loadError, refresh } = inbox ? notifications : operations;
  const data = operations.data;
  const rows = inbox
    ? notifications.data?.items.map((item) => ({ operation: item.operation, item }))
    : data?.operations.map((operation) => ({ operation, item: undefined }));
  const count = (inbox ? notifications.data?.total : data?.total) ?? 0;
  const heading = inbox ? inboxFilter === "review" ? "Awaiting your review" : "Inbox activity" : operationId ? "Resource operation" : "Resource operations";
  const resourceOptions = data?.resources.filter(({ totalCapacity }) => totalCapacity > 0) ?? [];
  const destinations = [
    ...(permissions.viewCompany ? [{ id: "company", name: activeCompanyName, destination: {} }] : []),
    ...workspaces.filter(({ status }) => status === "active").map(({ id, name }) => ({
      id, name, destination: { workspaceId: id },
    })),
    ...projects.filter((project) => project.status === "active" &&
      workspaces.some((workspace) => workspace.id === project.workspaceId && workspace.status === "active"))
      .map(({ id, name, workspaceId }) => ({
        id, name: `${workspaces.find((workspace) => workspace.id === workspaceId)?.name} / ${name}`,
        destination: { workspaceId, projectId: id },
      })),
  ].filter(({ id }) => id !== (scope.projectId ?? scope.workspaceId ?? "company"));

  function scopeLabel(item: HierarchyScope) {
    const workspace = workspaces.find(({ id }) => id === item.workspaceId);
    const project = projects.find(({ id }) => id === item.projectId);
    return [workspace?.name, project?.name].filter(Boolean).join(" / ") || activeCompanyName;
  }

  async function mutate(target: string, body: object) {
    setBusy(true);
    setError("");
    setNotice("");
    const command = JSON.stringify(body);
    const fingerprint = `${target} ${command}`;
    if (retry.current?.command !== fingerprint) retry.current = { command: fingerprint, key: crypto.randomUUID() };
    try {
      const response = await fetch(target, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": retry.current.key },
        body: command,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save the operation.");
      retry.current = null;
      await refresh();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the operation.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function requestResource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const destination = destinations.find(({ id }) => id === fields.get("destination"));
    if (await mutate(endpoint, {
      action: "request", resourceId: fields.get("resourceId"), amount: Number(fields.get("amount")),
      reason: fields.get("reason"), destination: destination?.destination,
    })) {
      form.reset();
      setNotice("Request sent for review.");
    }
  }

  async function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decision) return;
    const fields = new FormData(event.currentTarget);
    if (await mutate(`/api/core/operations?${scopeParams(decision.operation.scope)}`, {
      action: decision.action, operationId: decision.operation.id,
      note: String(fields.get("note") || "").trim() || undefined,
    })) {
      setDecision(undefined);
      setNotice("Decision recorded.");
      if (inbox && inboxFilter === "review" && rows?.length === 1 && page > 1) setPage(page - 1);
    }
  }

  async function acknowledge(id: string) {
    await mutate(`${inboxEndpoint}&rollup=${rollup}`, { action: "acknowledge", id });
  }

  return (
    <div className="console-stack">
      {mode === "resources" && data?.canViewResources && (
        <section className="console-panel console-stack">
          <h2>Capacity</h2>
          {data.resources.length === 0 ? <p className="console-muted">No resources in this scope.</p> :
            <div className="console-table-wrap"><table className="console-table">
              <thead><tr><th>Resource</th><th>Total</th><th>Available</th><th>Reserved</th>{scope.level !== "project" && <th>Allocated to children</th>}</tr></thead>
              <tbody>{data.resources.map((item) => (
                <tr key={item.resourceId}>
                  <th scope="row">{item.resourceName} <span className="console-muted">{item.unit}</span></th>
                  <td>{number.format(item.totalCapacity)}</td>
                  <td>{number.format(item.availableCapacity)}</td>
                  <td>{number.format(Math.max(0, item.reservedCapacity - item.allocatedToChildren))}</td>
                  {scope.level !== "project" && <td>{number.format(item.allocatedToChildren)}</td>}
                </tr>
              ))}</tbody>
            </table></div>}
          {scope.level === "company" && permissions.manageCompany && <ResourceRegistry scope={scope} resources={data.resources} onChange={refresh} />}
        </section>
      )}
      {mode === "resources" && data?.canViewResources && <ScopeDelegations companyId={scope.companyId} query={scopeParams(scope).toString()}/>}
      {mode !== "review" && data?.canRequest && resourceOptions.length > 0 && <section className="console-panel console-stack">
        <h2>Request capacity</h2>
        <form className="console-stack" onSubmit={requestResource}>
          <div className="console-fields">
            <label>Resource<select className="form-input" name="resourceId" required>
              {resourceOptions.map(({ resourceId, resourceName, availableCapacity, unit }) =>
                <option key={resourceId} value={resourceId}>{resourceName} ({number.format(availableCapacity)} {unit} available)</option>)}
            </select></label>
            <label>Amount<input className="form-input" type="number" step="any" min="0.000001" name="amount" required /></label>
            {destinations.length > 0 && <label>Use or transfer<select className="form-input" name="destination">
              <option value="">Use in this scope</option>
              {destinations.map(({ id, name }) => <option key={id} value={id}>Transfer to {name}</option>)}
            </select></label>}
          </div>
          <label className="console-label">Purpose<textarea className="form-input" name="reason" rows={2} maxLength={500} required /></label>
          <div><button className="console-button" disabled={busy}>{busy && !decision ? "Submitting…" : "Submit request"} <ArrowRight size={16} aria-hidden /></button></div>
        </form>
      </section>}
      {mode !== "review" && !loading && !loadError && mode === "resources" && data && !data.canViewResources &&
        <p className="console-panel console-muted">Select a workspace or project to view its resources.</p>}
      <section className="console-panel console-stack" aria-label={heading}>
        <div className="console-row">
          <h2>{heading}</h2>
          <div className="console-actions">
            {inbox && notifications.data && <span className="console-muted">{notifications.data.unread} unread</span>}
            <button className="console-button console-button-secondary" type="button" onClick={() => void refresh()} aria-label={inbox ? "Refresh inbox" : "Refresh operations"}><RefreshCw size={15} aria-hidden /></button>
          </div>
        </div>
        {(loadError || (!decision && error)) && <p role="alert">{loadError || error}</p>}
        {notice && <p role="status">{notice}</p>}
        {loading && <p role="status">{inbox ? "Loading inbox…" : "Loading resource operations…"}</p>}
        {rows?.length === 0 && <p className="console-muted">{inbox ? inboxFilter === "review" ? "No requests awaiting your review." : "No activity yet." : "No resource operations recorded."}</p>}
        {rows && rows.length > 0 && <ul className="console-list console-operations">
          {rows.map(({ operation, item }) => (
            <li key={item?.id ?? operation.id} className="console-stack">
              <div className="console-row">
                <div>
                  <h3>{number.format(operation.amount)} {operation.unit} · {operation.resourceName}</h3>
                  <p className="console-muted">
                    {operation.requester.name} · {scopeLabel(operation.scope)}
                    {operation.destination && <> → {scopeLabel(operation.destination)}</>}
                  </p>
                </div>
                <div className="console-actions">
                  {item && !item.acknowledgedAt && <span className="console-status" data-state="requested">Unread</span>}
                  <span className="console-status" data-state={operation.status}>{operationNames[operation.status]}</span>
                </div>
              </div>
              <p className="console-wrap">{operation.reason}</p>
              {operation.status === "requested" && <ResourceDecisionBrief
                endpoint={`/api/core/operations/brief?${scopeParams(operation.scope)}&operationId=${encodeURIComponent(operation.id)}`} />}
              {(operation.approver || operation.note) && <p className="console-muted console-wrap">
                {operation.approver && <>Approved by {operation.approver.name}</>}
                {operation.approver && operation.note && " · "}{operation.note}
              </p>}
              <div className="console-row">
                <time className="console-muted" dateTime={operation.updatedAt}>{new Date(operation.updatedAt).toLocaleString()}</time>
                <div className="console-actions">
                  {rollup && operation.scope.projectId && <Link href={`/projects/${operation.scope.projectId}`}>Project</Link>}
                  {rollup && operation.scope.workspaceId && !operation.scope.projectId && <Link href={`/workspaces/${operation.scope.workspaceId}?tab=resources`}>Workspace</Link>}
                  <a className="console-button console-button-secondary" href={`/api/core/operations?${scopeParams(operation.scope)}&receipt=${operation.id}`} download aria-label="Download signed evidence"><Download size={15} aria-hidden /> Evidence</a>
                  {item && !item.acknowledgedAt && <button type="button" className="console-button console-button-secondary" disabled={busy || Boolean(decision)} onClick={() => void acknowledge(item.id)}>Mark as read</button>}
                  {operation.canWithdraw && <button type="button" className="console-button console-button-secondary" onClick={() => { setError(""); setDecision({ action: "withdraw", operation }); }}>Withdraw</button>}
                  {operation.canReview && <>
                    <button type="button" className="console-button console-button-secondary" onClick={() => { setError(""); setDecision({ action: "reject", operation }); }}>Reject</button>
                    <button type="button" className="console-button" onClick={() => { setError(""); setDecision({ action: "approve", operation }); }}>Approve</button>
                  </>}
                  {!inbox && operation.canComplete && <>
                    <button type="button" className="console-button console-button-secondary" onClick={() => { setError(""); setDecision({ action: "release", operation }); }}>Release</button>
                    <button type="button" className="console-button" onClick={() => { setError(""); setDecision({ action: "fulfill", operation }); }}>{operation.destination ? "Transfer" : "Record use"}</button>
                  </>}
                </div>
              </div>
            </li>
          ))}
        </ul>}
        {(count > pageSize || page > 1) && <div className="console-row" aria-label="Operations pagination">
          <button type="button" className="console-button console-button-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {Math.max(1, Math.ceil(count / pageSize))}</span>
          <button type="button" className="console-button console-button-secondary" disabled={page * pageSize >= count} onClick={() => setPage(page + 1)}>Next</button>
        </div>}
      </section>
      {decision && <Modal onClose={() => { if (!busy) { setDecision(undefined); setError(""); } }}
        title={decision.action === "fulfill" && decision.operation.destination ? "Transfer capacity" : actionNames[decision.action]}>
        <form className="console-stack" onSubmit={decide}>
          <p>{number.format(decision.operation.amount)} {decision.operation.unit} of {decision.operation.resourceName}</p>
          {decision.action === "approve" && decision.operation.workflowId && <p className="console-muted">Approval reserves this capacity and lets the workflow record its consumption.</p>}
          {decision.action === "fulfill" && <p className="console-muted">{decision.operation.destination
            ? `Move the reserved capacity to ${scopeLabel(decision.operation.destination)}.`
            : "Deduct the reserved amount from the total capacity."}</p>}
          <label className="console-label">Decision note<textarea className="form-input" name="note" rows={2} maxLength={500} /></label>
          {error && <p role="alert">{error}</p>}
          <div><button className="console-button" disabled={busy}>{busy ? "Recording…" : "Confirm decision"}</button></div>
        </form>
      </Modal>}
    </div>
  );
}

function ResourceRegistry({ scope, resources, onChange }: { resources: ScopedResourceAllocation[]; scope: HierarchyScope; onChange: () => Promise<void> }) {
  const url = `/api/core/resources?${scopeParams(scope)}`;
  const { data, error: loadError, refresh } = useConsoleQuery<Registry>(url);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const adjustment = useRef<{ command: string; id: string }>(null);
  async function submit(event: FormEvent<HTMLFormElement>, action: "register_unit" | "register_resource" | "adjust_capacity") {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setSaving(true);
    setError("");
    setNotice("");
    const pool = resources.find(item => item.resourceId === fields.get("resourceId"));
    const change = { resourceId: pool?.resourceId, expectedTotal: pool?.totalCapacity,
      newTotal: Number(fields.get("newTotal")), reason: fields.get("reason") };
    const command = JSON.stringify(change);
    if (adjustment.current?.command !== command) adjustment.current = { command, id: crypto.randomUUID() };
    const body = action === "adjust_capacity" ? { action, ...change, commandId: adjustment.current.id } : action === "register_resource"
      ? { action, name: fields.get("name"), unit: fields.get("unit"), amount: Number(fields.get("amount")) }
      : { action, name: fields.get("name"), symbol: fields.get("symbol"), precision: Number(fields.get("precision")) };
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not register the resource.");
      form.reset();
      await Promise.all([refresh(), onChange()]);
      adjustment.current = null;
      setNotice(action === "adjust_capacity" ? "Capacity adjusted." : action === "register_resource" ? "Resource registered." : "Unit registered.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }
  if (loadError) return <p role="alert">{loadError}</p>;
  if (!data?.canManage) return null;
  return <div className="console-stack console-divider">
    <form className="console-fields" onSubmit={(event) => void submit(event, "register_resource")}>
      <label>Resource name<input className="form-input" name="name" required maxLength={120} /></label>
      <label>Initial capacity<input className="form-input" name="amount" type="number" step="any" min="0.000001" required /></label>
      <label>Unit<select className="form-input" name="unit" required>{data.units.map(({ symbol, name }) =>
        <option value={symbol} key={symbol}>{name} ({symbol})</option>)}</select></label>
      <button className="console-button" disabled={saving}>Register resource</button>
    </form>
    {resources.length > 0 && <details className="console-disclosure">
      <summary>Adjust existing capacity</summary>
      <form className="console-fields" onSubmit={event => void submit(event, "adjust_capacity")}>
        <label>Pool<select className="form-input" name="resourceId">{resources.map(pool =>
          <option key={pool.resourceId} value={pool.resourceId}>{pool.resourceName} ({number.format(pool.totalCapacity)} {pool.unit})</option>)}</select></label>
        <label>New total capacity<input className="form-input" name="newTotal" type="number" step="any" min="0" required /></label>
        <label>Reason<input className="form-input" name="reason" maxLength={500} required /></label>
        <button className="console-button" disabled={saving}>Save adjustment</button>
      </form>
    </details>}
    <details className="console-disclosure">
      <summary>Define a unit</summary>
      <form className="console-fields" onSubmit={(event) => void submit(event, "register_unit")}>
        <label>Unit name<input className="form-input" name="name" required maxLength={80} /></label>
        <label>Unit symbol<input className="form-input" name="symbol" required maxLength={32} pattern="[a-zA-Z][a-zA-Z0-9_\-]*" /></label>
        <label>Decimal places<input className="form-input" type="number" name="precision" min={0} max={6} defaultValue={0} required /></label>
        <button className="console-button console-button-secondary" disabled={saving}>Register unit</button>
      </form>
    </details>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </div>;
}
