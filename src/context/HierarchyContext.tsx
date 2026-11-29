"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCapBACAuth } from "./CapBACAuthContext";
import { normalizeChannelSlug } from "@/components/navigation";
import type { Workspace, Project, ProjectChannelConfig, HierarchyScopeLevel } from "@/lib/hierarchy/types";

interface CompanyChoice { companyId: string; name: string }
interface HierarchyPermissions {
  viewCompany: boolean;
  manageCompany: boolean;
  administer: boolean;
  manageWorkspaces: string[];
  manageProjects: string[];
}
export interface HierarchyContextValue {
  companies: CompanyChoice[];
  permissions: HierarchyPermissions;
  scope: HierarchyScopeLevel;
  activeCompanyId: string;
  activeCompanyName: string;
  activeWorkspaceId: string | null;
  activeProjectSlug: string | null;
  activeChannel: string | null;
  workspaces: Workspace[];
  projects: Project[];
  loading: boolean;
  error: string | null;
  setCompany: (companyId: string) => void;
  setWorkspace: (workspaceId: string) => void;
  setProject: (projectId: string) => void;
  setChannel: (channelSlug: string) => void;
  updateProjectChannels: (projectId: string, channels: ProjectChannelConfig[]) => Promise<Project>;
  refreshHierarchy: () => Promise<void>;
}

type HierarchyData = Pick<HierarchyContextValue, "workspaces" | "projects" | "companies" | "permissions"> & { companyId: string; companyName: string };
const empty: HierarchyData = {
  workspaces: [], projects: [], companyId: "", companyName: "", companies: [],
  permissions: { viewCompany: false, manageCompany: false, administer: false, manageWorkspaces: [], manageProjects: [] },
};
const HierarchyContext = createContext<HierarchyContextValue | undefined>(undefined);

export function HierarchyProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const query = useSearchParams();
  const queryCompany = query.get("companyId");
  const { operator, pending } = useCapBACAuth();
  const [companyId, setCompanyId] = useState("");
  const [scopeReady, setScopeReady] = useState(false);
  const [data, setData] = useState<HierarchyData>(empty);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadId = useRef(0);

  useEffect(() => {
    if (pending) return;
    if (queryCompany) setCompanyId(queryCompany);
    else if (operator && !scopeReady) setCompanyId(sessionStorage.getItem("econara:company") || "");
    setScopeReady(true);
  }, [operator, pending, queryCompany, scopeReady]);

  const refreshHierarchy = useCallback(async (signal?: AbortSignal) => {
    const id = ++loadId.current;
    try {
      const params = new URLSearchParams();
      if (companyId) params.set("companyId", companyId);
      const response = await fetch(`/api/core/hierarchy?${params}`, { signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load the hierarchy.");
      if (!signal?.aborted && id === loadId.current) {
        setData(result);
        setError(null);
        if (operator) sessionStorage.setItem("econara:company", result.companyId);
      }
    } catch (err) {
      if (!signal?.aborted && id === loadId.current) setError(err instanceof Error ? err.message : "Unable to load the hierarchy.");
    } finally {
      if (!signal?.aborted && id === loadId.current) setLoading(false);
    }
  }, [companyId, operator]);

  useEffect(() => {
    if (!scopeReady) return;
    const controller = new AbortController();
    void refreshHierarchy(controller.signal);
    return () => controller.abort();
  }, [refreshHierarchy, scopeReady]);

  const [, area, entry] = path.split("/");
  const scope = entry && area === "projects" ? "project" : entry && area === "workspaces" ? "workspace" : "company";
  const projectMatches = scope === "project" ? data.projects.filter((item) => item.slug === entry) : [];
  const project = scope === "project"
    ? data.projects.find((item) => item.id === entry) ?? (projectMatches.length === 1 ? projectMatches[0] : undefined)
    : undefined;
  const activeWorkspaceId = scope === "workspace" ? entry : project?.workspaceId ?? null;
  const activeProjectSlug = project?.id ?? null;
  useEffect(() => {
    if (!data.companyId || (scope === "company" && !data.permissions.viewCompany) ||
        (scope === "project" && !activeProjectSlug)) return;
    const params = new URLSearchParams({ companyId: data.companyId });
    if (activeWorkspaceId) params.set("workspaceId", activeWorkspaceId);
    if (activeProjectSlug) params.set("projectId", activeProjectSlug);
    const events = new EventSource("/api/core/stream?" + params);
    events.addEventListener("activity", event => window.dispatchEvent(new CustomEvent("econara:scope_activity", {
      detail: { params: params.toString(), entries: JSON.parse(event.data) },
    })));
    events.addEventListener("presence", () => window.dispatchEvent(new Event("econara:roster_changed")));
    events.addEventListener("contention", event => window.dispatchEvent(new CustomEvent("econara:occ_contention", { detail: JSON.parse(event.data) })));
    return () => events.close();
  }, [scope, activeWorkspaceId, activeProjectSlug, data.companyId, data.permissions.viewCompany]);
  const canManageProject = data.permissions.administer || Boolean(project && data.permissions.manageProjects.includes(project.id));
  const defaultChannel = project?.channels.filter((channel) => channel.enabled &&
    (canManageProject || normalizeChannelSlug(channel.slug) !== "channel-settings"))
    .sort((a, b) => a.order - b.order)[0]?.slug;
  const activeChannel = scope === "project" ? query.get("channel") || defaultChannel || null : null;

  async function updateProjectChannels(projectId: string, channels: ProjectChannelConfig[]): Promise<Project> {
    const response = await fetch(`/api/hierarchy/projects/${encodeURIComponent(projectId)}/channels?companyId=${encodeURIComponent(data.companyId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channels }),
    });
    const result = await response.json();
    if (!response.ok || !result.project) throw new Error(result.error || "Could not update channels.");
    setData((previous) => ({ ...previous, projects: previous.projects.map((item) => item.id === result.project.id ? result.project : item) }));
    return result.project;
  }

  return (
    <HierarchyContext.Provider value={{
      scope,
      companies: data.companies,
      permissions: data.permissions,
      activeCompanyId: data.companyId,
      activeCompanyName: data.companyName,
      activeWorkspaceId,
      activeProjectSlug,
      activeChannel,
      workspaces: data.workspaces,
      projects: data.projects,
      loading,
      error,
      setCompany: (id) => {
        if (id !== data.companyId) {
          setData(empty);
          setLoading(true);
          setCompanyId(id);
        }
        router.push(`/overview?companyId=${encodeURIComponent(id)}`);
      },
      setWorkspace: (id) => router.push(`/workspaces/${encodeURIComponent(id)}`),
      setProject: (id) => router.push(`/projects/${encodeURIComponent(id)}`),
      setChannel: (channel) => {
        if (activeProjectSlug) router.push(`/projects/${encodeURIComponent(activeProjectSlug)}?channel=${encodeURIComponent(channel)}`);
      },
      updateProjectChannels,
      refreshHierarchy,
    }}>
      {children}
    </HierarchyContext.Provider>
  );
}

export function useHierarchy(): HierarchyContextValue {
  const context = useContext(HierarchyContext);
  if (!context) throw new Error("HierarchyProvider is required.");
  return context;
}
