"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { ScopeApps } from "@/components/console/ScopeApps";
import { scopeParams } from "@/components/console/ResourceGovernance";
import { useHierarchy } from "@/context/HierarchyContext";
import type { HierarchyScope } from "@/lib/hierarchy/types";

export default function ApplicationsPage() {
  const { activeCompanyId, activeCompanyName, permissions, workspaces, projects, loading, error } = useHierarchy();
  const query = useSearchParams();
  const router = useRouter();
  const choices: Array<{ id: string; label: string; scope: HierarchyScope }> = [];
  if (permissions.administer || permissions.viewCompany) choices.push({ id: "company", label: activeCompanyName || "Company",
    scope: { level: "company", companyId: activeCompanyId } });
  for (const workspace of workspaces) choices.push({ id: workspace.id, label: workspace.name,
    scope: { level: "workspace", companyId: activeCompanyId, workspaceId: workspace.id } });
  for (const project of projects) choices.push({ id: project.id,
    label: `${workspaces.find(({ id }) => id === project.workspaceId)?.name ?? "Workspace"} / ${project.name}`,
    scope: { level: "project", companyId: activeCompanyId, workspaceId: project.workspaceId, projectId: project.id } });
  const chosen = query.has("workspaceId") || query.has("projectId")
    ? choices.find(({ scope }) => scope.workspaceId === query.get("workspaceId") && (scope.projectId ?? null) === query.get("projectId"))
    : choices[0];

  return <div className="console-page console-stack">
    <h1>Applications</h1>
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">Loading available scopes…</p>}
    {!loading && !error && <>
      {choices.length > 0 && <div className="console-panel console-fields">
        <label>App scope<select className="form-input" value={chosen?.id ?? "unavailable"} onChange={(event) => {
          const choice = choices.find(({ id }) => id === event.target.value);
          if (choice) router.replace(`/applications?${scopeParams(choice.scope)}`, { scroll: false });
        }}>
          {!chosen && <option value="unavailable" disabled>Choose a scope</option>}
          {choices.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
        </select></label>
      </div>}
      {chosen && activeCompanyId ? <ScopeApps key={`${activeCompanyId}:${chosen.id}`} scope={chosen.scope} focusId={query.get("app") ?? undefined} />
        : <p className="console-panel">Choose an authorized scope to see its apps.</p>}
    </>}
  </div>;
}
