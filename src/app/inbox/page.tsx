"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useHierarchy } from "@/context/HierarchyContext";
import { InboxAlerts } from "@/components/console/InboxAlerts";
import { ResourceGovernance, scopeParams } from "@/components/console/ResourceGovernance";
import type { HierarchyScope } from "@/lib/hierarchy/types";

export default function InboxPage() {
  const { activeCompanyId, workspaces, projects, loading, error } = useHierarchy();
  const router = useRouter();
  const search = useSearchParams();
  const view = search.get("view");
  const activity = view === "activity";
  const alerts = view === "alerts";
  const projectId = search.get("projectId");
  const workspaceId = search.get("workspaceId");
  const project = projects.find(({ id }) => id === projectId);
  const workspace = workspaces.find(({ id }) => id === (project?.workspaceId ?? workspaceId));
  const unavailable = Boolean((projectId && !project) || (workspaceId && workspaceId !== workspace?.id));
  const options: Array<{ key: string; label: string; scope: HierarchyScope }> = [
    { key: "company", label: "All accessible scopes", scope: { level: "company", companyId: activeCompanyId } },
    ...workspaces.map(({ id, name }) => ({
      key: `workspace:${id}`, label: name, scope: { level: "workspace" as const, companyId: activeCompanyId, workspaceId: id },
    })),
    ...projects.map(({ id, name, workspaceId }) => ({
      key: `project:${id}`, label: `${workspaces.find((item) => item.id === workspaceId)?.name ?? ""} / ${name}`,
      scope: { level: "project" as const, companyId: activeCompanyId, workspaceId, projectId: id },
    })),
  ];
  const selectedKey = project ? `project:${project.id}` : workspace ? `workspace:${workspace.id}` : "company";
  const selected = options.find(({ key }) => key === selectedKey) ?? options[0];
  const rollup = selected.scope.level !== "project";
  const params = scopeParams(selected.scope);
  return <div className="console-page ui-page">
    <header className="ui-header">
      <div className="ui-header-title">
        <h1>{alerts ? "Alerts" : "Inbox"}</h1>
        {activeCompanyId && (
          <nav className="ui-segmented" aria-label="Inbox views">
            <Link href={`/inbox?${params}`} aria-current={!activity && !alerts ? "page" : undefined}>Needs review</Link>
            <Link href={`/inbox?${params}&view=activity`} aria-current={activity ? "page" : undefined}>Updates</Link>
            <Link href={`/inbox?${params}&view=alerts`} aria-current={alerts ? "page" : undefined}>Alerts</Link>
          </nav>
        )}
      </div>
      {activeCompanyId && options.length > 1 && <div className="ui-header-actions">
        <select aria-label="Scope" className="ui-select-compact" value={selected.key} onChange={(event) => {
          const option = options.find(({ key }) => key === event.target.value);
          if (!option) return;
          const selection = scopeParams(option.scope);
          if (view) selection.set("view", view);
          router.push(`/inbox?${selection}`);
        }}>
          {options.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>}
    </header>
    {loading && <p className="console-muted" role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {activeCompanyId && <>
      {!loading && unavailable ? <p role="alert">The selected scope is unavailable.</p> : !loading && (alerts
        ? <InboxAlerts key={`${activeCompanyId}:${selected.key}`} scope={selected.scope} rollup={rollup} />
        : <ResourceGovernance key={`${activeCompanyId}:${selected.key}:${activity}`} scope={selected.scope} mode="review" rollup={rollup} inboxFilter={activity ? "all" : "review"} />)}
    </>}
  </div>;
}
