"use client";

import { useHierarchy } from "@/context/HierarchyContext";
import { ScopeCommitments } from "@/components/console/ScopeCommitments";
import { useSearchParams } from "next/navigation";
import type { HierarchyScope } from "@/lib/hierarchy/types";

export default function CommitmentsPage() {
  const { activeCompanyId, permissions, workspaces, projects, loading, error } = useHierarchy();
  const search = useSearchParams();
  const workspaceId = search.get("workspaceId");
  const projectId = search.get("projectId");
  const workspace = workspaces.find(({ id }) => id === workspaceId);
  const project = projects.find((candidate) => candidate.id === projectId && candidate.workspaceId === workspaceId);
  let scope: HierarchyScope | undefined;
  if (activeCompanyId) {
    if (project) scope = { level: "project", companyId: activeCompanyId, workspaceId: project.workspaceId, projectId: project.id };
    else if (!projectId && workspace) scope = { level: "workspace", companyId: activeCompanyId, workspaceId: workspace.id };
    else if (!projectId && !workspaceId && permissions.viewCompany) scope = { level: "company", companyId: activeCompanyId };
  }
  const scopeName = project?.name ?? workspace?.name;
  return <div className="console-page console-stack">
    <h1>{scopeName ? `${scopeName} commitments` : "Company commitments"}</h1>
    {loading && <p role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !scope && <p className="console-panel">
      {workspaceId || projectId ? "The requested scope is unavailable." : "Select a workspace or project to open its commitments."}
    </p>}
    {!loading && !error && scope && <ScopeCommitments key={`${activeCompanyId}:${workspaceId}:${projectId}`} scope={scope}
      focusId={search.get("commitmentId") ?? undefined} />}
  </div>;
}
