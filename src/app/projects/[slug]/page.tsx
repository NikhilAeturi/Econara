"use client";

import { use, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useHierarchy } from "@/context/HierarchyContext";
import { normalizeChannelSlug } from "@/components/navigation";
import { ScopeData, ScopedResources } from "@/components/console/ScopeData";
import { ResourceGovernance } from "@/components/console/ResourceGovernance";
import { ScopeSettings } from "@/components/console/ScopeSettings";
import ChannelSettingsChannel from "@/components/project/ChannelSettingsChannel";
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
import type { HierarchyScope, Project, Workspace } from "@/lib/hierarchy/types";

export default function ProjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { projects, workspaces, loading, error } = useHierarchy();
  const matches = projects.filter((project) => project.id === slug || project.slug === slug);
  const project = matches.find((item) => item.id === slug) ?? (matches.length === 1 ? matches[0] : undefined);

  if (loading) return <p role="status">Loading project…</p>;
  if (error) return <p role="alert">{error}</p>;
  if (!project) return <div className="console-page console-stack"><h1>Project unavailable</h1><Link href="/projects">View projects</Link></div>;
  return <ProjectDetail key={project.id} project={project} workspace={workspaces.find((item) => item.id === project.workspaceId)} />;
}

function ProjectDetail({ project, workspace }: { project: Project; workspace?: Workspace }) {
  const [reports, setReports] = useState(false);
  const search = useSearchParams();
  const { permissions } = useHierarchy();
  const canManage = permissions.administer || permissions.manageProjects.includes(project.id);
  const channels = project.channels.filter((channel) => channel.enabled &&
    (canManage || normalizeChannelSlug(channel.slug) !== "channel-settings")).sort((a, b) => a.order - b.order);
  const requested = normalizeChannelSlug(search.get("channel") || channels[0]?.slug);
  const selected = channels.find((channel) => normalizeChannelSlug(channel.slug) === requested);
  const scope = useMemo<HierarchyScope>(() => ({
    level: "project", companyId: project.companyId, workspaceId: project.workspaceId, projectId: project.id,
  }), [project.companyId, project.workspaceId, project.id]);
  const presence = useMultiplayerPresence({ scope, activeChannelId: selected?.slug });

  return (
    <div className="console-page console-stack">
      <header className="console-row">
        <div>
          {workspace && <Link className="console-muted" href={`/workspaces/${workspace.id}`}>{workspace.name}</Link>}
          <h1>{project.name}</h1>
          {project.description && <p className="console-muted">{project.description}</p>}
        </div>
        <div className="work-header-actions">
          <MultiplayerAvatarGroup collaborators={presence.collaborators} currentActorId={presence.currentActorId} />
          {(selected || requested === "apps") && <StartingViewButton scope={scope} view={selected?.slug ?? requested} />}
          <TeamHandoffs scope={scope} />
        </div>
      </header>
      <nav className="console-tabs" aria-label="Project channels">
        {channels.map((channel) => <Link key={channel.id} href={`/projects/${project.id}?channel=${channel.slug}`} aria-current={selected?.id === channel.id ? "page" : undefined}>{channel.name}</Link>)}
        {!channels.some(channel => channel.slug === "apps") && <Link href={`/projects/${project.id}?channel=apps`} aria-current={requested === "apps" ? "page" : undefined}>Apps</Link>}
        {canManage && !channels.some((channel) => normalizeChannelSlug(channel.slug) === "channel-settings") &&
          <Link href={`/projects/${project.id}?channel=channel-settings`}>Channel settings</Link>}
      </nav>
      <OccContentionBanner contention={presence.latestContention} onDismiss={presence.clearContention} />
      {requested === "channel-settings" && (canManage
        ? <><ScopeSettings scope={scope} entity={project} /><ChannelSettingsChannel project={project} /></>
        : <p className="console-panel">Project managers can configure channels and settings.</p>)}
      {selected && requested === "files" && <ScopeFiles scope={scope} />}
      {selected && requested === "resources-budget" && <ScopedResources scope={scope} />}
      {selected && requested === "team-access" && <ScopeData scope={scope} view="access" />}
      {selected && requested === "commitments-slas" && <ScopeCommitments scope={scope} />}
      {selected && requested === "agent-operations" && <WorkflowPanel scope={scope} />}
      {selected && requested === "mission-control" && <>
        <MyWork scope={scope} hideWhenEmpty />
        <ScopeCatchUp scope={scope} />
        <details className="console-disclosure" open={reports} onToggle={e => setReports(e.currentTarget.open)}>
          <summary>Project reporting and activity</summary>
          {reports && <><ScopeMetrics scope={scope} /><ScopeData scope={scope} view="activity" /></>}
        </details>
      </>}
      {selected && requested === "agent-operations" && <ResourceGovernance scope={scope} mode="operations" />}
      {(requested === "apps" || selected?.type === "byoc_app") && <ScopeApps scope={scope}
        focusId={search.get("app") ?? (typeof selected?.config?.installationId === "string" ? selected.config.installationId : undefined)} />}
      {!selected && requested !== "channel-settings" && requested !== "apps" && <p className="console-panel">This channel is unavailable.</p>}
    </div>
  );
}
