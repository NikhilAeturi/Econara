"use client";

import { ScopeMetrics } from "@/components/console/ScopeMetrics";
import { useHierarchy } from "@/context/HierarchyContext";

export default function OptimizationPage() {
  const { activeCompanyId, loading, error } = useHierarchy();
  return <div className="console-page console-stack">
    <h1>Reporting</h1>
    {loading && <p role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {activeCompanyId && <ScopeMetrics key={activeCompanyId} scope={{ companyId: activeCompanyId, level: "company" }} rollup />}
  </div>;
}
