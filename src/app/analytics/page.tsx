"use client";

import { useHierarchy } from "@/context/HierarchyContext";
import { ResourceGovernance } from "@/components/console/ResourceGovernance";

export default function ResourcesPage() {
  const { activeCompanyId, loading, error } = useHierarchy();
  return <div className="console-page console-stack">
    <header><h1>Company resources</h1><p className="console-muted">Register capacity and track how it is allocated and used.</p></header>
    {loading && <p role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {activeCompanyId && <ResourceGovernance key={activeCompanyId} scope={{ level: "company", companyId: activeCompanyId }} />}
  </div>;
}
