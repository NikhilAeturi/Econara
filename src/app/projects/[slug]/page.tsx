"use client";

import { use, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useHierarchy } from "@/context/HierarchyContext";
import { normalizeChannelSlug } from "@/components/navigation";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { scopeParams } from "@/lib/hierarchy/scope-links";
import { ScopeData, ScopedResources } from "@/components/console/ScopeData";
import { ResourceGovernance } from "@/components/console/ResourceGovernance";
import { InboxAlerts } from "@/components/console/InboxAlerts";
import { ScopeSettings } from "@/components/console/ScopeSettings";
import ChannelSettingsChannel from "@/components/project/ChannelSettingsChannel";
import { ProjectMissionControl } from "@/components/project/ProjectMissionControl";
import { ScopeFiles } from "@/components/console/ScopeFiles";
import { ScopeCommitments } from "@/components/console/ScopeCommitments";
import { ScopeMetrics } from "@/components/console/ScopeMetrics";
import { StartingViewButton } from "@/components/console/Workplace";
import { TeamHandoffs } from "@/components/console/TeamHandoffs";
import { ScopeApps } from "@/components/console/ScopeApps";
import { WorkflowPanel } from "@/components/console/WorkflowPanel";
import { useMultiplayerPresence } from "@/hooks/use-multiplayer-presence";
import { MultiplayerAvatarGroup, OccContentionBanner } from "@/components/multiplayer";
import type { HierarchyScope, Project, Workspace } from "@/lib/hierarchy/types";

const tabDescriptions: Record<string, string> = {
  "mission-control": "Project pulse, pending work, allocated capacity, and recent workflows or files at a glance.",
  "approvals": "Independent human reviewers approve or reject capacity requests, workflow holds, and alerts in this project.",
  "resources-budget": "Track capacity allocated from the workspace, request holds or transfers, and delegate bounded limits.",
  "agent-operations": "Launch automated workflows and inspect live resource operations. Holds wait in Approvals before deducting capacity.",
  "commitments-slas": "Draft and cryptographically sign bilateral commitments, escrow collateral, and measurable SLAs.",
  "files": "Store versioned project deliverables, grant expiring edit access, link evidence, and pin environment snapshots.",
  "team-access": "See who has access to this project and what each role allows.",
  "activity": "Review approval velocity, workflow reliability, capacity activity, and tamper-evident ledger blocks.",
  "apps": "Open scoped third-party tools or custom BYOC apps installed in this project.",
  "channel-settings": "Update project status and customize which tabs appear in this project.",
};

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
  const [inboxTab, setInboxTab] = useState<"review" | "activity" | "alerts">("review");
  const search = useSearchParams();
  const { activeCompanyName, permissions } = useHierarchy();
  const canManage = permissions.administer || permissions.manageProjects.includes(project.id);
  const channels = project.channels.filter((channel) => channel.enabled &&
    (canManage || normalizeChannelSlug(channel.slug) !== "channel-settings")).sort((a, b) => a.order - b.order);
  const requested = normalizeChannelSlug(search.get("channel") || channels[0]?.slug);
  const selected = channels.find((channel) => normalizeChannelSlug(channel.slug) === requested);
  const scope = useMemo<HierarchyScope>(() => ({
    level: "project", companyId: project.companyId, workspaceId: project.workspaceId, projectId: project.id,
  }), [project.companyId, project.workspaceId, project.id]);
  const presence = useMultiplayerPresence({ scope, activeChannelId: selected?.slug ?? requested });
  const inboxPreview = useConsoleQuery<{ pending?: number }>(
    `/api/core/operations?${scopeParams(scope)}&rollup=false`,
    20_000,
  );
  const pendingCount = inboxPreview.data?.pending ?? 0;

  const builtInView = ["approvals", "activity", "apps", "channel-settings"].includes(requested);
  const hasChannel = (slug: string) => channels.some((channel) => normalizeChannelSlug(channel.slug) === slug);
  const contextText = selected?.type === "byoc_app"
    ? tabDescriptions.apps
    : tabDescriptions[requested];

  return (
    <div className="console-page console-stack">
      <header className="console-row">
        <div className="console-stack" style={{ gap: "0.35rem" }}>
          <div className="console-actions console-muted" style={{ fontSize: "0.88rem" }}>
            <Link href="/overview">{activeCompanyName || "Company"}</Link>
            <span aria-hidden>/</span>
            {workspace && <>
              <Link href={`/workspaces/${workspace.id}`}>{workspace.name}</Link>
              <span aria-hidden>/</span>
            </>}
            <span>{project.name}</span>
          </div>
          <div className="console-actions">
            <h1>{project.name}</h1>
            <span className="console-status" data-state={project.status === "active" ? "fulfilled" : undefined}>{project.status}</span>
            <span className="console-status" data-state={project.health === "healthy" ? "reserved" : project.health === "warning" ? "requested" : undefined}>
              {project.health}
            </span>
          </div>
          {project.description && <p className="console-muted">{project.description}</p>}
        </div>
        <div className="work-header-actions">
          <MultiplayerAvatarGroup collaborators={presence.collaborators} currentActorId={presence.currentActorId} />
          {(selected || builtInView) && (requested !== "channel-settings" || canManage) && (
            <StartingViewButton scope={scope} view={selected?.slug ?? requested} />
          )}
          <TeamHandoffs scope={scope} />
        </div>
      </header>

      <nav className="console-tabs" aria-label="Project channels">
        {channels.map((channel) => (
          <Link key={channel.id} href={`/projects/${project.id}?channel=${channel.slug}`} aria-current={selected?.id === channel.id ? "page" : undefined}>
            {channel.name}
          </Link>
        ))}
        {!hasChannel("approvals") && (
          <Link href={`/projects/${project.id}?channel=approvals`} aria-current={requested === "approvals" ? "page" : undefined}>
            Approvals{pendingCount > 0 ? ` (${pendingCount})` : ""}
          </Link>
        )}
        {!hasChannel("activity") && (
          <Link href={`/projects/${project.id}?channel=activity`} aria-current={requested === "activity" ? "page" : undefined}>
            Activity & Metrics
          </Link>
        )}
        {!hasChannel("apps") && (
          <Link href={`/projects/${project.id}?channel=apps`} aria-current={requested === "apps" ? "page" : undefined}>
            Apps
          </Link>
        )}
        {canManage && !hasChannel("channel-settings") && (
          <Link href={`/projects/${project.id}?channel=channel-settings`} aria-current={requested === "channel-settings" ? "page" : undefined}>
            Channel settings
          </Link>
        )}
      </nav>

      {contextText && (selected || builtInView) && (
        <p className="project-context-bar console-muted">{contextText}</p>
      )}

      <OccContentionBanner contention={presence.latestContention} onDismiss={presence.clearContention} />

      {requested === "channel-settings" && (canManage
        ? <><ScopeSettings scope={scope} entity={project} /><ChannelSettingsChannel project={project} /></>
        : <p className="console-panel">Project managers can configure channels and settings.</p>)}
      {selected && requested === "files" && <ScopeFiles scope={scope} />}
      {selected && requested === "resources-budget" && <ScopedResources scope={scope} />}
      {selected && requested === "team-access" && <ScopeData scope={scope} view="access" />}
      {selected && requested === "commitments-slas" && <ScopeCommitments scope={scope} />}
      {selected && requested === "agent-operations" && <>
        <WorkflowPanel scope={scope} />
        <ResourceGovernance scope={scope} mode="operations" />
      </>}
      {selected && requested === "mission-control" && (
        <ProjectMissionControl scope={scope} project={project} workspace={workspace} canManage={canManage} />
      )}
      {requested === "approvals" && (
        <div className="console-stack">
          <div className="console-row">
            <nav className="console-tabs" aria-label="Project approval views">
              <button type="button" className={inboxTab === "review" ? "console-tab-btn active" : "console-tab-btn"} onClick={() => setInboxTab("review")}>
                Needs review
              </button>
              <button type="button" className={inboxTab === "activity" ? "console-tab-btn active" : "console-tab-btn"} onClick={() => setInboxTab("activity")}>
                Updates
              </button>
              <button type="button" className={inboxTab === "alerts" ? "console-tab-btn active" : "console-tab-btn"} onClick={() => setInboxTab("alerts")}>
                Alerts
              </button>
            </nav>
            <Link href={`/inbox?${scopeParams(scope)}`}>Open company-wide Inbox</Link>
          </div>
          {inboxTab === "alerts"
            ? <InboxAlerts scope={scope} rollup={false} />
            : <ResourceGovernance key={`project-inbox:${inboxTab}`} scope={scope} mode="review" rollup={false} inboxFilter={inboxTab === "activity" ? "all" : "review"} />}
        </div>
      )}
      {requested === "activity" && <>
        <ScopeMetrics scope={scope} />
        <ScopeData scope={scope} view="activity" />
      </>}
      {(requested === "apps" || selected?.type === "byoc_app") && <ScopeApps scope={scope}
        focusId={search.get("app") ?? (typeof selected?.config?.installationId === "string" ? selected.config.installationId : undefined)} />}
      {!selected && !builtInView && <p className="console-panel">This channel is unavailable.</p>}
    </div>
  );
}
