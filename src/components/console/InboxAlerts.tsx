"use client";

import { useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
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

  return <section className="console-panel console-stack" aria-label="Inbox alerts">
    <div className="console-row">
      <h2>Alerts</h2>
      <div className="console-actions">
        {data && <span className="console-muted">{data.unread} unread</span>}
        <button className="console-button console-button-secondary" type="button" onClick={() => void refresh()} aria-label="Refresh alerts">
          <RefreshCw size={15} aria-hidden />
        </button>
      </div>
    </div>
    {loading && <p role="status">Loading alerts…</p>}
    {(error || saveError) && <p role="alert">{error || saveError}</p>}
    {data?.policy && <details className="console-disclosure"><summary>Inbox delivery policy</summary><form className="console-fields" key={data.revision} onSubmit={async event => {
      event.preventDefault(); const fields = new FormData(event.currentTarget);
      const policy = Object.fromEntries([...fields].map(([key, value]) => [key, key === "escalateTo" ? value : value === "" ? null : Number(value)]));
      setBusy("policy"); setSaveError("");
      try {
        const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set_policy", revision: data.revision, policy }) });
        if (!res.ok) throw new Error((await res.json()).error); await refresh();
      } catch (err) { setSaveError(err instanceof Error ? err.message : "Could not save policy."); } finally { setBusy(undefined); }
    }}>
      {([["reminderMinutes","Commitment reminder before deadline"],["escalateMinutes","Missed deadline escalation"],["approvalMinutes","Pending approval escalation"],["recoveryMinutes","Workflow recovery escalation"]] as const)
        .map(([key,label]) => <label key={key}>{label} (minutes)<input className="form-input" type="number" min={1} max={525600} required name={key} defaultValue={data.policy![key]}/></label>)}
      <label>Escalation recipients<select className="form-input" name="escalateTo" defaultValue={data.policy.escalateTo ?? "managers"}>
        <option value="managers">Scope managers</option><option value="reviewers">Scope managers and reviewers</option></select></label>
      {(["quietStartUtc","quietEndUtc"] as const).map(key => <label key={key}>{key === "quietStartUtc" ? "Quiet hours start" : "Quiet hours end"} (UTC, optional)<input name={key} className="form-input" type="number" min={0} max={23} defaultValue={data.policy![key] ?? ""}/></label>)}
      <button className="console-button" disabled={!!busy}>Save policy</button>
    </form></details>}
    {data?.alerts.length === 0 && <p className="console-muted">No workflow or commitment alerts in this view.</p>}
    {data && data.alerts.length > 0 && <ul className="console-list console-operations">
      {data.alerts.map((alert) => {
        const workspace = workspaces.find(({ id }) => id === alert.scope.workspaceId);
        const project = projects.find(({ id }) => id === alert.scope.projectId);
        return <li key={alert.id} className="console-stack">
          <div className="console-row">
            <div>
              <h3>{alert.title}</h3>
              <p className="console-muted">{[activeCompanyName, workspace?.name, project?.name].filter(Boolean).join(" / ")}</p>
            </div>
            <div className="console-actions">
              <span className="console-status" data-state={alert.resolved ? "fulfilled" : alert.kind === "commitment_due" ? "requested" : "failed"}>
                {labels[alert.kind]}
              </span>
              {alert.resolved && "contractId" in alert && <span className="console-muted">Closed</span>}
              {!alert.acknowledgedAt && <span className="console-status" data-state="requested">Unread</span>}
            </div>
          </div>
          {"dueDate" in alert && <p>Deadline <time dateTime={alert.dueDate}>{new Date(alert.dueDate).toLocaleString()}</time></p>}
          {"detail" in alert && alert.detail && <p className="console-wrap">{alert.detail}</p>}
          <div className="console-row">
            <time className="console-muted" dateTime={alert.createdAt}>{new Date(alert.createdAt).toLocaleString()}</time>
            <div className="console-actions">
              <Link href={sourceLink(alert)}>{alert.kind === "metric_anomaly" ? "Open scope" : "workflowId" in alert ? "Open workflow" : "operationId" in alert ? "Open approvals" : "Open commitment"}</Link>
              {!alert.acknowledgedAt && <button className="console-button console-button-secondary" type="button"
                disabled={Boolean(busy)} onClick={() => void markRead(alert.id)}>
                {busy === alert.id ? "Saving…" : "Mark as read"}
              </button>}
            </div>
          </div>
        </li>;
      })}
    </ul>}
    {data && (page > 1 || data.total > 50) && <div className="console-row" aria-label="Alert pagination">
      <button className="console-button console-button-secondary" type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {Math.max(1, Math.ceil(data.total / 50))}</span>
      <button className="console-button console-button-secondary" type="button" disabled={page * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </section>;
}
