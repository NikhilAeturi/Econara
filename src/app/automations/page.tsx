"use client";

import { WorkflowPanel } from "@/components/console/WorkflowPanel";
import { useHierarchy } from "@/context/HierarchyContext";
import { useSearchParams } from "next/navigation";
import type { HierarchyScope } from "@/lib/hierarchy/types";

export default function AutomationsPage() {
  const { activeCompanyId, workspaces, projects, loading, error } = useHierarchy();
  const params = useSearchParams();
  const workspaceId = params.get("workspaceId");
  const projectId = params.get("projectId");
  const workspace = workspaces.find(({ id }) => id === workspaceId);
  const project = projects.find((candidate) => candidate.id === projectId && candidate.workspaceId === workspaceId);
  let scope: HierarchyScope | undefined;
  if (activeCompanyId) {
    if (project) scope = { level: "project", companyId: activeCompanyId, workspaceId: project.workspaceId, projectId: project.id };
    else if (!projectId && workspace) scope = { level: "workspace", companyId: activeCompanyId, workspaceId: workspace.id };
    else if (!projectId && !workspaceId) scope = { level: "company", companyId: activeCompanyId };
  }
  const scopeName = project?.name ?? workspace?.name;
  return <div className="console-page console-stack">
    <h1>{scopeName ? `${scopeName} workflows` : "Automation"}</h1>
    {loading && <p role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !scope && <p role="alert">The requested scope is unavailable.</p>}
    {!loading && !error && scope && <WorkflowPanel key={`${activeCompanyId}:${workspaceId}:${projectId}`} scope={scope} rollup={scope.level === "company"} />}
  </div>;
}
