"use client";

import { useState } from "react";
import { useHierarchy } from "@/context/HierarchyContext";
import { MyWork } from "@/components/console/MyWork";
import { ResumeWork } from "@/components/console/Workplace";
import { ScopeMetrics } from "@/components/console/ScopeMetrics";

export default function OverviewPage() {
  const { activeCompanyId, activeCompanyName, workspaces, permissions, loading, error } = useHierarchy();
  const [reports, setReports] = useState(false);
  const scope = { companyId: activeCompanyId, level: "company" as const };
  return <div className="console-page console-stack work-home">
    <header><h1>{activeCompanyName || "Overview"}</h1></header>
    {loading && <p role="status">Opening your workspace…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && activeCompanyId && <>
      <ResumeWork key={activeCompanyId} companyId={activeCompanyId} hasWorkspaces={workspaces.length > 0} canCreate={permissions.manageCompany} />
      <MyWork key={"work-" + activeCompanyId} scope={scope} rollup />
      {permissions.viewCompany && <details className="console-disclosure work-reports" open={reports}
        onToggle={e => setReports(e.currentTarget.open)}>
        <summary>Company reporting</summary>
        {reports && <ScopeMetrics scope={scope} rollup />}
      </details>}
    </>}
  </div>;
}
