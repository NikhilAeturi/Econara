"use client";

import { useState, type FormEvent } from "react";
import { Download, RefreshCw } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { auditCategories, type AuditFilters, type AuditPage, type AuditCategory } from "@/lib/core/audit-types";
import type { HierarchyScope } from "@/lib/hierarchy/types";

const pageSize = 50;

export function auditScopeParams(scope: HierarchyScope) {
  const params = new URLSearchParams({ companyId: scope.companyId });
  if (scope.workspaceId) params.set("workspaceId", scope.workspaceId);
  if (scope.projectId) params.set("projectId", scope.projectId);
  return params;
}

export function AuditLedger({ scope }: { scope: HierarchyScope }) {
  const { workspaces, projects } = useHierarchy();
  const [filters, setFilters] = useState<AuditFilters>({});
  const [draft, setDraft] = useState({ action: "", footprintKey: "", category: "", actorId: "", traceId: "", from: "", to: "" });
  const [includeChildren, setIncludeChildren] = useState(scope.level !== "project");
  const [offset, setOffset] = useState(0);
  const [checkpoint, setCheckpoint] = useState<number>();
  const params = auditScopeParams(scope);
  params.set("rollup", String(includeChildren));
  params.set("order", "desc");
  params.set("offset", String(offset));
  if (checkpoint !== undefined) params.set("throughSequence", String(checkpoint));
  Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key, String(value)); });
  const endpoint = `/api/audit?${params}`;
  const { data, error, loading, refresh } = useConsoleQuery<AuditPage>(endpoint);
  const workspaceNames = new Map(workspaces.map(({ id, name }) => [id, name]));
  const projectNames = new Map(projects.map(({ id, name }) => [id, name]));

  function firstPage() {
    setOffset(0);
    setCheckpoint(undefined);
  }

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters({
      action: draft.action.trim() || undefined, footprintKey: draft.footprintKey.trim() || undefined,
      category: (draft.category || undefined) as AuditCategory | undefined,
      actorId: draft.actorId.trim() || undefined, traceId: draft.traceId.trim() || undefined,
      from: draft.from ? new Date(`${draft.from}T00:00:00`).toISOString() : undefined,
      to: draft.to ? new Date(`${draft.to}T23:59:59.999`).toISOString() : undefined,
    });
    firstPage();
  }

  function useIdentifier(field: "actorId" | "traceId", value: string) {
    setDraft((previous) => ({ ...previous, [field]: value }));
    setFilters((previous) => ({ ...previous, [field]: value }));
    firstPage();
  }

  function changePage(next: number) {
    if (data) setCheckpoint(data.ledgerHead.sequence);
    setOffset(next);
  }

  return <section className="console-panel console-stack" aria-label="Audit events">
    <div className="console-row">
      <h2>Events</h2>
      <button type="button" className="console-button console-button-secondary" onClick={() => {
        if (checkpoint === undefined) void refresh();
        else firstPage();
      }}><RefreshCw size={16} aria-hidden /> Refresh</button>
    </div>
    <form className="console-stack" onSubmit={filter}>
      <div className="console-fields">
        <label>Event category<select className="form-input" value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })}>
          <option value="">All events</option>
          {Object.entries(auditCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Exact action or event<input className="form-input" value={draft.action} maxLength={160} onChange={(event) => setDraft({ ...draft, action: event.target.value })} /></label>
        <label>State footprint key<input className="form-input" value={draft.footprintKey} maxLength={512} onChange={(event) => setDraft({ ...draft, footprintKey: event.target.value })} /></label>
        <label>Actor or affected account<input className="form-input" value={draft.actorId} maxLength={160} onChange={(event) => setDraft({ ...draft, actorId: event.target.value })} /></label>
        <label>Trace ID<input className="form-input" value={draft.traceId} maxLength={160} onChange={(event) => setDraft({ ...draft, traceId: event.target.value })} /></label>
        <label>From date<input className="form-input" type="date" value={draft.from} max={draft.to || undefined} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
        <label>To date<input className="form-input" type="date" value={draft.to} min={draft.from || undefined} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
      </div>
      <div className="console-actions">
        {scope.level !== "project" && <label><input type="checkbox" checked={includeChildren} onChange={(event) => {
          setIncludeChildren(event.target.checked);
          firstPage();
        }} /> Include descendant scopes</label>}
        <button className="console-button">Apply filters</button>
        <button type="button" className="console-button console-button-secondary" onClick={() => {
          setDraft({ action: "", footprintKey: "", category: "", actorId: "", traceId: "", from: "", to: "" });
          setFilters({});
          firstPage();
        }}>Clear filters</button>
      </div>
    </form>
    {loading && <p role="status">Loading audit events…</p>}
    {error && <p role="alert">{error}</p>}
    {data && <>
      <div className="console-row">
        <span role="status">{data.isChainValid ? "Ledger verified" : `Ledger integrity check failed at block ${data.corruptedIndex ?? "unknown"}`} · {data.totalMatches.toLocaleString()} events</span>
        {data.isChainValid && <a className="console-button console-button-secondary" href={`${endpoint}&format=evidence${checkpoint === undefined ? `&throughSequence=${data.ledgerHead.sequence}` : ""}`} download>
          <Download size={16} aria-hidden /> Download signed page
        </a>}
      </div>
      {data.entries.length === 0 ? <p className="console-muted">No events match the current filters.</p> :
        <ul className="console-list">{data.entries.map((entry) => (
          <li className="console-stack" key={entry.sequence}>
            <div className="console-row"><strong className="console-event-name">{entry.type.replaceAll("_", " ")}{entry.status && ` · ${entry.status}`}</strong>
              <time className="console-muted" dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString()}</time></div>
            <p className="console-muted console-wrap">{[auditCategories[entry.category], entry.scope.workspaceId && (workspaceNames.get(entry.scope.workspaceId) ?? entry.scope.workspaceId),
              entry.scope.projectId && (projectNames.get(entry.scope.projectId) ?? entry.scope.projectId)].filter(Boolean).join(" · ")}
              {` · #${entry.sequence} · `}<code title={entry.hash}>{entry.hash.slice(0, 16)}</code></p>
            {data.isChainValid && <a href={`/api/audit?${new URLSearchParams({ ...Object.fromEntries(params), sequence: String(entry.sequence),
              throughSequence: String(data.ledgerHead.sequence), offset: "0", limit: "1", format: "evidence" })}`} download>Download signed event and proof</a>}
            {entry.action && entry.action !== entry.type && <p>Action <code>{entry.action}</code></p>}
            {!!entry.footprintKeys?.length && <p className="console-wrap">State keys {entry.footprintKeys.join(", ")}</p>}
            {(entry.actorId || entry.subjectActorId || entry.traceIds.length > 0) && <details className="console-disclosure">
              <summary>Actors and trace</summary>
              {entry.actorId && <p className="console-wrap">Actor <button type="button" className="console-button console-button-secondary" onClick={() => useIdentifier("actorId", entry.actorId!)}>{entry.actorId}</button></p>}
              {entry.subjectActorId && entry.subjectActorId !== entry.actorId && <p className="console-wrap">Affected account <button type="button" className="console-button console-button-secondary" onClick={() => useIdentifier("actorId", entry.subjectActorId!)}>{entry.subjectActorId}</button></p>}
              {entry.traceIds.length > 0 && <div className="console-actions">{entry.traceIds.map((id) =>
                <button key={id} type="button" className="console-button console-button-secondary console-wrap" onClick={() => useIdentifier("traceId", id)}>{id}</button>)}</div>}
            </details>}
          </li>
        ))}</ul>}
      <div className="console-row">
        <button className="console-button console-button-secondary" disabled={offset === 0} onClick={() => changePage(Math.max(0, offset - pageSize))}>Previous</button>
        <button className="console-button console-button-secondary" disabled={offset + pageSize >= data.totalMatches} onClick={() => changePage(offset + pageSize)}>Next</button>
      </div>
      <details className="console-disclosure"><summary>Verification key</summary>
        <p>Use a company public key obtained through a trusted channel when verifying an export.</p><code className="console-hash">{data.signerPublicKey}</code>
      </details>
    </>}
  </section>;
}
