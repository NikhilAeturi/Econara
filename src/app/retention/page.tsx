"use client";

import { useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Plus, RefreshCw } from "lucide-react";
import Modal from "@/components/Modal";
import { scopeParams } from "@/components/console/ResourceGovernance";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { RestrictedRecordSummary, RetentionCategory } from "@/lib/core/retention";
import type { HierarchyScope } from "@/lib/hierarchy/types";

type Listing = { records: RestrictedRecordSummary[]; total: number };
type Selection = { kind: "view"; details: string } | { kind: "erase"; record: RestrictedRecordSummary };
const categories: Record<RetentionCategory, string> = {
  case_context: "Case context", contact_information: "Contact information",
};

export default function RetentionPage() {
  const { activeCompanyId, activeCompanyName, permissions, workspaces, projects, loading, error } = useHierarchy();
  const params = useSearchParams();
  const [chosen, setChosen] = useState(() => params.get("projectId") || params.get("workspaceId") || "");
  const project = projects.find(({ id }) => id === chosen);
  const workspace = workspaces.find(({ id }) => id === (project?.workspaceId ?? chosen));
  const scope: HierarchyScope = project
    ? { level: "project", companyId: activeCompanyId, workspaceId: project.workspaceId, projectId: project.id }
    : workspace ? { level: "workspace", companyId: activeCompanyId, workspaceId: workspace.id }
      : { level: "company", companyId: activeCompanyId };

  return <div className="console-page console-stack">
    <header><h1>Data retention</h1><p className="console-muted">Set an expiry for private audit notes, review them, or erase their details early.</p></header>
    {loading && <p role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !permissions.administer && <p>Company administrator access is required.</p>}
    {activeCompanyId && permissions.administer && <>
      <section className="console-panel">
        <label className="console-label">Scope
          <select className="form-input" value={project?.id || workspace?.id || ""} onChange={({ target }) => setChosen(target.value)}>
            <option value="">{activeCompanyName}</option>
            {workspaces.map(({ id, name }) => <optgroup key={id} label={name}>
              <option value={id}>{name}</option>
              {projects.filter(({ workspaceId }) => workspaceId === id).map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
            </optgroup>)}
          </select>
        </label>
      </section>
      <RetentionRecords key={scopeParams(scope).toString()} scope={scope} />
    </>}
  </div>;
}

function RetentionRecords({ scope }: { scope: HierarchyScope }) {
  const [page, setPage] = useState(1);
  const endpoint = `/api/core/retention?${scopeParams(scope)}`;
  const { data, error, loading, refresh } = useConsoleQuery<Listing>(`${endpoint}&page=${page}`, 30_000);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [message, setMessage] = useState("");
  const [selection, setSelection] = useState<Selection>();
  const createRetry = useRef<{ command: string; recordId: string }>(null);

  async function post<T>(payload: object, handleSuccess: (data: T) => void | Promise<void>) {
    setSaving(true);
    setActionError("");
    setMessage("");
    try {
      const result = await fetch(endpoint, {
        method: "POST", body: JSON.stringify(payload), headers: { "Content-Type": "application/json" },
      });
      const data = await result.json();
      if (!result.ok) throw new Error(data.error || "Could not save this change.");
      await handleSuccess(data);
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "Could not save this change.");
    } finally {
      setSaving(false);
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const payload = {
      action: "create", category: fields.get("category"), details: fields.get("details"), retentionDays: Number(fields.get("retentionDays")),
    };
    const command = JSON.stringify(payload);
    if (createRetry.current?.command !== command) createRetry.current = { command, recordId: crypto.randomUUID() };
    await post({ ...payload, recordId: createRetry.current.recordId }, async () => {
      createRetry.current = null;
      form.reset();
      setMessage("Private note saved.");
      if (page > 1) setPage(1);
      else await refresh();
    });
  }

  return <>
    <section className="console-panel console-stack">
      <h2>Add a private note</h2>
      <form className="console-stack" onSubmit={create}>
        <div className="console-fields">
          <label>Category<select name="category" className="form-input">
            {Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Retention in days<input className="form-input" type="number" name="retentionDays" min="1" max="365" defaultValue="30" required /></label>
        </div>
        <label className="console-label">Private details
          <textarea className="form-input" name="details" rows={4} maxLength={4000} required autoComplete="off" />
        </label>
        <div><button className="console-button" type="submit" disabled={saving}><Plus size={15} aria-hidden /> Save private note</button></div>
      </form>
    </section>
    <section className="console-panel console-stack">
      <div className="console-row">
        <h2>Private notes</h2>
        <button type="button" className="console-button console-button-secondary" aria-label="Refresh private notes" onClick={() => void refresh()}><RefreshCw size={15} aria-hidden /></button>
      </div>
      {loading && <p role="status">Loading private notes…</p>}
      {(error || (actionError && selection?.kind !== "erase")) && <p role="alert">{error || actionError}</p>}
      {message && <p role="status">{message}</p>}
      {data?.records.length === 0 && <p className="console-muted">No private notes in this scope.</p>}
      {data && data.records.length > 0 && <ul className="console-list console-operations">
        {data.records.map((record) => <li key={record.recordId} className="console-stack">
          <div className="console-row"><strong>{categories[record.category]}</strong><span className="console-status">{record.redactedAt ? "Erased" : "Retained"}</span></div>
          <p className="console-muted">
            Recorded <time dateTime={record.recordedAt}>{new Date(record.recordedAt).toLocaleString()}</time>
            {record.redactedAt
              ? <> · Erased <time dateTime={record.redactedAt}>{new Date(record.redactedAt).toLocaleString()}</time>{record.reason === "expiry" && " on expiry"}</>
              : <> · Expires <time dateTime={record.expiresAt}>{new Date(record.expiresAt).toLocaleString()}</time></>}
          </p>
          <p className="console-muted console-wrap">{record.recordId}</p>
          {!record.redactedAt && <div className="console-actions">
            <button type="button" className="console-button console-button-secondary" disabled={saving} onClick={() =>
              void post<{ details: string }>({ action: "reveal", recordId: record.recordId }, ({ details }) => setSelection({ kind: "view", details }))}>View details</button>
            <button type="button" className="console-button console-button-secondary" disabled={saving} onClick={() => {
              setActionError(""); setSelection({ kind: "erase", record });
            }}>Erase details</button>
          </div>}
        </li>)}
      </ul>}
      {data && (page > 1 || data.total > 50) && <div className="console-row" aria-label="Private note pages">
        <button type="button" className="console-button console-button-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {Math.max(1, Math.ceil(data.total / 50))}</span>
        <button type="button" className="console-button console-button-secondary" disabled={page * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </section>
    {selection && <Modal title={selection.kind === "view" ? "Private note details" : "Erase private details"} onClose={() => {
      if (!saving) { setSelection(undefined); setActionError(""); }
    }}>
      {selection.kind === "view" ? <p className="console-wrap">{selection.details}</p> : <div className="console-stack">
        <p>Erase the details permanently from the live ledger. The note’s history and a signed redaction receipt are retained.</p>
        {actionError && <p role="alert">{actionError}</p>}
        <div><button type="button" className="console-button" disabled={saving} onClick={() =>
          void post({ action: "erase", recordId: selection.record.recordId }, async () => {
            setSelection(undefined);
            setMessage("Private details erased.");
            await refresh();
          })}>{saving ? "Erasing…" : "Erase permanently"}</button></div>
      </div>}
    </Modal>}
  </>;
}
