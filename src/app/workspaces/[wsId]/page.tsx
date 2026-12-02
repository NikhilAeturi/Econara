"use client";

import { use, useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useHierarchy } from "@/context/HierarchyContext";
import { ProjectDirectory } from "@/components/console/ProjectDirectory";
import { ScopeData, ScopedResources } from "@/components/console/ScopeData";
import { ResourceGovernance } from "@/components/console/ResourceGovernance";
import { ScopeSettings } from "@/components/console/ScopeSettings";
import { ScopeFiles } from "@/components/console/ScopeFiles";
import { ScopeCommitments } from "@/components/console/ScopeCommitments";
import { ScopeMetrics } from "@/components/console/ScopeMetrics";
import { MyWork } from "@/components/console/MyWork";
import { StartingViewButton } from "@/components/console/Workplace";
import { TeamHandoffs } from "@/components/console/TeamHandoffs";
import { ScopeCatchUp } from "@/components/console/ScopeCatchUp";
import { ScopeApps } from "@/components/console/ScopeApps";
import { WorkflowPanel } from "@/components/console/WorkflowPanel";
import { useMultiplayerPresence } from "@/hooks/use-multiplayer-presence";
import { MultiplayerAvatarGroup, OccContentionBanner } from "@/components/multiplayer";
import type { HierarchyScope, Workspace } from "@/lib/hierarchy/types";

import { workspaceSections } from "@/lib/core/workplace-types";

const tabs = Object.entries(workspaceSections);

export default function WorkspacePage({ params }: { params: Promise<{ wsId: string }> }) {
  const { wsId } = use(params);
  const { workspaces, loading, error } = useHierarchy();
  const workspace = workspaces.find((item) => item.id === wsId);

  if (loading) return <p role="status">Loading workspace…</p>;
  if (error) return <p role="alert">{error}</p>;
  if (!workspace) return <div className="console-page console-stack"><h1>Workspace unavailable</h1><Link href="/workspaces">View workspaces</Link></div>;
  return <WorkspaceDetail key={workspace.id} workspace={workspace} />;
}

function WorkspaceDetail({ workspace }: { workspace: Workspace }) {
  const search = useSearchParams();
  const tab = search.get("tab") || "overview";
  const scope = useMemo<HierarchyScope>(() => ({
    level: "workspace", companyId: workspace.companyId, workspaceId: workspace.id,
  }), [workspace.companyId, workspace.id]);
  const presence = useMultiplayerPresence({ scope });

  return (
    <div className="console-page console-stack">
      <header className="console-row">
        <div>
          <Link className="console-muted" href="/workspaces">Workspaces</Link>
          <h1>{workspace.name}</h1>
          {workspace.description && <p className="console-muted">{workspace.description}</p>}
        </div>
        <div className="work-header-actions">
          <MultiplayerAvatarGroup collaborators={presence.collaborators} currentActorId={presence.currentActorId} />
          {Object.hasOwn(workspaceSections, tab) && <StartingViewButton scope={scope} view={tab} />}
          <TeamHandoffs scope={scope} />
        </div>
      </header>
      <nav className="console-tabs" aria-label="Workspace sections">
        {tabs.map(([id, label]) => <Link key={id} href={`/workspaces/${workspace.id}?tab=${id}`} aria-current={tab === id ? "page" : undefined}>{label}</Link>)}
      </nav>
      <OccContentionBanner contention={presence.latestContention} onDismiss={presence.clearContention} />
      {tab === "overview" && <><MyWork scope={scope} rollup hideWhenEmpty /><ScopeCatchUp scope={scope} /></>}
      {(tab === "overview" || tab === "projects") && <ProjectDirectory workspaceId={workspace.id} />}
      {tab === "approvals" && <ResourceGovernance scope={scope} mode="review" rollup inboxFilter="review" />}
      {tab === "resources" && <ResourceGovernance scope={scope} mode="operations" rollup />}
      {tab === "activity" && <ScopeMetrics scope={scope} rollup />}
      {tab === "activity" && <ScopeData scope={scope} view="activity" />}
      {(tab === "resources" || tab === "performance") && <ScopedResources scope={scope} />}
      {(tab === "team" || tab === "permissions") && <ScopeData scope={scope} view="access" />}
      {(tab === "files" || tab === "knowledge") && <ScopeFiles scope={scope} />}
      {tab === "apps" && <ScopeApps scope={scope} focusId={search.get("app") ?? undefined} />}
      {tab === "commitments" && <ScopeCommitments scope={scope} />}
      {tab === "workflows" && <WorkflowPanel scope={scope} rollup />}
      {tab === "settings" && <ScopeSettings scope={scope} entity={workspace} />}
    </div>
  );
}
