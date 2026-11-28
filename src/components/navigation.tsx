import React from "react";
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
          subtitle: "Pending sign-offs & board adjudication",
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
          subtitle: "AI model, ontology, workflows & rules",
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
          subtitle: "5W1H+Which action protocol & BYOC",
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
          subtitle: "Concurrency telemetry & efficiency",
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
          label: "Applications",
          subtitle: "Installed 3rd-party & BYOC apps",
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
          subtitle: "CapBAC authority & role graph",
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
          subtitle: "Cryptographic proof & tamper evidence",
          icon: ICONS.activity,
          scope: "company",
        },
        {
          href: "/settings",
          label: "Company Settings",
          subtitle: "Tenant config & cryptographic keys",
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
                { href: "/settings?section=cryptographic", label: "Cryptographic Identity" },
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
          label: "Overview & Health",
          subtitle: "Scoped vitals & operational health",
          icon: ICONS.overview,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=projects`,
          label: "Projects",
          subtitle: "Operational mission spaces",
          icon: ICONS.projects,
          badge: projectsCount !== undefined ? String(projectsCount) : undefined,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=knowledge`,
          label: "Knowledge",
          subtitle: "Scoped ontology, rules & memory",
          icon: ICONS.knowledge,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=performance`,
          label: "Performance",
          subtitle: "Execution latency & efficiency",
          icon: ICONS.optimization,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=resources`,
          label: "Resources & Quotas",
          subtitle: "Carved-out capacity & allocations",
          icon: ICONS.analytics,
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
          label: "Applications",
          subtitle: "Workspace BYOC application packages",
          icon: ICONS.applications,
          badge: appsCount !== undefined ? String(appsCount) : undefined,
          scope: "workspace",
        },
      ],
    },
    {
      title: "WORKSPACE GOVERNANCE",
      scope: "workspace",
      items: [
        {
          href: `${baseHref}?tab=team`,
          label: "Team & CapBAC Roles",
          subtitle: "Workspace operators & role assignments",
          icon: ICONS.peopleAccess,
          scope: "workspace",
          requiredRoles: ["role:workspace:owner", "role:admin", "workspace_admin"],
          requiredActions: ["roles:manage", "workspace:admin"],
        },
        {
          href: `${baseHref}?tab=permissions`,
          label: "Permissions & Policies",
          subtitle: "Workspace CapBAC bindings & limits",
          icon: ICONS.security,
          scope: "workspace",
          requiredRoles: ["role:workspace:owner", "role:admin", "workspace_admin"],
          requiredActions: ["roles:manage", "workspace:admin"],
        },
        {
          href: `${baseHref}?tab=activity`,
          label: "Activity",
          subtitle: "Scoped ledger events & audit log",
          icon: ICONS.inbox,
          scope: "workspace",
        },
        {
          href: `${baseHref}?tab=settings`,
          label: "Workspace Settings",
          subtitle: "Metadata, quotas & domain config",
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
  projectSlug: string;
  projectName?: string;
  workspaceId?: string;
  installedApps?: string[];
  activeChannel?: string;
  channels?: ProjectChannelConfig[];
}): SidebarSection[] {
  const { projectSlug } = params;
  const baseHref = `/projects/${projectSlug}`;

  // If dynamic channels are supplied, render them dynamically
  if (params.channels && params.channels.length > 0) {
    const defaultInstalledApps = ["trading-terminal", "dispatch-map", "crm-pipeline"];
    const apps = params.installedApps && params.installedApps.length > 0 ? params.installedApps : defaultInstalledApps;

    const enabledChannels = params.channels
      .filter((c) => c.enabled !== false)
      .sort((a, b) => a.order - b.order);

    const disabledSlugs = new Set(
      params.channels.filter((c) => c.enabled === false).map((c) => c.slug.toLowerCase())
    );

    const primitiveItems: SidebarItem[] = [];
    const appItems: SidebarItem[] = [];
    const govItems: SidebarItem[] = [];

    // Track which apps were added via channels
    const addedAppSlugs = new Set<string>();

    for (const ch of enabledChannels) {
      const normSlug = normalizeChannelSlug(ch.slug);
      if (normSlug === "channel-settings") {
        govItems.push({
          href: `${baseHref}?channel=${ch.slug}`,
          label: ch.name || "channel-settings",
          subtitle: "Configure visible channels & apps",
          icon: ICONS.channelSettings,
          channelType: "governance",
          scope: "project",
          requiredRoles: ["role:project:lead", "role:workspace:owner", "role:admin", "role:executive:board_member", "admin", "owner"],
          requiredActions: ["project:settings", "project:admin"],
        });
      } else if (normSlug === "team-access") {
        govItems.push({
          href: `${baseHref}?channel=${ch.slug}`,
          label: ch.name || "team-access",
          subtitle: "Project CapBAC role bindings & limits",
          icon: ICONS.teamAccess,
          channelType: "governance",
          scope: "project",
          requiredRoles: ["role:project:lead", "role:workspace:owner", "role:admin", "role:executive:board_member", "admin", "owner"],
          requiredActions: ["project:team", "project:admin"],
        });
      } else if (
        ch.type === "byoc_app" ||
        ["trading-terminal", "dispatch-map", "crm-pipeline"].includes(ch.slug)
      ) {
        addedAppSlugs.add(ch.slug.toLowerCase());
        let icon = ICONS.channelHash;
        let subtitle = "Installed BYOC application";
        let reqRoles: string[] | undefined;
        let reqActions: string[] | undefined;

        if (ch.slug === "trading-terminal") {
          icon = ICONS.tradingTerminal;
          subtitle = "3rd-party market orderbook plugin";
          reqRoles = ["role:trader", "role:admin", "role:workspace:owner", "trader"];
          reqActions = ["apps:trading"];
        } else if (ch.slug === "dispatch-map") {
          icon = ICONS.dispatchMap;
          subtitle = "3rd-party telematic map plugin";
          reqRoles = ["role:logistics:dispatcher", "role:admin", "role:workspace:owner", "dispatcher"];
          reqActions = ["apps:logistics"];
        } else if (ch.slug === "crm-pipeline") {
          icon = ICONS.crmPipeline;
          subtitle = "3rd-party customer pipeline plugin";
          reqRoles = ["role:sales", "role:admin", "role:workspace:owner", "sales"];
          reqActions = ["apps:crm"];
        }

        appItems.push({
          href: `${baseHref}?channel=${ch.slug}`,
          label: ch.name || ch.slug,
          subtitle,
          icon,
          channelType: "byoc_app",
          scope: "project",
          requiredRoles: reqRoles,
          requiredActions: reqActions,
        });
      } else {
        // Standard primitive
        let subtitle = "Project channel";
        let badge: string | undefined;

        if (normSlug === "mission-control") {
          subtitle = "Live activity & OCC conflict alerts";
          badge = "Live";
        } else if (normSlug === "resources-budget") {
          subtitle = "Scoped capacity allocation & spend";
        } else if (normSlug === "agent-operations") {
          subtitle = "Active 5W1H capabilities & tasks";
        } else if (normSlug === "commitments-slas") {
          subtitle = "Bilateral contracts & Merkle proofs";
        } else if (normSlug === "files") {
          subtitle = "Project documents, code & artifacts";
        }

        primitiveItems.push({
          href: `${baseHref}?channel=${ch.slug}`,
          label: ch.name || ch.slug,
          subtitle,
          icon: ICONS.channelHash,
          badge,
          channelType: "standard_primitive",
          scope: "project",
        });
      }
    }

    // Include workspace installed apps that aren't explicitly disabled or already added
    for (const app of apps) {
      const appKey = app.toLowerCase();
      if (!disabledSlugs.has(appKey) && !addedAppSlugs.has(appKey)) {
        let icon = ICONS.channelHash;
        let subtitle = "Installed BYOC application";
        let reqRoles: string[] | undefined;
        let reqActions: string[] | undefined;

        if (appKey === "trading-terminal") {
          icon = ICONS.tradingTerminal;
          subtitle = "3rd-party market orderbook plugin";
          reqRoles = ["role:trader", "role:admin", "role:workspace:owner", "trader"];
          reqActions = ["apps:trading"];
        } else if (appKey === "dispatch-map") {
          icon = ICONS.dispatchMap;
          subtitle = "3rd-party telematic map plugin";
          reqRoles = ["role:logistics:dispatcher", "role:admin", "role:workspace:owner", "dispatcher"];
          reqActions = ["apps:logistics"];
        } else if (appKey === "crm-pipeline") {
          icon = ICONS.crmPipeline;
          subtitle = "3rd-party customer pipeline plugin";
          reqRoles = ["role:sales", "role:admin", "role:workspace:owner", "sales"];
          reqActions = ["apps:crm"];
        }

        appItems.push({
          href: `${baseHref}?channel=${appKey}`,
          label: appKey,
          subtitle,
          icon,
          channelType: "byoc_app",
          scope: "project",
          requiredRoles: reqRoles,
          requiredActions: reqActions,
        });
      }
    }

    const sections: SidebarSection[] = [];
    if (primitiveItems.length > 0) {
      sections.push({
        title: "STANDARD PRIMITIVES",
        scope: "project",
        items: primitiveItems,
      });
    }
    if (appItems.length > 0) {
      sections.push({
        title: "INSTALLED APPS",
        scope: "project",
        items: appItems,
      });
    }
    if (govItems.length > 0) {
      sections.push({
        title: "PROJECT GOVERNANCE",
        scope: "project",
        items: govItems,
      });
    }
    return sections;
  }

  const defaultInstalledApps = ["trading-terminal", "dispatch-map", "crm-pipeline"];
  const apps = params.installedApps && params.installedApps.length > 0 ? params.installedApps : defaultInstalledApps;

  const appItems: SidebarItem[] = [];
  if (apps.includes("trading-terminal")) {
    appItems.push({
      href: `${baseHref}?channel=trading-terminal`,
      label: "trading-terminal",
      subtitle: "3rd-party market orderbook plugin",
      icon: ICONS.tradingTerminal,
      channelType: "byoc_app",
      scope: "project",
      requiredRoles: ["role:trader", "role:admin", "role:workspace:owner", "trader"],
      requiredActions: ["apps:trading"],
    });
  }
  if (apps.includes("dispatch-map")) {
    appItems.push({
      href: `${baseHref}?channel=dispatch-map`,
      label: "dispatch-map",
      subtitle: "3rd-party telematic map plugin",
      icon: ICONS.dispatchMap,
      channelType: "byoc_app",
      scope: "project",
      requiredRoles: ["role:logistics:dispatcher", "role:admin", "role:workspace:owner", "dispatcher"],
      requiredActions: ["apps:logistics"],
    });
  }
  if (apps.includes("crm-pipeline")) {
    appItems.push({
      href: `${baseHref}?channel=crm-pipeline`,
      label: "crm-pipeline",
      subtitle: "3rd-party customer pipeline plugin",
      icon: ICONS.crmPipeline,
      channelType: "byoc_app",
      scope: "project",
      requiredRoles: ["role:sales", "role:admin", "role:workspace:owner", "sales"],
      requiredActions: ["apps:crm"],
    });
  }

  const sections: SidebarSection[] = [
    {
      title: "STANDARD PRIMITIVES",
      scope: "project",
      items: [
        {
          href: `${baseHref}?channel=mission-control`,
          label: "mission-control",
          subtitle: "Live activity & OCC conflict alerts",
          icon: ICONS.channelHash,
          badge: "Live",
          channelType: "standard_primitive",
          scope: "project",
        },
        {
          href: `${baseHref}?channel=resources-budget`,
          label: "resources-budget",
          subtitle: "Scoped capacity allocation & spend",
          icon: ICONS.channelHash,
          channelType: "standard_primitive",
          scope: "project",
        },
        {
          href: `${baseHref}?channel=agent-ops`,
          label: "agent-operations",
          subtitle: "Active 5W1H capabilities & tasks",
          icon: ICONS.channelHash,
          channelType: "standard_primitive",
          scope: "project",
        },
        {
          href: `${baseHref}?channel=commitments-slas`,
          label: "commitments-slas",
          subtitle: "Bilateral contracts & Merkle proofs",
          icon: ICONS.channelHash,
          channelType: "standard_primitive",
          scope: "project",
        },
      ],
    },
  ];

  if (appItems.length > 0) {
    sections.push({
      title: "INSTALLED APPS",
      scope: "project",
      items: appItems,
    });
  }

  sections.push({
    title: "PROJECT GOVERNANCE",
    scope: "project",
    items: [
      {
        href: `${baseHref}?channel=settings`,
        label: "channel-settings",
        subtitle: "Configure visible channels & apps",
        icon: ICONS.channelSettings,
        channelType: "governance",
        scope: "project",
        requiredRoles: ["role:project:lead", "role:workspace:owner", "role:admin", "role:executive:board_member", "admin", "owner"],
        requiredActions: ["project:settings", "project:admin"],
      },
      {
        href: `${baseHref}?channel=team`,
        label: "team-access",
        subtitle: "Project CapBAC role bindings & limits",
        icon: ICONS.teamAccess,
        channelType: "governance",
        scope: "project",
        requiredRoles: ["role:project:lead", "role:workspace:owner", "role:admin", "role:executive:board_member", "admin", "owner"],
        requiredActions: ["project:team", "project:admin"],
      },
    ],
  });

  return sections;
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
  if (pathname === "/" || pathname === "/overview") {
    return {
      label: "Dashboard",
      subtitle: "Vital signs, capacity health & governance",
      icon: ICONS.overview,
    };
  }

  if (pathname === "/operations" || pathname === "/inbox") {
    return {
      label: "Approvals",
      subtitle: "Board-level adjudication & HITL gates",
      icon: ICONS.operations,
    };
  }

  if (pathname === "/knowledge") {
    const tabMetadata: Record<string, { label: string; subtitle: string }> = {
      overview: { label: "Company Knowledge · Overview", subtitle: "World Model & operational knowledge vitals" },
      "business-objects": { label: "Company Knowledge · Business Objects", subtitle: "Typed object entities & live resource instances" },
      "knowledge-graph": { label: "Company Knowledge · Knowledge Graph", subtitle: "Entity relationship topology & action edges" },
      "institutional-memory": { label: "Company Knowledge · Institutional Memory", subtitle: "Curated directives, conventions & playbooks" },
      ontology: { label: "Company Knowledge · Ontology", subtitle: "Measurement units & domain schemas" },
      processes: { label: "Company Knowledge · Processes & Workflows", subtitle: "5W1H+Which action capabilities & OCC locks" },
      rules: { label: "Company Knowledge · Rules & Policies", subtitle: "BYOC business logic modules & guardrails" },
      sources: { label: "Company Knowledge · Knowledge Sources", subtitle: "Connected registries, ledger blocks & ingest streams" },
      review: { label: "Company Knowledge · Knowledge Review", subtitle: "Curation queue for pending directives" },
      grounding: { label: "Company Knowledge · AI Grounding", subtitle: "Base model specialization & LoRA context" },
    };
    const current = tab ? tabMetadata[tab] : null;
    return {
      label: current?.label || "Company Knowledge",
      subtitle: current?.subtitle || "AI model, ontology, workflows & rules",
      icon: ICONS.knowledge,
    };
  }

  if (pathname === "/files") {
    return {
      label: "Files",
      subtitle: "Document and asset repository",
      icon: ICONS.files,
    };
  }

  if (pathname === "/applications") {
    return {
      label: "Applications",
      subtitle: "Installed 3rd-party & BYOC apps",
      icon: ICONS.applications,
    };
  }

  if (pathname === "/chats") {
    return {
      label: "Chats",
      subtitle: "Agent & team messaging threads",
      icon: ICONS.chats,
    };
  }

  if (pathname === "/settings") {
    return {
      label: "Company Settings",
      subtitle: "Sovereign tenant config & cryptographic keypairs",
      icon: ICONS.settings,
    };
  }

  if (pathname === "/workspaces") {
    return {
      label: "Workspaces",
      subtitle: "Operational domains & business units",
      icon: ICONS.workspaces,
    };
  }

  if (pathname.startsWith("/workspaces/")) {
    return {
      label: "Workspaces",
      subtitle: "Scoped workspace operations",
      icon: ICONS.workspaces,
    };
  }

  if (pathname === "/capabilities") {
    return {
      label: "Capabilities",
      subtitle: "5W1H+Which action protocol & BYOC",
      icon: ICONS.capabilities,
    };
  }

  if (pathname === "/optimization") {
    return {
      label: "Intelligence & Optimization",
      subtitle: "Concurrency telemetry & efficiency",
      icon: ICONS.optimization,
    };
  }

  if (pathname === "/analytics") {
    return {
      label: "Resources & Billing",
      subtitle: "Treasury, capacity & conservation",
      icon: ICONS.wallet,
    };
  }

  if (pathname === "/security") {
    return {
      label: "Activity & Compliance",
      subtitle: "Immutable ledger explorer & Merkle compliance",
      icon: ICONS.activity,
    };
  }

  if (pathname === "/network") {
    return {
      label: "Company Network",
      subtitle: "Bilateral commitments & Valueflows",
      icon: ICONS.network,
    };
  }

  if (pathname === "/team") {
    return {
      label: "People & Agents",
      subtitle: "Human operators & autonomous agents",
      icon: ICONS.peopleAccess,
    };
  }

  if (pathname === "/people-access") {
    return {
      label: "Security & Permissions",
      subtitle: "CapBAC authority & role graph",
      icon: ICONS.security,
    };
  }

  if (pathname === "/projects" || pathname.startsWith("/projects")) {
    return {
      label: "Projects & Channels",
      subtitle: "Multiplayer mission control & channels",
      icon: ICONS.projects,
    };
  }

  if (pathname === "/integrations") {
    return {
      label: "Integrations & APIs",
      subtitle: "Telemetry connectors and webhooks",
      icon: ICONS.integrations,
    };
  }

  if (pathname === "/api-keys") {
    return {
      label: "API Keys",
      subtitle: "Sovereign credentials and access tokens",
      icon: ICONS.apiKeys,
    };
  }

  return {
    label: "Executive Dashboard",
    subtitle: "Enterprise vitals & operations",
    icon: ICONS.overview,
  };
}
