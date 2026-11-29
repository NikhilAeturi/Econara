"use client";

import { useHierarchy } from "@/context/HierarchyContext";
import { ScopeFiles } from "@/components/console/ScopeFiles";

export default function FilesPage() {
  const { activeCompanyId, permissions, loading, error } = useHierarchy();
  return <div className="console-page console-stack">
    <h1>Company files</h1>
    {loading && <p role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !permissions.viewCompany && <p className="console-panel">Open a workspace or project to view its files.</p>}
    {activeCompanyId && permissions.viewCompany && <ScopeFiles key={activeCompanyId} scope={{ level: "company", companyId: activeCompanyId }} />}
  </div>;
}
