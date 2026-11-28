"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Workspace, Project, ProjectChannelConfig, HierarchyScopeLevel } from "@/lib/hierarchy/types";

export interface HierarchyContextValue {
  scope: HierarchyScopeLevel;
  activeCompanyId: string;
  activeCompanyName: string;
  activeWorkspaceId: string | null;
  activeProjectSlug: string | null;
  activeChannel: string | null;
  workspaces: Workspace[];
  projects: Project[];
  setCompany: (companyId: string) => void;
  setWorkspace: (workspaceId: string) => void;
  setProject: (projectSlug: string) => void;
  setChannel: (channelSlug: string) => void;
  updateProjectChannels: (projectIdOrSlug: string, channels: ProjectChannelConfig[]) => Promise<Project>;
  refreshHierarchy: () => Promise<void>;
}

// Authentic pre-seeded initial hierarchy mirroring runtimeService
const INITIAL_WORKSPACES: Workspace[] = [
  {
    id: "ws-fleet-ops",
    companyId: "company-atlas",
    name: "Autonomous Fleet Operations",
    slug: "fleet-ops",
    description: "Global fleet routing, telematics tracking, and contract settlements",
    status: "active",
    installedApps: ["trading-terminal", "dispatch-map", "crm-pipeline"],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "ws-emea-ops",
    companyId: "company-atlas",
    name: "EMEA Regional Operations",
    slug: "emea-ops",
    description: "Maritime logistics and autonomous dispatch for EMEA",
    status: "active",
    installedApps: ["dispatch-map", "trading-terminal"],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "ws-carbon-intel",
    companyId: "company-atlas",
    name: "Carbon Intelligence Division",
    slug: "carbon-intel",
    description: "Real-time carbon emissions telemetry and EU ETS quota management",
    status: "active",
    installedApps: ["dispatch-map"],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

const INITIAL_PROJECTS: Project[] = [
  {
    id: "proj-contract-settlement",
    workspaceId: "ws-fleet-ops",
    companyId: "company-atlas",
    name: "Q1 Freight Contract Settlement",
    slug: "contract-settlement",
    description: "Autonomous escrow settlements with verified bilateral SLAs",
    status: "active",
    health: "healthy",
    channels: [
      { id: "ch-1", name: "Mission Control", type: "standard_primitive", slug: "mission-control", enabled: true, order: 0 },
      { id: "ch-2", name: "Resources & Budget", type: "standard_primitive", slug: "resources-budget", enabled: true, order: 1 },
      { id: "ch-3", name: "Agent Operations", type: "standard_primitive", slug: "agent-operations", enabled: true, order: 2 },
      { id: "ch-4", name: "Commitments & SLAs", type: "standard_primitive", slug: "commitments-slas", enabled: true, order: 3 },
      { id: "ch-5", name: "Team & Access", type: "standard_primitive", slug: "team-access", enabled: true, order: 4 },
      { id: "ch-6", name: "Channel Settings", type: "standard_primitive", slug: "channel-settings", enabled: true, order: 5 },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "proj-route-eu",
    workspaceId: "ws-emea-ops",
    companyId: "company-atlas",
    name: "Asia-EU Route Optimization",
    slug: "route-eu",
    description: "Dynamic fuel-efficient routing through Suez and Cape routes",
    status: "active",
    health: "healthy",
    channels: [
      { id: "ch-1", name: "Mission Control", type: "standard_primitive", slug: "mission-control", enabled: true, order: 0 },
      { id: "ch-2", name: "Resources & Budget", type: "standard_primitive", slug: "resources-budget", enabled: true, order: 1 },
      { id: "ch-3", name: "Agent Operations", type: "standard_primitive", slug: "agent-operations", enabled: true, order: 2 },
      { id: "ch-4", name: "Commitments & SLAs", type: "standard_primitive", slug: "commitments-slas", enabled: true, order: 3 },
      { id: "ch-5", name: "Team & Access", type: "standard_primitive", slug: "team-access", enabled: true, order: 4 },
      { id: "ch-6", name: "Channel Settings", type: "standard_primitive", slug: "channel-settings", enabled: true, order: 5 },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

// Initial state helpers to ensure SSR hydration matches initial route
function parseInitialWorkspaceId(path: string, initialProjects: Project[]): string | null {
  if (path.startsWith("/workspaces/") && path !== "/workspaces" && path !== "/workspaces/") {
    const parts = path.split("/").filter(Boolean);
    return parts[1] || "ws-fleet-ops";
  }
  if (path.startsWith("/projects/") && path !== "/projects" && path !== "/projects/") {
    const parts = path.split("/").filter(Boolean);
    const slug = parts[1];
    if (slug) {
      const proj = initialProjects.find((p) => p.slug === slug || p.id === slug);
      if (proj && proj.workspaceId) {
        return proj.workspaceId;
      }
    }
  }
  return "ws-fleet-ops";
}

function parseInitialProjectSlug(path: string): string | null {
  if (path.startsWith("/projects/") && path !== "/projects" && path !== "/projects/") {
    const parts = path.split("/").filter(Boolean);
    return parts[1] || "contract-settlement";
  }
  return "contract-settlement";
}

function parseInitialChannel(searchParams: { get: (name: string) => string | null } | null): string | null {
  return searchParams?.get("channel") || "mission-control";
}

const HierarchyContext = createContext<HierarchyContextValue | undefined>(undefined);

export function HierarchyProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();

  const [activeCompanyId, setActiveCompanyId] = useState<string>("company-atlas");
  const [activeCompanyName, setActiveCompanyName] = useState<string>("Atlas Autonomous Enterprise");
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(() =>
    parseInitialWorkspaceId(pathname, INITIAL_PROJECTS)
  );
  const [activeProjectSlug, setActiveProjectSlug] = useState<string | null>(() =>
    parseInitialProjectSlug(pathname)
  );
  const [activeChannel, setActiveChannel] = useState<string | null>(() =>
    parseInitialChannel(searchParams)
  );
  const [workspaces, setWorkspaces] = useState<Workspace[]>(INITIAL_WORKSPACES);
  const [projects, setProjects] = useState<Project[]>(INITIAL_PROJECTS);

  // Derive scope level from current pathname
  const computeScopeFromPath = (path: string): HierarchyScopeLevel => {
    if (path.startsWith("/projects/") && path !== "/projects" && path !== "/projects/") {
      return "project";
    }
    if (path.startsWith("/workspaces/") && path !== "/workspaces" && path !== "/workspaces/") {
      return "workspace";
    }
    return "company";
  };

  const [scope, setScope] = useState<HierarchyScopeLevel>(() => computeScopeFromPath(pathname));

  // Refresh hierarchy from API
  const refreshHierarchy = useCallback(async () => {
    try {
      const res = await fetch("/api/runtime?section=hierarchy");
      if (res.ok) {
        const data = await res.json();
        if (data.workspaces && Array.isArray(data.workspaces)) {
          setWorkspaces(data.workspaces);
        }
        if (data.projects && Array.isArray(data.projects)) {
          setProjects(data.projects);
        }
      }
    } catch {
      // Fallback to initial pre-seeded values
    }
  }, []);

  useEffect(() => {
    refreshHierarchy();
  }, [refreshHierarchy]);

  // Synchronize route pathname & search params with hierarchy state
  useEffect(() => {
    const currentScope = computeScopeFromPath(pathname);
    setScope(currentScope);

    if (currentScope === "project") {
      const parts = pathname.split("/").filter(Boolean);
      const slug = parts[1];
      if (slug) {
        setActiveProjectSlug(slug);
        // Find project and resolve parent workspace
        const proj = projects.find((p) => p.slug === slug || p.id === slug);
        if (proj && proj.workspaceId) {
          setActiveWorkspaceId(proj.workspaceId);
        }
      }
      const channelParam = searchParams?.get("channel");
      setActiveChannel(channelParam || "mission-control");
    } else if (currentScope === "workspace") {
      const parts = pathname.split("/").filter(Boolean);
      const wsId = parts[1];
      if (wsId) {
        setActiveWorkspaceId(wsId);
      }
    }
  }, [pathname, searchParams, projects]);

  const handleSetCompany = useCallback(
    (companyId: string) => {
      setActiveCompanyId(companyId);
      setActiveCompanyName(companyId === "company-atlas" ? "Atlas Autonomous Enterprise" : companyId);
      router.push("/overview");
    },
    [router]
  );

  const handleSetWorkspace = useCallback(
    (workspaceId: string) => {
      setActiveWorkspaceId(workspaceId);
      router.push(`/workspaces/${workspaceId}`);
    },
    [router]
  );

  const handleSetProject = useCallback(
    (projectSlug: string) => {
      setActiveProjectSlug(projectSlug);
      // Resolve workspace ID for this project
      const proj = projects.find((p) => p.slug === projectSlug || p.id === projectSlug);
      if (proj && proj.workspaceId) {
        setActiveWorkspaceId(proj.workspaceId);
      }
      router.push(`/projects/${projectSlug}`);
    },
    [router, projects]
  );

  const handleSetChannel = useCallback(
    (channelSlug: string) => {
      setActiveChannel(channelSlug);
      if (activeProjectSlug) {
        router.push(`/projects/${activeProjectSlug}?channel=${channelSlug}`);
      }
    },
    [router, activeProjectSlug]
  );

  const handleUpdateProjectChannels = useCallback(
    async (projectIdOrSlug: string, channels: ProjectChannelConfig[]): Promise<Project> => {
      let targetProject: Project | undefined;
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id === projectIdOrSlug || p.slug === projectIdOrSlug) {
            const updated: Project = {
              ...p,
              channels,
              updatedAt: new Date().toISOString(),
            };
            targetProject = updated;
            return updated;
          }
          return p;
        })
      );

      try {
        const res = await fetch(`/api/hierarchy/projects/${projectIdOrSlug}/channels`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channels }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.project) {
            setProjects((prev) =>
              prev.map((p) => (p.id === data.project.id ? data.project : p))
            );
            return data.project;
          }
        }
      } catch (err) {
        console.error("Failed to persist project channels to API:", err);
      }

      if (targetProject) return targetProject;
      throw new Error(`Project '${projectIdOrSlug}' not found in hierarchy context`);
    },
    []
  );

  return (
    <HierarchyContext.Provider
      value={{
        scope,
        activeCompanyId,
        activeCompanyName,
        activeWorkspaceId,
        activeProjectSlug,
        activeChannel,
        workspaces,
        projects,
        setCompany: handleSetCompany,
        setWorkspace: handleSetWorkspace,
        setProject: handleSetProject,
        setChannel: handleSetChannel,
        updateProjectChannels: handleUpdateProjectChannels,
        refreshHierarchy,
      }}
    >
      {children}
    </HierarchyContext.Provider>
  );
}

export function useHierarchy(): HierarchyContextValue {
  const context = useContext(HierarchyContext);
  if (!context) {
    // Default fallback for unit testing or outside provider
    return {
      scope: "company",
      activeCompanyId: "company-atlas",
      activeCompanyName: "Atlas Autonomous Enterprise",
      activeWorkspaceId: "ws-fleet-ops",
      activeProjectSlug: "contract-settlement",
      activeChannel: "mission-control",
      workspaces: INITIAL_WORKSPACES,
      projects: INITIAL_PROJECTS,
      setCompany: () => {},
      setWorkspace: () => {},
      setProject: () => {},
      setChannel: () => {},
      updateProjectChannels: async () => INITIAL_PROJECTS[0],
      refreshHierarchy: async () => {},
    };
  }
  return context;
}
