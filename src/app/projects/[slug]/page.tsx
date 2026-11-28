"use client";

import React, { use, useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useHierarchy } from "@/context/HierarchyContext";
import { normalizeChannelSlug } from "@/components/navigation";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import MissionControlChannel from "@/components/project/MissionControlChannel";
import ResourcesBudgetChannel from "@/components/project/ResourcesBudgetChannel";
import AgentOperationsChannel from "@/components/project/AgentOperationsChannel";
import CommitmentsSlasChannel from "@/components/project/CommitmentsSlasChannel";
import TeamAccessChannel from "@/components/project/TeamAccessChannel";
import ChannelSettingsChannel from "@/components/project/ChannelSettingsChannel";
import ByocAppChannel from "@/components/project/ByocAppChannel";
import UnifiedFilesExplorer from "@/components/files/UnifiedFilesExplorer";
import { useMultiplayerPresence } from "@/hooks/use-multiplayer-presence";
import { MultiplayerAvatarGroup, OccContentionBanner } from "@/components/multiplayer";

export default function ProjectMissionControlPage({ params }: { params: Promise<{ slug: string }> }) {
  const resolvedParams = use(params);
  const slug = resolvedParams.slug;
  const searchParams = useSearchParams();
  const rawChannel = searchParams?.get("channel") || "mission-control";
  const normalizedChannel = normalizeChannelSlug(rawChannel);

  const { projects, workspaces } = useHierarchy();

  const project =
    projects.find((p) => p.slug === slug || p.id === slug) ||
    projects[0] || {
      id: slug,
      workspaceId: "ws-fleet-ops",
      companyId: "company-atlas",
      name: "Freight Contract Settlement",
      slug,
      description: "Autonomous escrow settlements with verified bilateral SLAs",
      status: "active",
      health: "healthy",
      channels: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

  const parentWs = workspaces.find((w) => w.id === project.workspaceId);

  const presenceScope = useMemo<HierarchyScope>(
    () => ({
      level: "project",
      companyId: project.companyId || "company-atlas",
      workspaceId: project.workspaceId,
      projectId: project.id,
    }),
    [project.companyId, project.workspaceId, project.id]
  );

  const {
    collaborators,
    latestContention,
    clearContention,
    currentActorId,
  } = useMultiplayerPresence({
    scope: presenceScope,
    activeChannelId: normalizedChannel,
  });

  // Available project channels for tab switcher (default to standard 6 if empty)
  const displayChannels =
    project.channels && project.channels.length > 0
      ? project.channels.filter((c) => c.enabled !== false).sort((a, b) => a.order - b.order)
      : [
          { id: "ch-1", name: "Mission Control", slug: "mission-control" },
          { id: "ch-2", name: "Resources & Budget", slug: "resources-budget" },
          { id: "ch-3", name: "Agent Operations", slug: "agent-operations" },
          { id: "ch-4", name: "Commitments & SLAs", slug: "commitments-slas" },
          { id: "ch-files", name: "Files", slug: "files" },
          { id: "ch-5", name: "Team & Access", slug: "team-access" },
          { id: "ch-6", name: "Channel Settings", slug: "channel-settings" },
        ];

  return (
    <div style={{ maxWidth: "1200px", margin: "0 auto", paddingBottom: "40px" }}>
      {/* ── Top Project Header ── */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          marginBottom: "16px",
          gap: "16px",
          flexWrap: "wrap",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
            <span style={{ fontSize: "24px" }}>🎯</span>
            <h1 style={{ fontSize: "22px", fontWeight: 700, color: "var(--text-bright, #fff)", margin: 0 }}>
              {project.name}
            </h1>
            <span
              style={{
                fontSize: "10.5px",
                fontWeight: 700,
                textTransform: "uppercase",
                padding: "3px 8px",
                borderRadius: "12px",
                background: "rgba(16, 185, 129, 0.15)",
                color: "#10b981",
              }}
            >
              {project.health || "healthy"}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", color: "var(--text-dim, #71717a)" }}>
            <span>Workspace:</span>
            {parentWs ? (
              <Link
                href={`/workspaces/${parentWs.id}`}
                style={{ color: "var(--accent, #2596be)", textDecoration: "none", fontWeight: 550 }}
              >
                {parentWs.name}
              </Link>
            ) : (
              <span>{project.workspaceId}</span>
            )}
          </div>
        </div>

        {/* Multiplayer Presence & Active Channel Indicator */}
        <div style={{ display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap" }}>
          <MultiplayerAvatarGroup
            collaborators={collaborators}
            currentActorId={currentActorId}
          />
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              background: "rgba(255, 255, 255, 0.04)",
              border: "1px solid var(--border)",
              borderRadius: "6px",
              padding: "6px 12px",
            }}
          >
            <span style={{ color: "var(--text-dim)", fontSize: "13px" }}>Active Channel:</span>
            <span style={{ fontWeight: 600, color: "var(--accent, #2596be)", fontFamily: "monospace" }}>
              #{normalizedChannel}
            </span>
          </div>
        </div>
      </div>

      {/* ── Real-Time OCC Contention Alert Banner ── */}
      <OccContentionBanner
        contention={latestContention}
        onDismiss={clearContention}
      />

      {/* ── Discord-Style Channel Switcher Bar ── */}
      <div
        style={{
          display: "flex",
          gap: "6px",
          overflowX: "auto",
          paddingBottom: "8px",
          marginBottom: "20px",
          borderBottom: "1px solid var(--border)",
        }}
      >
        {displayChannels.map((c) => {
          const isSelected = normalizeChannelSlug(c.slug) === normalizedChannel;
          return (
            <Link
              key={c.id || c.slug}
              href={`/projects/${project.slug}?channel=${c.slug}`}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                padding: "6px 12px",
                borderRadius: "6px",
                fontSize: "13px",
                fontWeight: isSelected ? 650 : 500,
                textDecoration: "none",
                color: isSelected ? "var(--text-bright, #fff)" : "var(--text-secondary, #a1a1aa)",
                background: isSelected ? "rgba(37, 150, 190, 0.15)" : "transparent",
                border: isSelected ? "1px solid rgba(37, 150, 190, 0.35)" : "1px solid transparent",
                whiteSpace: "nowrap",
                transition: "all 0.15s ease",
              }}
            >
              <span style={{ opacity: isSelected ? 1 : 0.6 }}>#</span>
              <span>{c.name || c.slug}</span>
            </Link>
          );
        })}
      </div>

      {/* ── Channel Dynamic View ── */}
      {normalizedChannel === "mission-control" && (
        <MissionControlChannel project={project} workspace={parentWs} />
      )}

      {normalizedChannel === "resources-budget" && (
        <ResourcesBudgetChannel project={project} workspace={parentWs} />
      )}

      {normalizedChannel === "agent-operations" && (
        <AgentOperationsChannel project={project} workspace={parentWs} />
      )}

      {normalizedChannel === "commitments-slas" && (
        <CommitmentsSlasChannel project={project} workspace={parentWs} />
      )}

      {normalizedChannel === "files" && (
        <UnifiedFilesExplorer
          scopeLevel="project"
          companyId={project.companyId}
          workspaceId={project.workspaceId}
          projectId={project.id}
          compact
        />
      )}

      {normalizedChannel === "team-access" && (
        <TeamAccessChannel project={project} workspace={parentWs} />
      )}

      {normalizedChannel === "channel-settings" && (
        <ChannelSettingsChannel project={project} />
      )}

      {/* BYOC 3rd-party App Channels */}
      {(["trading-terminal", "dispatch-map", "crm-pipeline", "byoc-app"].includes(normalizedChannel) ||
        normalizedChannel.startsWith("app_") ||
        displayChannels.some(
          (c: any) =>
            normalizeChannelSlug(c.slug) === normalizedChannel &&
            (c.type === "byoc_app" || c.primitiveId === "byoc-app")
        )) && (
        <ByocAppChannel project={project} channelSlug={normalizedChannel} workspace={parentWs} />
      )}

      {/* Unknown Channel Fallback */}
      {![
        "mission-control",
        "resources-budget",
        "agent-operations",
        "commitments-slas",
        "files",
        "team-access",
        "channel-settings",
        "trading-terminal",
        "dispatch-map",
        "crm-pipeline",
        "byoc-app",
      ].includes(normalizedChannel) &&
        !normalizedChannel.startsWith("app_") &&
        !displayChannels.some(
          (c: any) =>
            normalizeChannelSlug(c.slug) === normalizedChannel &&
            (c.type === "byoc_app" || c.primitiveId === "byoc-app")
        ) && (
        <div
          style={{
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "30px",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "28px", marginBottom: "12px" }}>🔍</div>
          <h3 style={{ fontSize: "16px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: "0 0 8px" }}>
            Channel #{rawChannel} Not Found
          </h3>
          <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginBottom: "16px" }}>
            The requested channel is either disabled or does not exist for this project.
          </p>
          <Link
            href={`/projects/${project.slug}?channel=mission-control`}
            style={{
              padding: "8px 16px",
              background: "var(--accent, #2596be)",
              color: "#fff",
              borderRadius: "5px",
              textDecoration: "none",
              fontSize: "12.5px",
              fontWeight: 600,
            }}
          >
            Return to # mission-control
          </Link>
        </div>
      )}
    </div>
  );
}
