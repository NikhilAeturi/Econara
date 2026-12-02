"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, RefreshCw, SlidersHorizontal } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { CoreInboxAlert, CoreInboxAlertPage } from "@/lib/core/inbox-types";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { scopeParams } from "./ResourceGovernance";

const labels: Record<CoreInboxAlert["kind"], string> = {
  metric_anomaly: "Operational anomaly", approval_escalated: "Approval escalated", recovery_escalated: "Recovery escalated",
  workflow_failed: "Workflow failure",
  workflow_recovered: "Workflow recovered",
  commitment_due: "Commitment due soon",
  commitment_missed: "Deadline missed",
  commitment_escalated: "Missed deadline escalated",
};

function sourceLink(alert: CoreInboxAlert): string {
  const query = new URLSearchParams({ companyId: alert.scope.companyId });
  if ("workflowId" in alert) {
    query.set("workflowId", alert.workflowId);
    return `/automations?${query}`;
  }
  if (alert.kind === "metric_anomaly") return alert.scope.projectId ? "/projects/" + encodeURIComponent(alert.scope.projectId)
    : alert.scope.workspaceId ? "/workspaces/" + encodeURIComponent(alert.scope.workspaceId) : "/overview?" + query;
  if ("operationId" in alert) return "/inbox?" + scopeParams(alert.scope);
  const commitment = scopeParams(alert.scope);
  commitment.set("commitmentId", alert.contractId);
  return `/commitments?${commitment}#${encodeURIComponent(alert.contractId)}`;
}

export function InboxAlerts({ scope, rollup }: { scope: HierarchyScope; rollup: boolean }) {
  const { activeCompanyName, workspaces, projects } = useHierarchy();
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string>();
  const [policyOpen, setPolicyOpen] = useState(false);
  const [saveError, setSaveError] = useState("");
  const endpoint = `/api/core/inbox?${scopeParams(scope)}&rollup=${rollup}&filter=alerts`;
  const { data, error, loading, refresh } = useConsoleQuery<CoreInboxAlertPage>(`${endpoint}&page=${page}`, 15_000);

  async function markRead(id: string) {
    setBusy(id);
    setSaveError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "acknowledge", id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "The alert could not be marked as read.");
      await refresh();
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : "The alert could not be marked as read.");
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="ui-section" aria-label="Inbox alerts">
      <div className="ui-section-head">
        <div className="ui-header-actions">
          <h2>System & deadline alerts</h2>
          {data && <span className="ui-meta-count">{data.unread} unread</span>}
        </div>
        <div className="ui-header-actions">
          {data?.policy && (
            <button type="button" className="ui-btn-sm" aria-expanded={policyOpen} onClick={() => setPolicyOpen((prev) => !prev)}>
              <SlidersHorizontal size={13} aria-hidden />
              <span>Delivery policy</span>
            </button>
          )}
          <button className="ui-icon-btn" type="button" onClick={() => void refresh()} aria-label="Refresh alerts" title="Refresh">
            <RefreshCw size={14} aria-hidden />
          </button>
        </div>
      </div>

      {loading && <p className="console-muted" role="status">Loading alerts…</p>}
      {(error || saveError) && <p role="alert">{error || saveError}</p>}

      {data?.policy && policyOpen && (
        <div className="ui-surface" style={{ padding: "14px 16px" }}>
          <form className="console-fields" key={data.revision} onSubmit={async event => {
            event.preventDefault(); const fields = new FormData(event.currentTarget);
            const policy = Object.fromEntries([...fields].map(([key, value]) => [key, key === "escalateTo" ? value : value === "" ? null : Number(value)]));
            setBusy("policy"); setSaveError("");
            try {
              const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set_policy", revision: data.revision, policy }) });
              if (!res.ok) throw new Error((await res.json()).error);
              await refresh();
              setPolicyOpen(false);
            } catch (err) { setSaveError(err instanceof Error ? err.message : "Could not save policy."); } finally { setBusy(undefined); }
          }}>
            {([["reminderMinutes","Commitment reminder (min)"],["escalateMinutes","Missed deadline escalation (min)"],["approvalMinutes","Approval escalation (min)"],["recoveryMinutes","Recovery escalation (min)"]] as const)
              .map(([key,label]) => <label key={key}>{label}<input className="form-input" type="number" min={1} max={525600} required name={key} defaultValue={data.policy![key]}/></label>)}
            <label>Escalation recipients<select className="form-input" name="escalateTo" defaultValue={data.policy.escalateTo ?? "managers"}>
              <option value="managers">Scope managers</option><option value="reviewers">Scope managers and reviewers</option></select></label>
            {(["quietStartUtc","quietEndUtc"] as const).map(key => <label key={key}>{key === "quietStartUtc" ? "Quiet start (UTC)" : "Quiet end (UTC)"}<input name={key} className="form-input" type="number" min={0} max={23} defaultValue={data.policy![key] ?? ""}/></label>)}
            <button className="ui-btn-sm ui-btn-primary-sm" disabled={!!busy}>Save policy</button>
          </form>
        </div>
      )}

      {data && (
        <div className="ui-surface">
          {data.alerts.length === 0 ? (
            <p className="ui-empty">No workflow or commitment alerts in this view.</p>
          ) : (
            <ul className="ui-list">
              {data.alerts.map((alert) => {
                const workspace = workspaces.find(({ id }) => id === alert.scope.workspaceId);
                const project = projects.find(({ id }) => id === alert.scope.projectId);
                const severityDot = alert.resolved ? "ui-dot-green" : alert.kind === "commitment_due" ? "ui-dot-amber" : "ui-dot-red";
                const severityTag = alert.resolved ? "ui-tag-green" : alert.kind === "commitment_due" ? "ui-tag-amber" : "ui-tag-red";
                return (
                  <li key={alert.id} className="ui-list-row-stack">
                    <div className="console-row">
                      <div className="ui-row-main">
                        <div className="ui-row-title-line">
                          <span className={`ui-dot ${!alert.acknowledgedAt ? "ui-dot-accent" : severityDot}`} aria-hidden />
                          <h3>{alert.title}</h3>
                          <span className={`ui-tag ${severityTag}`}>{labels[alert.kind]}</span>
                          {alert.resolved && "contractId" in alert && <span className="ui-tag">Closed</span>}
                        </div>
                        <p className="ui-row-meta">
                          {[activeCompanyName, workspace?.name, project?.name].filter(Boolean).join(" / ")}
                          {"dueDate" in alert && <> · Deadline <time dateTime={alert.dueDate}>{new Date(alert.dueDate).toLocaleString()}</time></>}
                        </p>
                      </div>
                      <div className="ui-header-actions">
                        <Link className="ui-btn-sm" href={sourceLink(alert)}>
                          <span>{alert.kind === "metric_anomaly" ? "Open scope" : "workflowId" in alert ? "Open workflow" : "operationId" in alert ? "Open approvals" : "Open commitment"}</span>
                          <ArrowUpRight size={13} aria-hidden />
                        </Link>
                        {!alert.acknowledgedAt && (
                          <button className="ui-btn-sm" type="button" disabled={Boolean(busy)} onClick={() => void markRead(alert.id)}>
                            {busy === alert.id ? "Saving…" : "Mark as read"}
                          </button>
                        )}
                      </div>
                    </div>
                    {"detail" in alert && alert.detail && <p className="ui-row-detail console-wrap">{alert.detail}</p>}
                    <time className="ui-meta-count" dateTime={alert.createdAt}>{new Date(alert.createdAt).toLocaleString()}</time>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {data && (page > 1 || data.total > 50) && (
        <div className="console-row" aria-label="Alert pagination">
          <button className="ui-btn-sm" type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="ui-meta-count">Page {page} of {Math.max(1, Math.ceil(data.total / 50))}</span>
          <button className="ui-btn-sm" type="button" disabled={page * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </section>
  );
}
