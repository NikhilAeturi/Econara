"use client";

import { useHierarchy } from "@/context/HierarchyContext";
import { ScopeFiles } from "@/components/console/ScopeFiles";

export default function FilesPage() {
  const { activeCompanyId, activeCompanyName, permissions, loading, error } = useHierarchy();
  return <div className="console-page ui-page ui-page-wide">
    <header className="ui-header">
      <div className="ui-header-title">
        <h1>Files</h1>
        {activeCompanyName && <span className="ui-meta-count">{activeCompanyName}</span>}
      </div>
    </header>
    {loading && <p className="console-muted" role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !permissions.viewCompany && <p className="ui-surface ui-empty">Open a workspace or project to view its files.</p>}
    {activeCompanyId && permissions.viewCompany && <ScopeFiles key={activeCompanyId} scope={{ level: "company", companyId: activeCompanyId }} />}
  </div>;
}
