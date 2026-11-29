"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, ShieldCheck } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { AuditLedger, auditScopeParams } from "@/components/console/AuditLedger";
import type { ApprovalAudit } from "@/lib/core/approval-audit";
import type { HierarchyScope } from "@/lib/hierarchy/types";

export default function SecurityPage() {
  const { activeCompanyId, workspaces, projects, permissions, loading, error } = useHierarchy();
  const query = useSearchParams();
  const router = useRouter();
  if (loading) return <p role="status">Loading audit scopes…</p>;
  if (error) return <p role="alert">{error}</p>;
  const company: HierarchyScope = { level: "company", companyId: activeCompanyId };
  const workspaceScopes = workspaces.filter(({ id }) => permissions.manageWorkspaces.includes(id));
  const projectScopes = projects.filter(({ id }) => permissions.manageProjects.includes(id));
  const project = projectScopes.find(({ id, workspaceId }) => id === query.get("projectId") && workspaceId === query.get("workspaceId"));
  const workspace = workspaceScopes.find(({ id }) => id === query.get("workspaceId"));
  const explicitScope = query.has("workspaceId") || query.has("projectId");
  const scope: HierarchyScope | undefined = project ? { ...company, level: "project", workspaceId: project.workspaceId, projectId: project.id }
    : workspace && !query.has("projectId") ? { ...company, level: "workspace", workspaceId: workspace.id }
      : explicitScope ? undefined : permissions.administer ? company : workspaceScopes[0]
        ? { ...company, level: "workspace", workspaceId: workspaceScopes[0].id } : undefined;

  function navigate(id: string) {
    const chosenProject = projectScopes.find((candidate) => candidate.id === id);
    const params = auditScopeParams(chosenProject ? {
      ...company, level: "project", workspaceId: chosenProject.workspaceId, projectId: chosenProject.id,
    } : id ? { ...company, level: "workspace", workspaceId: id } : company);
    router.replace(`/security?${params}`);
  }

  return <div className="console-page console-stack">
    <header className="console-row">
      <h1>Audit ledger</h1>
      {permissions.administer && <Link className="console-button console-button-secondary" href={`/retention?${auditScopeParams(company)}`}>Retention</Link>}
    </header>
    {(permissions.administer || workspaceScopes.length > 0 || projectScopes.length > 0) && <section className="console-panel console-fields">
      <label>Audit scope<select className="form-input" value={scope?.projectId ?? scope?.workspaceId ?? (scope ? "" : "unavailable")} onChange={(event) => navigate(event.target.value)}>
        {!scope && <option disabled value="unavailable">Choose a scope</option>}
        {permissions.administer && <option value="">Company</option>}
        {workspaceScopes.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
        {projectScopes.map(({ id, name, workspaceId }) => <option value={id} key={id}>{workspaces.find((item) => item.id === workspaceId)?.name} / {name}</option>)}
      </select></label>
    </section>}
    {scope ? <>
      {scope.level === "company" && <ApprovalReport key={activeCompanyId} company={company} />}
      <AuditLedger key={`${scope.companyId}:${scope.workspaceId ?? ""}:${scope.projectId ?? ""}`} scope={scope} />
    </> : <p role="status">Choose a scope you manage to review its audit events.</p>}
  </div>;
}

function ApprovalReport({ company }: { company: HierarchyScope }) {
  const [report, setReport] = useState<ApprovalAudit>();
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");

  async function generate() {
    setGenerating(true);
    setReport(undefined);
    setError("");
    try {
      const response = await fetch(`/api/audit?${auditScopeParams(company)}`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setReport(data.report);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to generate the report.");
    } finally {
      setGenerating(false);
    }
  }

  function download() {
    if (!report) return;
    const href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = href;
    link.download = `econara-audit-${report.reportId}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  return <section className="console-panel console-stack">
    <div className="console-row"><h2>Approval audit</h2>
      <button className="console-button" type="button" onClick={generate} disabled={generating}>
        <ShieldCheck size={17} aria-hidden />{generating ? "Generating…" : "Generate approval audit"}
      </button></div>
    <p className="console-muted">Review signed resource approvals for the past 30 days.</p>
    {error && <p role="alert">{error}</p>}
    {report && <>
      <div className="console-row"><p>{report.approvalCount} approvals reviewed · {report.violations.length} violations</p>
        <button className="console-button console-button-secondary" type="button" onClick={download}><Download size={16} aria-hidden /> Download JSON</button></div>
      <p className="console-muted">Ledger hash <code className="console-hash">{report.ledgerHead.hash}</code></p>
    </>}
  </section>;
}
