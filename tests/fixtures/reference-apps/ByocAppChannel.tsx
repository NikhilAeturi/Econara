"use client";

import React, { useMemo } from "react";
import type { Project, Workspace, HierarchyScope } from "@/lib/hierarchy/types";
import type { AppDefinition } from "@/lib/apps/types";
import { DEFAULT_REFERENCE_APPS } from "./definitions";
import AppPluginContainer from "./AppPluginContainer";

export interface ByocAppChannelProps {
  project: Project;
  channelSlug: string;
  workspace?: Workspace;
}

export default function ByocAppChannel({ project, channelSlug, workspace }: ByocAppChannelProps) {
  // Normalize channel slug to candidate app IDs
  const appId = useMemo(() => {
    switch (channelSlug) {
      case "trading-terminal":
        return "app_trading_terminal";
      case "dispatch-map":
        return "app_fleet_dispatch";
      case "crm-pipeline":
        return "app_crm_pipeline";
      default:
        return channelSlug.startsWith("app_") ? channelSlug : `app_${channelSlug}`;
    }
  }, [channelSlug]);

  // Hierarchical scope for this project channel slot
  const scope: HierarchyScope = useMemo(
    () => ({
      level: "project",
      companyId: project.companyId || workspace?.companyId || "company-atlas",
      workspaceId: project.workspaceId,
      projectId: project.id,
    }),
    [project, workspace]
  );

  // Retrieve app from reference definitions or synthesize matching definition
  const app: AppDefinition | undefined = useMemo(() => {
    if (DEFAULT_REFERENCE_APPS[appId]) {
      return DEFAULT_REFERENCE_APPS[appId];
    }
    return undefined;
  }, [appId]);

  if (!app) {
    return (
      <div
        style={{
          background: "var(--bg-card, #141414)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "20px",
        }}
      >
        <h3 style={{ fontSize: "16px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: "0 0 8px" }}>
          BYOC Channel #{channelSlug}
        </h3>
        <p style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
          Installed 3rd-party application module running inside project scope.
        </p>
      </div>
    );
  }

  return <AppPluginContainer app={app} scope={scope} />;
}
