"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { MyWork } from "@/components/console/MyWork";
import { useHierarchy } from "@/context/HierarchyContext";
import { scopeParams } from "@/lib/hierarchy/scope-links";
import type { HierarchyScope } from "@/lib/hierarchy/types";

export default function MyWorkPage() {
  const { activeCompanyId, workspaces, projects, loading, error } = useHierarchy();
  const search = useSearchParams();
  const router = useRouter();
  const workspaceId = search.get("workspaceId");
  const projectId = search.get("projectId");
  const choices: Array<{ label: string; scope: HierarchyScope }> = [
    { label: "All accessible scopes", scope: { level: "company", companyId: activeCompanyId } },
    ...workspaces.map(({ id, name }) => ({
      label: name, scope: { level: "workspace" as const, companyId: activeCompanyId, workspaceId: id },
    })),
    ...projects.map(({ id, name, workspaceId }) => ({
      label: [workspaces.find(({ id }) => id === workspaceId)?.name, name].filter(Boolean).join(" / "),
      scope: { level: "project" as const, companyId: activeCompanyId, workspaceId, projectId: id },
    })),
  ];
  const selection = choices.find(({ scope }) => (scope.workspaceId ?? null) === workspaceId && (scope.projectId ?? null) === projectId);
  const selectionKey = selection && scopeParams(selection.scope).toString();
  const rollup = selection?.scope.level !== "project" && search.get("rollup") !== "false";

  return <main className="console-page ui-page">
    <header className="ui-header">
      <div className="ui-header-title">
        <h1>My work</h1>
      </div>
      {!loading && !error && choices.length > 1 && <div className="ui-header-actions">
        <select aria-label="Scope" className="ui-select-compact" value={selectionKey ?? ""} onChange={(event) => router.push(`/my-work?${event.target.value}`)}>
          {!selection && <option value="" disabled>Choose scope</option>}
          {choices.map(({ label, scope }) => {
            const key = scopeParams(scope).toString();
            return <option value={key} key={key}>{label}</option>;
          })}
        </select>
      </div>}
    </header>
    {loading && <p className="console-muted" role="status">Loading scopes…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && (!selection || !activeCompanyId) && <p role="alert">The requested scope is unavailable.</p>}
    {!loading && !error && selection && activeCompanyId &&
      <MyWork key={`${selectionKey}:${rollup}`} scope={selection.scope} rollup={rollup} preview={false} />}
  </main>;
}
