"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronRight, PanelLeftClose, PanelLeftOpen, Plus, SquarePen } from "lucide-react";
import ThemeToggle from "./ThemeToggle";
import NavTooltip from "./NavTooltip";
import AISidebarPanel from "./AISidebarPanel";
import {
  ICONS,
  companyPages,
  getWorkspaceSections,
  getProjectSections,
  normalizeChannelSlug,
  SidebarSection,
  SidebarItem,
} from "./navigation";
import { useCompanyOperations } from "@/components/console/ResourceGovernance";
import { useHierarchy } from "@/context/HierarchyContext";
import { useCapBACAuth } from "@/context/CapBACAuthContext";
import { useNavigationLayout } from "@/context/NavigationLayoutContext";

type RailTab = "home" | "spaces" | "ai" | "governance" | "platform";

function BrandMark() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ color: "var(--accent, #2596be)", display: "block", flexShrink: 0 }}
      aria-hidden
    >
      <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
      <path d="M2 12h20" />
    </svg>
  );
}

function deriveRailTab(pathname: string, scope: "company" | "workspace" | "project"): RailTab {
  if (scope === "workspace" || scope === "project") return "spaces";
  if (pathname === "/workspaces" || pathname === "/projects") return "spaces";
  if (pathname === "/chats" || pathname === "/automations") return "ai";
  if (
    pathname === "/people-access" ||
    pathname === "/security" ||
    pathname === "/retention" ||
    pathname === "/settings" ||
    pathname === "/api-keys"
  ) {
    return "governance";
  }
  if (
    pathname === "/integrations" ||
    pathname === "/capabilities" ||
    pathname === "/network" ||
    pathname === "/onboarding" ||
    pathname === "/knowledge"
  ) {
    return "platform";
  }
  return "home";
}

export default function Sidebar() {
  const { operator } = useCapBACAuth();
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();

  const {
    scope,
    activeCompanyId,
    permissions,
    activeWorkspaceId,
    activeProjectSlug,
    activeChannel,
    workspaces,
    projects,
  } = useHierarchy();

  const { data: companyOperations } = useCompanyOperations(scope === "company" ? activeCompanyId : "");
  const { primaryWidth, isPrimaryCollapsed, togglePrimarySidebar, setPrimaryCollapsed } = useNavigationLayout();

  const [overrideRailTab, setOverrideRailTab] = useState<RailTab | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    Company: true,
    Governance: true,
  });
  const [createOpen, setCreateOpen] = useState(false);

  const createWrapRef = useRef<HTMLDivElement | null>(null);
  const activeItemRef = useRef<HTMLAnchorElement | null>(null);
  const panelScrollRef = useRef<HTMLElement | null>(null);

  const routeRailTab = deriveRailTab(pathname, scope);
  const activeRailTab: RailTab = overrideRailTab ?? routeRailTab;

  useEffect(() => {
    setOverrideRailTab(null);
  }, [pathname, scope]);

  useEffect(() => {
    if (!createOpen) return;
    function onPointerDown(event: MouseEvent) {
      if (createWrapRef.current && !createWrapRef.current.contains(event.target as Node)) {
        setCreateOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setCreateOpen(false);
    }
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [createOpen]);

  useEffect(() => {
    if (activeItemRef.current && panelScrollRef.current) {
      const container = panelScrollRef.current;
      const el = activeItemRef.current;
      const containerRect = container.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      if (elRect.top < containerRect.top || elRect.bottom > containerRect.bottom) {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }, [pathname, searchParams, activeRailTab]);

  const reviewCount = companyOperations?.pending || 0;
  const allCompanySections = companyPages(permissions, operator, reviewCount);
  const homeItems = allCompanySections.find((s) => s.title === "Home")?.items ?? [];
  const companyItems = allCompanySections.find((s) => s.title === "Company")?.items ?? [];
  const governanceItems = allCompanySections.find((s) => s.title === "Governance")?.items ?? [];
  const platformItems = allCompanySections.find((s) => s.title === "Platform")?.items ?? [];

  let scopeSections: SidebarSection[] = [];
  if (scope === "workspace") {
    const currentWs = workspaces.find((w) => w.id === activeWorkspaceId || w.slug === activeWorkspaceId);
    const wsProjects = currentWs ? projects.filter((p) => p.workspaceId === currentWs.id) : [];
    scopeSections = getWorkspaceSections({
      workspaceId: currentWs?.id || activeWorkspaceId || pathname.split("/")[2] || "",
      workspaceName: currentWs?.name,
      projectsCount: wsProjects.length,
    });
  } else if (scope === "project") {
    const currentProj = projects.find((p) => p.slug === activeProjectSlug || p.id === activeProjectSlug);
    scopeSections = getProjectSections({
      projectId: currentProj?.id || activeProjectSlug || "",
      channels: currentProj?.channels ?? [],
      canManage: permissions.administer || Boolean(currentProj && permissions.manageProjects.includes(currentProj.id)),
      includeDefaults: Boolean(currentProj),
    });
  }

  function isActive(item: SidebarItem) {
    const itemHref = item.href;

    if (scope === "project" && item.scope === "project") {
      if (item.channelType) {
        const itemUrl = new URL(itemHref, "http://localhost");
        const itemChannel = itemUrl.searchParams.get("channel");
        if (itemChannel) {
          return normalizeChannelSlug(activeChannel) === normalizeChannelSlug(itemChannel);
        }
      }
      return pathname === itemHref || pathname.startsWith(itemHref);
    }

    if (scope === "workspace" && item.scope === "workspace") {
      if (itemHref.includes("?tab=")) {
        const itemUrl = new URL(itemHref, "http://localhost");
        const itemTab = itemUrl.searchParams.get("tab");
        const currentTab = searchParams?.get("tab") || "overview";
        return pathname.startsWith(`/workspaces/${activeWorkspaceId}`) && currentTab === itemTab;
      }
      const isBaseWs =
        pathname === `/workspaces/${activeWorkspaceId}` || pathname === `/workspaces/${activeWorkspaceId}/`;
      return isBaseWs && (!searchParams?.get("tab") || searchParams?.get("tab") === "overview");
    }

    if (itemHref === "/overview") {
      return pathname === "/overview" || pathname === "/";
    }
    if (
      itemHref === "/operations" ||
      itemHref === "/people-access" ||
      itemHref === "/team" ||
      itemHref === "/workspaces" ||
      itemHref === "/projects"
    ) {
      return pathname === itemHref;
    }
    return pathname === itemHref || pathname.startsWith(`${itemHref}/`);
  }

  const selectRailTab = (tab: RailTab) => {
    setOverrideRailTab(tab);
    if (isPrimaryCollapsed) {
      setPrimaryCollapsed(false);
    }
  };

  const toggleGroup = (title: string) => {
    setOpenGroups((prev) => ({ ...prev, [title]: !(prev[title] ?? true) }));
  };

  const renderBadge = (badge: string | undefined, active: boolean) =>
    badge ? (
      <span
        style={{
          fontSize: "10px",
          fontWeight: 700,
          padding: "2px 6px",
          borderRadius: "10px",
          background: active ? "rgba(37, 150, 190, 0.25)" : "rgba(245, 158, 11, 0.2)",
          color: active ? "var(--accent)" : "#fbbf24",
          marginLeft: "6px",
          flexShrink: 0,
        }}
      >
        {badge}
      </span>
    ) : null;

  const renderNavItem = (item: SidebarItem, className = "sidebar-nav-item") => {
    const active = isActive(item);
    const isHomeStyle = className === "home-nav-item";
    const mainClass = isHomeStyle ? "home-nav-item-main" : "sidebar-nav-item-main";
    const iconClass = isHomeStyle ? "home-nav-item-icon" : "sidebar-nav-item-icon";
    const labelClass = isHomeStyle ? "home-nav-item-label" : "sidebar-nav-item-label";

    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={false}
        ref={active ? activeItemRef : undefined}
        className={active ? `${className} active` : className}
        data-active={active ? "true" : "false"}
      >
        <span className={mainClass}>
          <span className={iconClass}>{item.icon}</span>
          <span className={labelClass}>{item.label}</span>
        </span>
        {renderBadge(item.badge, active)}
      </Link>
    );
  };

  const renderPanelContent = () => {
    if (activeRailTab === "ai") {
      return <AISidebarPanel pathname={pathname} searchParams={searchParams} />;
    }

    if (activeRailTab === "spaces" && scope !== "company") {
      const currentWs = workspaces.find((w) => w.id === activeWorkspaceId || w.slug === activeWorkspaceId);
      const currentProj = projects.find((p) => p.slug === activeProjectSlug || p.id === activeProjectSlug);
      const panelTitle = scope === "project" ? currentProj?.name || "Project" : currentWs?.name || "Workspace";
      const backHref =
        scope === "project" && activeWorkspaceId ? `/workspaces/${encodeURIComponent(activeWorkspaceId)}` : "/overview";
      const backLabel = scope === "project" && activeWorkspaceId ? "Back to workspace" : "Back to company";

      return (
        <div className="home-sidebar-root">
          <div className="home-sidebar-header">
            <span className="home-sidebar-title" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {panelTitle}
            </span>
          </div>
          <nav ref={panelScrollRef} className="home-sidebar-scroll sidebar-nav" aria-label="Scope navigation">
            <div style={{ padding: "0 8px 10px" }}>
              <Link
                href={backHref}
                prefetch={false}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  fontSize: "12px",
                  color: "var(--text-dim, #9ca3af)",
                  textDecoration: "none",
                }}
              >
                <span aria-hidden>←</span>
                <span>{backLabel}</span>
              </Link>
            </div>
            {scopeSections.map((section, idx) => (
              <div key={section.title ?? idx} className="sidebar-section-group">
                {section.title && (
                  <div
                    className="home-group-title"
                    style={{
                      padding: "4px 8px 4px",
                      fontSize: "10.5px",
                      fontWeight: 650,
                      letterSpacing: "0.06em",
                      textTransform: "uppercase",
                      color: "var(--text-dim, #9ca3af)",
                    }}
                  >
                    {section.title}
                  </div>
                )}
                <div style={{ display: "flex", flexDirection: "column", gap: "1px" }}>
                  {section.items.map((item) => renderNavItem(item))}
                </div>
              </div>
            ))}
          </nav>
        </div>
      );
    }

    if (activeRailTab === "spaces") {
      return (
        <div className="home-sidebar-root">
          <div className="home-sidebar-header">
            <span className="home-sidebar-title">Workspaces</span>
            <Link href="/workspaces" prefetch={false} className="home-group-plus" title="Manage workspaces" aria-label="Manage workspaces">
              <Plus size={13} strokeWidth={2.2} aria-hidden />
            </Link>
          </div>
          <nav ref={panelScrollRef} className="home-sidebar-scroll sidebar-nav" aria-label="Workspaces navigation">
            <div className="home-nav-list">
              {renderNavItem({ href: "/workspaces", label: "All workspaces", icon: ICONS.workspaces }, "home-nav-item")}
              {renderNavItem({ href: "/projects", label: "All projects", icon: ICONS.projects }, "home-nav-item")}
            </div>
            <div className="home-divider" />
            <div className="home-group">
              <div className="home-group-title">Active spaces</div>
              {workspaces.length === 0 ? (
                <div style={{ padding: "6px 9px", fontSize: "12px", color: "var(--text-dim)" }}>
                  No workspaces yet
                </div>
              ) : (
                <div className="home-spaces-list">
                  {workspaces.map((ws) => {
                    const wsHref = `/workspaces/${encodeURIComponent(ws.id)}`;
                    const wsActive = pathname.startsWith(wsHref);
                    const wsProjects = projects.filter((p) => p.workspaceId === ws.id);
                    return (
                      <div key={ws.id} style={{ display: "flex", flexDirection: "column", gap: "1px" }}>
                        <Link
                          href={wsHref}
                          prefetch={false}
                          className={wsActive ? "home-nav-item active" : "home-nav-item"}
                        >
                          <span className="home-nav-item-main">
                            <span className="home-space-dot">{ws.name.trim().slice(0, 1).toUpperCase() || "W"}</span>
                            <span className="home-nav-item-label">{ws.name}</span>
                          </span>
                        </Link>
                        {wsProjects.map((proj) => {
                          const projHref = `/projects/${encodeURIComponent(proj.id)}`;
                          const projActive = pathname.startsWith(projHref);
                          return (
                            <Link
                              key={proj.id}
                              href={projHref}
                              prefetch={false}
                              className={projActive ? "sidebar-nav-item active" : "sidebar-nav-item"}
                              style={{ paddingLeft: "26px" }}
                            >
                              <span className="sidebar-nav-item-main">
                                <span className="sidebar-nav-item-icon">{ICONS.channelHash}</span>
                                <span className="sidebar-nav-item-label">{proj.name}</span>
                              </span>
                            </Link>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </nav>
        </div>
      );
    }

    if (activeRailTab === "governance") {
      const govList: SidebarItem[] = [
        ...governanceItems,
        ...(permissions.administer ? [{ href: "/api-keys", label: "API keys", icon: ICONS.apiKeys }] : []),
      ];
      return (
        <div className="home-sidebar-root">
          <div className="home-sidebar-header">
            <span className="home-sidebar-title">Governance</span>
          </div>
          <nav ref={panelScrollRef} className="home-sidebar-scroll sidebar-nav" aria-label="Governance navigation">
            <div className="home-nav-list">
              {govList.map((item) => renderNavItem(item, "home-nav-item"))}
            </div>
          </nav>
        </div>
      );
    }

    if (activeRailTab === "platform") {
      return (
        <div className="home-sidebar-root">
          <div className="home-sidebar-header">
            <span className="home-sidebar-title">Platform</span>
          </div>
          <nav ref={panelScrollRef} className="home-sidebar-scroll sidebar-nav" aria-label="Platform navigation">
            <div className="home-nav-list">
              {platformItems.map((item) => renderNavItem(item, "home-nav-item"))}
            </div>
          </nav>
        </div>
      );
    }

    // Default: Home panel
    const createOptions = [
      { label: "New workspace", href: "/workspaces" },
      { label: "New project", href: "/projects" },
      { label: "New workflow", href: "/automations" },
      { label: "New AI chat", href: "/chats" },
    ];

    const renderCollapsibleGroup = (title: string, items: SidebarItem[]) => {
      if (items.length === 0) return null;
      const isOpen = openGroups[title] ?? true;
      return (
        <div key={title} className="home-group">
          <button
            type="button"
            className="sidebar-section-toggle"
            onClick={() => toggleGroup(title)}
            aria-expanded={isOpen}
          >
            <span
              className="sidebar-section-caret"
              style={{ transform: isOpen ? "rotate(90deg)" : "rotate(0deg)" }}
            >
              <ChevronRight size={13} strokeWidth={2.2} aria-hidden />
            </span>
            <span>{title}</span>
          </button>
          {isOpen && (
            <div style={{ display: "flex", flexDirection: "column", gap: "1px" }}>
              {items.map((item) => renderNavItem(item))}
            </div>
          )}
        </div>
      );
    };

    return (
      <div className="home-sidebar-root">
        <div className="home-sidebar-header">
          <span className="home-sidebar-title">Home</span>
          <div ref={createWrapRef} className="home-create-wrap">
            <button
              type="button"
              className="home-create-btn"
              aria-expanded={createOpen}
              aria-haspopup="menu"
              onClick={() => setCreateOpen((prev) => !prev)}
            >
              <SquarePen size={12.5} strokeWidth={2.2} aria-hidden />
              <span>Create</span>
            </button>
            {createOpen && (
              <div className="home-create-menu" role="menu" aria-label="Create item">
                {createOptions.map((option) => (
                  <Link
                    key={option.label}
                    href={option.href}
                    prefetch={false}
                    role="menuitem"
                    className="home-create-menu-item"
                    onClick={() => setCreateOpen(false)}
                  >
                    <Plus size={13} strokeWidth={2} aria-hidden />
                    <span>{option.label}</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>

        <nav ref={panelScrollRef} className="home-sidebar-scroll sidebar-nav" aria-label="Primary navigation">
          <div className="home-nav-list">
            {homeItems.map((item) => renderNavItem(item, "home-nav-item"))}
          </div>
          {companyItems.length > 0 && (
            <>
              <div className="home-divider" />
              {renderCollapsibleGroup("Company", companyItems)}
            </>
          )}
          {governanceItems.length > 0 && (
            <>
              <div className="home-divider" style={{ marginTop: "4px" }} />
              {renderCollapsibleGroup("Governance", governanceItems)}
            </>
          )}
        </nav>
      </div>
    );
  };

  return (
    <aside className="sidebar" style={{ width: `${primaryWidth}px` }}>
      {/* ── Left Icon Rail (1st Navbar) ── */}
      <div className="sidebar-rail" role="navigation" aria-label="Workspace rail">
        <NavTooltip label="Econara" subtitle="Overview">
          <Link
            href="/overview"
            prefetch={false}
            aria-label="Econara Overview"
            style={{
              width: "100%",
              height: "52px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderBottom: "1px solid var(--border)",
              textDecoration: "none",
              flexShrink: 0,
            }}
          >
            <BrandMark />
          </Link>
        </NavTooltip>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "4px",
            padding: "10px 0",
            width: "100%",
          }}
        >
          <NavTooltip label="Home">
            <button
              type="button"
              onClick={() => selectRailTab("home")}
              aria-label="Home"
              aria-pressed={activeRailTab === "home"}
              className={activeRailTab === "home" ? "sidebar-rail-item active" : "sidebar-rail-item"}
            >
              <span className="sidebar-rail-item-icon">{ICONS.home}</span>
            </button>
          </NavTooltip>

          <NavTooltip label="Workspaces">
            <button
              type="button"
              onClick={() => selectRailTab("spaces")}
              aria-label="Workspaces"
              aria-pressed={activeRailTab === "spaces"}
              className={activeRailTab === "spaces" ? "sidebar-rail-item active" : "sidebar-rail-item"}
            >
              <span className="sidebar-rail-item-icon">{ICONS.workspaces}</span>
            </button>
          </NavTooltip>

          <NavTooltip label="Inbox" badge={reviewCount > 0 ? String(reviewCount) : undefined}>
            <Link
              href="/inbox"
              prefetch={false}
              aria-label="Inbox"
              className={pathname === "/inbox" ? "sidebar-rail-item active" : "sidebar-rail-item"}
              style={{ position: "relative" }}
            >
              <span className="sidebar-rail-item-icon">{ICONS.inbox}</span>
              {reviewCount > 0 && (
                <span
                  style={{
                    position: "absolute",
                    top: "4px",
                    right: "4px",
                    minWidth: "15px",
                    height: "15px",
                    padding: "0 4px",
                    borderRadius: "999px",
                    fontSize: "9.5px",
                    fontWeight: 700,
                    lineHeight: 1,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: "var(--accent, #2596be)",
                    color: "#ffffff",
                  }}
                >
                  {reviewCount}
                </span>
              )}
            </Link>
          </NavTooltip>

          <NavTooltip label="AI">
            <button
              type="button"
              onClick={() => selectRailTab("ai")}
              aria-label="AI"
              aria-pressed={activeRailTab === "ai"}
              className={activeRailTab === "ai" ? "sidebar-rail-item active" : "sidebar-rail-item"}
            >
              <span className="sidebar-rail-item-icon">{ICONS.ai}</span>
            </button>
          </NavTooltip>

          <NavTooltip label="Apps">
            <Link
              href="/applications"
              prefetch={false}
              aria-label="Apps"
              className={pathname === "/applications" ? "sidebar-rail-item active" : "sidebar-rail-item"}
            >
              <span className="sidebar-rail-item-icon">{ICONS.applications}</span>
            </Link>
          </NavTooltip>

          <div style={{ width: "24px", height: "1px", background: "var(--border)", margin: "4px 0" }} />

          <NavTooltip label="Governance">
            <button
              type="button"
              onClick={() => selectRailTab("governance")}
              aria-label="Governance"
              aria-pressed={activeRailTab === "governance"}
              className={activeRailTab === "governance" ? "sidebar-rail-item active" : "sidebar-rail-item"}
            >
              <span className="sidebar-rail-item-icon">{ICONS.security}</span>
            </button>
          </NavTooltip>

          {platformItems.length > 0 && (
            <NavTooltip label="Platform">
              <button
                type="button"
                onClick={() => selectRailTab("platform")}
                aria-label="Platform"
                aria-pressed={activeRailTab === "platform"}
                className={activeRailTab === "platform" ? "sidebar-rail-item active" : "sidebar-rail-item"}
              >
                <span className="sidebar-rail-item-icon">{ICONS.capabilities}</span>
              </button>
            </NavTooltip>
          )}
        </div>

        {/* Bottom Rail Controls */}
        <div
          style={{
            marginTop: "auto",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "6px",
            padding: "10px 0 12px",
            borderTop: "1px solid var(--border)",
            width: "100%",
          }}
        >
          <NavTooltip label={isPrimaryCollapsed ? "Expand panel" : "Collapse panel"}>
            <button
              type="button"
              onClick={togglePrimarySidebar}
              aria-label={isPrimaryCollapsed ? "Expand panel" : "Collapse panel"}
              aria-expanded={!isPrimaryCollapsed}
              className="sidebar-rail-item"
            >
              <span className="sidebar-rail-item-icon">
                {isPrimaryCollapsed ? <PanelLeftOpen size={16} aria-hidden /> : <PanelLeftClose size={16} aria-hidden />}
              </span>
            </button>
          </NavTooltip>

          <NavTooltip label="My account">
            <Link href="/settings#account" prefetch={false} className="sidebar-rail-item" aria-label="My account">
              <span className="sidebar-rail-item-icon">{ICONS.peopleAccess}</span>
            </Link>
          </NavTooltip>

          <ThemeToggle />
        </div>
      </div>

      {/* ── Secondary Contextual Panel (2nd Navbar) ── */}
      {!isPrimaryCollapsed && <div className="sidebar-panel">{renderPanelContent()}</div>}
    </aside>
  );
}
