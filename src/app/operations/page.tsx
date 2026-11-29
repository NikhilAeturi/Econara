"use client";

import { useHierarchy } from "@/context/HierarchyContext";
import { ResourceGovernance } from "@/components/console/ResourceGovernance";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { HierarchyScope } from "@/lib/hierarchy/types";

export default function OperationsPage() {
  const { activeCompanyId, workspaces, projects, loading, error } = useHierarchy();
  const query = useSearchParams();
  const workspaceId = query.get("workspaceId");
  const projectId = query.get("projectId");
  const operationId = query.get("operationId") || undefined;
  const workspace = workspaces.find(({ id }) => id === workspaceId);
  const project = projects.find((item) => item.id === projectId && item.workspaceId === workspaceId);
  let scope: HierarchyScope | undefined;
  if (activeCompanyId) {
    if (project) scope = { level: "project", companyId: activeCompanyId, workspaceId: project.workspaceId, projectId: project.id };
    else if (!projectId && workspace) scope = { level: "workspace", companyId: activeCompanyId, workspaceId: workspace.id };
    else if (!projectId && !workspaceId) scope = { level: "company", companyId: activeCompanyId };
  }
  return <div className="console-page console-stack">
    <header className="console-row">
      <h1>{operationId ? "Operation details" : "Operations"}</h1>
      {operationId && <Link href={`/operations?companyId=${encodeURIComponent(activeCompanyId)}`}>All operations</Link>}
    </header>
    {loading && <p role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !scope && <p role="alert">The requested scope is unavailable.</p>}
    {!loading && !error && scope && <ResourceGovernance key={`${activeCompanyId}:${workspaceId}:${projectId}:${operationId}`}
      scope={scope} mode="operations" rollup={scope.level !== "project"} operationId={operationId} />}
  </div>;
}
