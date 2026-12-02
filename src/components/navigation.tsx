import React from "react";
import type { HierarchyContextValue } from "@/context/HierarchyContext";
import { RoleGraph } from "@/lib/identity/role-graph";
import type { ProjectChannelConfig } from "@/lib/hierarchy/types";

export type HierarchyScopeLevel = "company" | "workspace" | "project";

export function normalizeChannelSlug(slug: string | null | undefined): string {
  if (!slug) return "mission-control";
  const s = slug.toLowerCase().trim();
  switch (s) {
    case "agent-operations":
    case "agent-ops":
      return "agent-operations";
    case "channel-settings":
    case "settings":
      return "channel-settings";
    case "team-access":
    case "team":
      return "team-access";
    case "mission-control":
      return "mission-control";
    case "resources-budget":
      return "resources-budget";
    case "commitments-slas":
      return "commitments-slas";
    case "files":
      return "files";
    case "approvals":
    case "inbox":
      return "approvals";
    case "activity":
    case "metrics":
    case "reporting":
      return "activity";
    default:
      return s;
  }
}

export interface SidebarSubItem {
  href: string;
  label: string;
  subtitle?: string;
  icon?: React.ReactNode;
  badge?: string;
  requiredRoles?: string[];
  requiredActions?: string[];
}

export interface SidebarSubGroup {
  title?: string;
  items: SidebarSubItem[];
}

export interface SidebarItem {
  href: string;
  label: string;
  subtitle?: string;
  icon: React.ReactNode;
  group?: string;
  badge?: string;
  activeKey?: string;
  target?: string;
  external?: boolean;
  requiredRoles?: string[];
  requiredActions?: string[];
  scope?: HierarchyScopeLevel;
  channelType?: "standard_primitive" | "byoc_app" | "governance";
  subGroups?: SidebarSubGroup[];
  subItems?: SidebarSubItem[];
}

export interface SidebarSection {
  title?: string;
  scope?: HierarchyScopeLevel;
  items: SidebarItem[];
}

export const ICONS = {
  // ── Primary Navigation Icons ──
  home: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
      <path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  ),
  ai: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
      <path d="M5 3v4" />
      <path d="M19 17v4" />
      <path d="M3 5h4" />
      <path d="M17 19h4" />
    </svg>
  ),
  control: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <line x1="4" y1="21" x2="4" y2="14" />
      <line x1="4" y1="10" x2="4" y2="3" />
      <line x1="12" y1="21" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12" y2="3" />
      <line x1="20" y1="21" x2="20" y2="16" />
      <line x1="20" y1="12" x2="20" y2="3" />
      <line x1="2" y1="14" x2="6" y2="14" />
      <line x1="10" y1="8" x2="14" y2="8" />
      <line x1="18" y1="16" x2="22" y2="16" />
    </svg>
  ),
  overview: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
    </svg>
  ),
  projects: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
      <line x1="13" y1="9" x2="18" y2="9" />
      <line x1="13" y1="13" x2="16" y2="13" />
    </svg>
  ),
  knowledge: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 4.5a3.5 3.5 0 0 0-3.5 3.5c0 .53.12 1.03.33 1.48A3.8 3.8 0 0 0 5 13a3.8 3.8 0 0 0 2 3.32A4 4 0 0 0 11 20v-1" />
      <path d="M12 4.5a3.5 3.5 0 0 1 3.5 3.5c0 .53-.12 1.03-.33 1.48A3.8 3.8 0 0 1 19 13a3.8 3.8 0 0 1-2 3.32A4 4 0 0 1 13 20v-1" />
      <path d="M12 3v17" />
      <circle cx="8.5" cy="9" r="0.9" fill="currentColor" />
      <circle cx="15.5" cy="9" r="0.9" fill="currentColor" />
      <circle cx="7" cy="14" r="0.9" fill="currentColor" />
      <circle cx="17" cy="14" r="0.9" fill="currentColor" />
    </svg>
  ),
  capabilities: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="8" width="7" height="7" rx="1.5" />
    </svg>
  ),
  operations: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m8.5 12 2.5 2.5 4.5-4.5" />
    </svg>
  ),
  optimization: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
      <path d="m4 13 5-5 4 4 7-7" />
      <polyline points="15 5 20 5 20 10" />
    </svg>
  ),
  network: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  ),
  peopleAccess: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  settings: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  ),
  dashboard: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
    </svg>
  ),
  workspaces: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </svg>
  ),
  analytics: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </svg>
  ),
  automations: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  ),
  inbox: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  ),
  team: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  integrations: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
  ),
  apiKeys: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="7.5" cy="15.5" r="4.5" />
      <path d="m21 3-9.5 9.5" />
      <path d="m15.5 7.5 3 3" />
    </svg>
  ),
  security: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  ),
  docs: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z" />
      <path d="M6 6h10" />
      <path d="M6 10h10" />
    </svg>
  ),
  // Discord & BYOC specific icons
  channelHash: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="4" y1="9" x2="20" y2="9" />
      <line x1="4" y1="15" x2="20" y2="15" />
      <line x1="10" y1="3" x2="8" y2="21" />
      <line x1="16" y1="3" x2="14" y2="21" />
    </svg>
  ),
  tradingTerminal: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  ),
  dispatchMap: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" />
      <line x1="8" y1="2" x2="8" y2="18" />
      <line x1="16" y1="6" x2="16" y2="22" />
    </svg>
  ),
  crmPipeline: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </svg>
  ),
  channelSettings: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  ),
  files: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
      <polyline points="10 9 9 9 8 9" />
    </svg>
  ),
  applications: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="7.5" cy="7.5" r="3" />
      <circle cx="16.5" cy="7.5" r="3" />
      <circle cx="7.5" cy="16.5" r="3" />
      <circle cx="16.5" cy="16.5" r="3" />
    </svg>
  ),
  wallet: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
      <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
    </svg>
  ),
  activity: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m7 14 3-3 3 3 4-4" />
    </svg>
  ),
  chats: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  ),
  teamAccess: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  myWork: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m3 17 2 2 4-4" />
      <path d="m3 7 2 2 4-4" />
      <path d="M13 6h8" />
      <path d="M13 12h8" />
      <path d="M13 18h8" />
    </svg>
  ),
  commitments: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m11 17 2 2a1 1 0 1 0 3-3" />
      <path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4" />
      <path d="m21 3 1 11h-2" />
      <path d="M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3" />
      <path d="M3 4h8" />
    </svg>
  ),
  retention: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="12" cy="5" rx="9" ry="3" />
      <path d="M3 5v14a9 3 0 0 0 18 0V5" />
      <path d="M3 12a9 3 0 0 0 18 0" />
    </svg>
  ),
};

// ── 1. Company Scope Navigation ──
export function getCompanySections(params?: { pendingCount?: number }): SidebarSection[] {
  const pendingCount = params?.pendingCount ?? 0;
  return [
    {
      title: "OVERVIEW",
      scope: "company",
      items: [
        {
          href: "/overview",
          label: "Dashboard",
          subtitle: "Vital signs & operational health",
          icon: ICONS.overview,
          scope: "company",
        },
        {
          href: "/operations",
          label: "Approvals",
          subtitle: "Decisions waiting for review",
          icon: ICONS.operations,
          badge: pendingCount > 0 ? String(pendingCount) : undefined,
          scope: "company",
          requiredRoles: [
            "role:executive:board_member",
            "role:finance:treasury_director",
            "board_member",
            "finance_director",
            "admin",
          ],
          requiredActions: ["governance:adjudicate", "governance:approve", "operations:*"],
        },
      ],
    },
    {
      title: "COMPANY",
      scope: "company",
      items: [
        {
          href: "/workspaces",
          label: "Workspaces",
          subtitle: "Business units & operational domains",
          icon: ICONS.workspaces,
          scope: "company",
        },
        {
          href: "/knowledge",
          label: "Company Knowledge",
          subtitle: "Company records, workflows and policies",
          icon: ICONS.knowledge,
          scope: "company",
          subGroups: [
            {
              title: "Knowledge",
              items: [
                { href: "/knowledge?tab=overview", label: "Overview" },
                { href: "/knowledge?tab=business-objects", label: "Business Objects" },
                { href: "/knowledge?tab=knowledge-graph", label: "Knowledge Graph" },
                { href: "/knowledge?tab=institutional-memory", label: "Institutional Memory" },
              ],
            },
            {
              title: "Structure",
              items: [
                { href: "/knowledge?tab=ontology", label: "Ontology" },
                { href: "/knowledge?tab=processes", label: "Processes & Workflows" },
                { href: "/knowledge?tab=rules", label: "Rules & Policies" },
              ],
            },
            {
              title: "Knowledge Management",
              items: [
                { href: "/knowledge?tab=sources", label: "Knowledge Sources" },
                { href: "/knowledge?tab=review", label: "Knowledge Review" },
                { href: "/knowledge?tab=grounding", label: "AI Grounding" },
              ],
            },
          ],
        },
        {
          href: "/team",
          label: "People & Agents",
          subtitle: "Human operators & autonomous agents",
          icon: ICONS.peopleAccess,
          scope: "company",
          subItems: [
            { href: "/team?tab=people", label: "People" },
            { href: "/team?tab=agents", label: "AI Agents" },
            { href: "/team?tab=teams", label: "Teams" },
          ],
        },
        {
          href: "/capabilities",
          label: "Capabilities",
          subtitle: "Available actions and who can use them",
          icon: ICONS.capabilities,
          scope: "company",
          requiredRoles: ["role:developer", "role:executive:board_member", "role:identity:admin", "admin", "developer"],
          requiredActions: ["capabilities:read", "capabilities:manage"],
          subItems: [
            { href: "/capabilities?tab=registry", label: "Capability Registry" },
            { href: "/capabilities?tab=actions", label: "Business Actions" },
          ],
        },
        {
          href: "/optimization",
          label: "Intelligence & Optimization",
          subtitle: "Work progress and delays",
          icon: ICONS.optimization,
          scope: "company",
          subItems: [
            { href: "/optimization?tab=overview", label: "Overview" },
            { href: "/optimization?tab=objectives", label: "Objectives" },
            { href: "/optimization?tab=recommendations", label: "Recommendations" },
          ],
        },
      ],
    },
    {
      title: "INFRASTRUCTURE",
      scope: "company",
      items: [
        {
          href: "/files",
          label: "Files",
          subtitle: "Document and asset repository",
          icon: ICONS.files,
          scope: "company",
          subItems: [
            { href: "/files?tab=all", label: "All Files" },
            { href: "/files?tab=recent", label: "Recent" },
            { href: "/files?tab=shared", label: "Shared with Me" },
            { href: "/files?tab=repositories", label: "Repositories" },
            { href: "/files?tab=sources", label: "Connected Sources" },
            { href: "/files?tab=trash", label: "Trash" },
          ],
        },
        {
          href: "/applications",
          label: "Apps",
          subtitle: "Apps available to your team",
          icon: ICONS.applications,
          scope: "company",
        },
        {
          href: "/analytics",
          label: "Resources & Billing",
          subtitle: "Treasury, capacity & conservation",
          icon: ICONS.wallet,
          scope: "company",
        },
      ],
    },
    {
      title: "GOVERNANCE",
      scope: "company",
      items: [
        {
          href: "/people-access",
          label: "Security & Permissions",
          subtitle: "People, roles and permissions",
          icon: ICONS.security,
          scope: "company",
          requiredRoles: ["role:executive:board_member", "role:identity:admin", "admin"],
          requiredActions: ["identity:admin", "capbac:manage"],
          subItems: [
            { href: "/people-access?tab=roles", label: "Roles" },
            { href: "/people-access?tab=permissions", label: "Permissions" },
            { href: "/people-access?tab=policies", label: "Approval Policies" },
          ],
        },
        {
          href: "/security",
          label: "Activity & Compliance",
          subtitle: "Verify the history of a change",
          icon: ICONS.activity,
          scope: "company",
        },
        {
          href: "/settings",
          label: "Company Settings",
          subtitle: "Company settings and access keys",
          icon: ICONS.settings,
          scope: "company",
          requiredRoles: ["role:executive:board_member", "role:identity:admin", "admin"],
          requiredActions: ["identity:admin", "capbac:manage"],
          subGroups: [
            {
              title: "Organization",
              items: [
                { href: "/settings?section=legal", label: "Legal Entity & Profile" },
                { href: "/settings?section=regulatory", label: "Regulatory Identifiers" },
                { href: "/settings?section=certificates", label: "Certificates & Compliance" },
              ],
            },
            {
              title: "Platform",
              items: [
                { href: "/settings?section=billing", label: "Billing & Capacity" },
                { href: "/settings?section=cryptographic", label: "Signing keys" },
                { href: "/settings?section=appearance", label: "Appearance & Theme" },
              ],
            },
          ],
        },
      ],
    },
    {
      title: "NETWORK",
      scope: "company",
      items: [
        {
          href: "/network",
          label: "Company Network",
          subtitle: "Bilateral commitments & Valueflows",
          icon: ICONS.network,
          scope: "company",
        },
      ],
    },
  ];
}

// ── 2. Workspace Scope Navigation ──
export function getWorkspaceSections(params: {
  workspaceId: string;
  workspaceName?: string;
  projectsCount?: number;
  appsCount?: number;
}): SidebarSection[] {
  const { workspaceId, projectsCount, appsCount } = params;
  const baseHref = `/workspaces/${workspaceId}`;

  return [
    {
      title: "WORKSPACE",
      scope: "workspace",
      items: [
        {
          href: baseHref,
          label: "Overview",
          subtitle: "Recent changes and work needing attention",
          icon: ICONS.overview,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=projects`,
          label: "Projects",
          subtitle: "Projects in this workspace",
          icon: ICONS.projects,
          badge: projectsCount !== undefined ? String(projectsCount) : undefined,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=approvals`,
          label: "Approvals",
          subtitle: "Pending reviews and capacity decisions",
          icon: ICONS.inbox,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=workflows`,
          label: "Workflows",
          icon: ICONS.automations,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=resources`,
          label: "Resources",
          subtitle: "Resources assigned to this workspace",
          icon: ICONS.analytics,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=commitments`,
          label: "Commitments",
          icon: ICONS.channelHash,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=files`,
          label: "Files",
          subtitle: "Workspace documents & assets",
          icon: ICONS.files,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=apps`,
          label: "Apps",
          subtitle: "Apps installed in this workspace",
          icon: ICONS.applications,
          badge: appsCount !== undefined ? String(appsCount) : undefined,
          scope: "workspace",
        },
      ],
    },
    {
      title: "WORKSPACE SETTINGS",
      scope: "workspace",
      items: [
        {
          href: `${baseHref}?tab=team`,
          label: "People & access",
          subtitle: "Team members and their roles",
          icon: ICONS.peopleAccess,
          scope: "workspace",
          requiredRoles: ["role:workspace:owner", "role:admin", "workspace_admin"],
          requiredActions: ["roles:manage", "workspace:admin"],
        },
        {
          href: `${baseHref}?tab=activity`,
          label: "Activity",
          subtitle: "Changes made in this workspace",
          icon: ICONS.inbox,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=settings`,
          label: "Settings",
          subtitle: "Workspace details and limits",
          icon: ICONS.settings,
          scope: "workspace",
          requiredRoles: ["role:workspace:owner", "role:admin", "workspace_admin"],
          requiredActions: ["workspace:settings", "workspace:admin"],
        },
      ],
    },
  ];
}

// ── 3. Project Scope Discord Channels Navigation ──
export function getProjectSections(params: {
  projectId: string;
  channels: readonly ProjectChannelConfig[];
  canManage: boolean;
  includeDefaults?: boolean;
}): SidebarSection[] {
  const baseHref = `/projects/${encodeURIComponent(params.projectId)}`;
  const sections: SidebarSection[] = [
    { title: "PROJECT TOOLS", scope: "project", items: [] },
    { title: "INSTALLED APPS", scope: "project", items: [] },
    { title: "PROJECT SETTINGS", scope: "project", items: [] },
  ];
  const enabled = params.channels.filter((channel) => channel.enabled)
    .sort((a, b) => a.order - b.order);

  for (const channel of enabled) {
    const slug = normalizeChannelSlug(channel.slug);
    const app = channel.type === "byoc_app";
    const settings = !app && slug === "channel-settings";
    if (settings && !params.canManage) continue;
    const governance = settings || (!app && slug === "team-access");
    const section = app ? sections[1] : governance ? sections[2] : sections[0];
    section.items.push({
      href: `${baseHref}?channel=${encodeURIComponent(channel.slug)}`,
      label: channel.name,
      icon: settings ? ICONS.channelSettings : governance ? ICONS.teamAccess : ICONS.channelHash,
      channelType: app ? "byoc_app" : governance ? "governance" : "standard_primitive",
      scope: "project",
    });
  }

  if (params.includeDefaults) {
    const hasEnabled = (target: string) =>
      enabled.some((channel) => normalizeChannelSlug(channel.slug) === target);
    if (!hasEnabled("approvals")) {
      sections[0].items.push({
        href: `${baseHref}?channel=approvals`,
        label: "Approvals",
        icon: ICONS.inbox,
        channelType: "standard_primitive",
        scope: "project",
      });
    }
    if (!hasEnabled("activity")) {
      sections[0].items.push({
        href: `${baseHref}?channel=activity`,
        label: "Activity & Metrics",
        icon: ICONS.activity,
        channelType: "standard_primitive",
        scope: "project",
      });
    }
    if (!enabled.some((channel) => channel.slug === "apps")) {
      sections[1].items.unshift({
        href: `${baseHref}?channel=apps`,
        label: "Apps",
        icon: ICONS.applications,
        channelType: "byoc_app",
        scope: "project",
      });
    }
    if (params.canManage && !hasEnabled("channel-settings")) {
      sections[2].items.push({
        href: `${baseHref}?channel=channel-settings`,
        label: "Channel settings",
        icon: ICONS.channelSettings,
        channelType: "governance",
        scope: "project",
      });
    }
  }

  return sections.filter(({ items }) => items.length > 0);
}

// ── Backward Compatible Global Sections ──
export function getGlobalSections(pendingCount: number = 0): SidebarSection[] {
  return getCompanySections({ pendingCount });
}

// Helper: CapBAC item check
function isCapBACAuthorized(
  item: { requiredRoles?: string[]; requiredActions?: string[] },
  actorRoles: string[],
  actorId?: string,
  token?: any
): boolean {
  if (!item.requiredRoles && !item.requiredActions) {
    return true;
  }
  if (actorRoles.includes("*")) {
    return true;
  }

  // Token action pattern matching
  if (token && item.requiredActions && item.requiredActions.length > 0) {
    const now = Date.now();
    const subjectValid = !token.subjectActorId || (actorId && token.subjectActorId === actorId);
    const validFromOk = !token.validFrom || new Date(token.validFrom).getTime() <= now;
    const validUntilOk = !token.validUntil || new Date(token.validUntil).getTime() > now;

    if (subjectValid && validFromOk && validUntilOk) {
      const actionPattern = token.actionPattern || "";
      for (const requiredAction of item.requiredActions) {
        if (RoleGraph.matchesAction(actionPattern, requiredAction)) {
          return true;
        }
      }
    }
  }

  // Role-based matching
  if (item.requiredRoles && item.requiredRoles.length > 0) {
    for (const reqRole of item.requiredRoles) {
      if (actorRoles.includes(reqRole)) {
        return true;
      }
      for (const actorRole of actorRoles) {
        if (actorRole === "*" || actorRole === reqRole) {
          return true;
        }
        if (actorRole.endsWith(":*")) {
          const prefix = actorRole.slice(0, -2);
          if (reqRole === prefix || reqRole.startsWith(`${prefix}:`)) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

// ── 4. CapBAC Pure Navigation Filtering ──
export function filterNavSectionsByCapBAC(
  sections: SidebarSection[],
  actor: { roles?: string[]; id?: string } | null,
  token?: any
): SidebarSection[] {
  const actorRoles = actor?.roles || [];

  return sections
    .map((section) => {
      const filteredItems = section.items
        .filter((item) => isCapBACAuthorized(item, actorRoles, actor?.id, token))
        .map((item) => {
          let filteredSubGroups = item.subGroups;
          let filteredSubItems = item.subItems;

          if (item.subGroups) {
            filteredSubGroups = item.subGroups
              .map((group) => ({
                ...group,
                items: group.items.filter((sub) => isCapBACAuthorized(sub, actorRoles, actor?.id, token)),
              }))
              .filter((group) => group.items.length > 0);
          }

          if (item.subItems) {
            filteredSubItems = item.subItems.filter((sub) => isCapBACAuthorized(sub, actorRoles, actor?.id, token));
          }

          return {
            ...item,
            subGroups: filteredSubGroups,
            subItems: filteredSubItems,
          };
        });

      return {
        ...section,
        items: filteredItems,
      };
    })
    .filter((section) => section.items.length > 0); // Prune empty sections completely
}

// ── Route Metadata ──
export function getRouteMetadata(
  pathname: string,
  tab?: string | null
): { label: string; subtitle?: string; icon: React.ReactNode } {
  if (pathname.startsWith("/workspaces/")) return { label: "Workspaces", icon: ICONS.workspaces };
  if (pathname.startsWith("/projects/")) return { label: "Projects & Channels", icon: ICONS.projects };
  if (pathname === "/my-work") return { label: "My work", icon: ICONS.myWork };
  const pages = companyPages({ administer: true, viewCompany: true, manageCompany: true, manageProjects: [], manageWorkspaces: [] }, true);
  const path = pathname === "/" ? "/overview" : pathname === "/team" ? "/people-access" : pathname;
  const item = pages.flatMap(section => section.items).find(page => page.href === path);
  return item ? { label: item.label, icon: item.icon } :
    { label: path === "/chats" ? "AI Chats" : "Econara", icon: ICONS.overview };
}

export function companyPages(permissions: HierarchyContextValue["permissions"], operator: boolean, reviewCount = 0): SidebarSection[] {
  return [
      { title: "Home", items: [
        { href: "/overview", label: "Overview", icon: ICONS.overview },
        { href: "/inbox", label: "Inbox", icon: ICONS.inbox, badge: reviewCount ? String(reviewCount) : undefined },
        { href: "/applications", label: "Apps", icon: ICONS.applications },
      ] },
      { title: "Company", items: [
        ...(permissions.viewCompany ? [{ href: "/analytics", label: "Resources", icon: ICONS.analytics }] : []),
        { href: "/operations", label: "Operations", icon: ICONS.operations },
        ...(permissions.viewCompany ? [{ href: "/commitments", label: "Commitments", icon: ICONS.commitments }] : []),
        { href: "/workspaces", label: "Workspaces", icon: ICONS.workspaces },
        { href: "/projects", label: "Projects", icon: ICONS.projects },
        ...(permissions.viewCompany ? [{ href: "/files", label: "Files", icon: ICONS.files }] : []),
        ...(permissions.viewCompany ? [{ href: "/optimization", label: "Reporting", icon: ICONS.optimization }] : []),
      ] },
      { title: "Governance", items: [
        ...(permissions.administer ? [
          { href: "/people-access", label: "People & access", icon: ICONS.peopleAccess },
        ] : []),
        ...(permissions.administer || permissions.manageWorkspaces.length > 0 || permissions.manageProjects.length > 0 ? [
          { href: "/security", label: "Audit ledger", icon: ICONS.security },
        ] : []),
        ...(permissions.administer ? [{ href: "/retention", label: "Data retention", icon: ICONS.retention }] : []),
        { href: "/settings", label: "Settings", icon: ICONS.settings },
      ] },
      { title: "AI", items: [
        { href: "/chats", label: "AI Chats", icon: ICONS.chats },
        { href: "/automations", label: "Workflows", icon: ICONS.automations },
      ] },
      { title: "Platform", items: [
        ...(operator ? [{ href: "/integrations", label: "Integrations", icon: ICONS.integrations }] : []),
        { href: "/capabilities", label: "Built-in actions", icon: ICONS.capabilities },
        ...(operator ? [
          { href: "/network", label: "Company network", icon: ICONS.network },
          { href: "/onboarding", label: "Create company", icon: ICONS.workspaces },
          { href: "/knowledge", label: "Ontology & Knowledge", icon: ICONS.knowledge },
        ] : []),
      ] },
    ].filter(({ items }) => items.length > 0);
}
