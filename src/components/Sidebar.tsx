"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import ThemeToggle from "./ThemeToggle";
import {
  ICONS,
  getWorkspaceSections,
  getProjectSections,
  normalizeChannelSlug,
  SidebarSection,
  SidebarItem,
  SidebarSubItem,
  SidebarSubGroup,
} from "./navigation";
import ScopeSwitcher from "./ScopeSwitcher";
import NavTooltip from "./NavTooltip";
import { useCompanyOperations } from "@/components/console/ResourceGovernance";
import { useHierarchy } from "@/context/HierarchyContext";
import { useNavigationLayout } from "@/context/NavigationLayoutContext";

const STORAGE_KEYS = {
  expandedNavSection: "econara_expanded_nav_section",
} as const;

export default function Sidebar() {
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
  const { isPrimaryCollapsed, togglePrimarySidebar, primaryWidth, searchShortcut } = useNavigationLayout();

  // Accordion state: ONLY ONE major section expanded at a time
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const activeItemRef = useRef<HTMLAnchorElement | null>(null);
  const navContainerRef = useRef<HTMLElement | null>(null);

  // Active link detection based on scope, tab, and channel
  function isActive(item: SidebarItem) {
    const itemHref = item.href;

    if (scope === "project") {
      if (item.channelType) {
        const itemUrl = new URL(itemHref, "http://localhost");
        const itemChannel = itemUrl.searchParams.get("channel");
        if (itemChannel) {
          return normalizeChannelSlug(activeChannel) === normalizeChannelSlug(itemChannel);
        }
      }
      return pathname === itemHref || pathname.startsWith(itemHref);
    }

    if (scope === "workspace") {
      if (itemHref.includes("?tab=")) {
        const itemUrl = new URL(itemHref, "http://localhost");
        const itemTab = itemUrl.searchParams.get("tab");
        const currentTab = searchParams?.get("tab") || "overview";
        return pathname.startsWith(`/workspaces/${activeWorkspaceId}`) && currentTab === itemTab;
      }
      const isBaseWs = pathname === `/workspaces/${activeWorkspaceId}` || pathname === `/workspaces/${activeWorkspaceId}/`;
      return isBaseWs && !searchParams?.get("tab");
    }

    // Company scope
    if (itemHref === "/overview") {
      return pathname === "/overview" || pathname === "/";
    }
    if (itemHref === "/operations") {
      return pathname === "/operations";
    }
    if (itemHref === "/people-access") {
      return pathname === "/people-access";
    }
    if (itemHref === "/team") {
      return pathname === "/team";
    }
    if (itemHref === "/workspaces") {
      return pathname === "/workspaces";
    }
    if (itemHref === "/knowledge") {
      return pathname === "/knowledge" || pathname.startsWith("/knowledge/");
    }
    if (itemHref === "/settings") {
      return pathname === "/settings" || pathname.startsWith("/settings/");
    }

    return pathname === itemHref || pathname.startsWith(itemHref + "/");
  }

  // Active child sub-item detection matching exact tab / section / path
  function isSubItemActive(subHref: string): boolean {
    try {
      const subUrl = new URL(subHref, "http://localhost");
      const subPath = subUrl.pathname;
      const subTab = subUrl.searchParams.get("tab");
      const subSection = subUrl.searchParams.get("section");

      if (pathname !== subPath) return false;

      if (subTab) {
        const defaultTabByPath: Record<string, string> = {
          "/team": "people",
          "/capabilities": "registry",
          "/optimization": "overview",
          "/files": "all",
          "/people-access": "roles",
        };
        const defaultTab = defaultTabByPath[subPath] || "overview";
        const currentTab = searchParams?.get("tab") || defaultTab;
        return currentTab === subTab;
      }

      if (subSection) {
        const currentSection = searchParams?.get("section") || "legal";
        return currentSection === subSection;
      }

      return !searchParams?.get("tab") && !searchParams?.get("section");
    } catch {
      return false;
    }
  }

  // 1. Build raw sections for active scope
  let rawSections: SidebarSection[] = [];
  if (scope === "workspace") {
    const currentWs = workspaces.find((w) => w.id === activeWorkspaceId || w.slug === activeWorkspaceId);
    const wsProjects = currentWs ? projects.filter((p) => p.workspaceId === currentWs.id) : [];
    rawSections = getWorkspaceSections({
      workspaceId: currentWs?.id || activeWorkspaceId || pathname.split("/")[2] || "",
      workspaceName: currentWs?.name,
      projectsCount: wsProjects.length,
    }).map((section) => ({ ...section, items: section.items.filter(({ href }) =>
      !/[?&]tab=(knowledge|performance|permissions)$/.test(href)) }));
  } else if (scope === "project") {
    const currentProj = projects.find((p) => p.slug === activeProjectSlug || p.id === activeProjectSlug);
    rawSections = getProjectSections({
      projectId: currentProj?.id || activeProjectSlug || "",
      channels: currentProj?.channels ?? [],
      canManage: permissions.administer || Boolean(currentProj && permissions.manageProjects.includes(currentProj.id)),
    });
    if (currentProj && !currentProj.channels.some(channel => channel.enabled && channel.slug === "apps")) {
      const item: SidebarItem = { href: `/projects/${encodeURIComponent(currentProj.id)}?channel=apps`,
        label: "Apps", icon: ICONS.applications, channelType: "byoc_app", scope: "project" };
      const section = rawSections.find(section => section.title === "INSTALLED APPS");
      if (section) section.items.unshift(item);
      else rawSections.push({ title: "Apps", scope: "project", items: [item] });
    }
  } else {
    const reviewCount = companyOperations?.pending || 0;
    rawSections = [
      { items: [
        { href: "/overview", label: "Overview", icon: ICONS.overview },
        { href: "/workspaces", label: "Workspaces", icon: ICONS.workspaces },
        { href: "/projects", label: "Projects", icon: ICONS.projects },
        { href: "/operations", label: "Operations", icon: ICONS.operations },
        { href: "/automations", label: "Workflows", icon: ICONS.automations },
        { href: "/applications", label: "Apps", icon: ICONS.applications },
        { href: "/inbox", label: "Inbox", icon: ICONS.inbox, badge: reviewCount ? String(reviewCount) : undefined },
        ...(permissions.viewCompany ? [
          { href: "/analytics", label: "Resources", icon: ICONS.analytics },
          { href: "/files", label: "Files", icon: ICONS.files },
          { href: "/commitments", label: "Commitments", icon: ICONS.channelHash },
        ] : []),
      ] },
      { title: "Administration", items: [
        ...(permissions.administer ? [
          { href: "/people-access", label: "People & access", icon: ICONS.peopleAccess },
        ] : []),
        ...(permissions.administer || permissions.manageWorkspaces.length > 0 || permissions.manageProjects.length > 0 ? [
          { href: "/security", label: "Audit ledger", icon: ICONS.security },
        ] : []),
        { href: "/settings", label: "Settings", icon: ICONS.settings },
      ] },
    ];
  }

  // 2. Filter raw sections by authenticated actor's CapBAC permissions
  const sections = rawSections.filter(({ items }) => items.length > 0);
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;

  // Initialize and synchronize single expanded section when route or scope changes
  useEffect(() => {
    // 1. Check if current pathname matches an expandable section
    let matchedExpandableHref: string | null = null;
    for (const section of sectionsRef.current) {
      for (const item of section.items) {
        const hasSubNav = Boolean(
          (item.subGroups && item.subGroups.length > 0) || (item.subItems && item.subItems.length > 0)
        );
        if (hasSubNav && (pathname === item.href || pathname.startsWith(item.href + "/") || pathname.startsWith(item.href + "?"))) {
          matchedExpandableHref = item.href;
          break;
        }
      }
      if (matchedExpandableHref) break;
    }

    if (matchedExpandableHref) {
      setExpandedKey(matchedExpandableHref);
      try {
        localStorage.setItem(STORAGE_KEYS.expandedNavSection, matchedExpandableHref);
      } catch {}
    } else {
      // If not navigating into an expandable section, restore previously expanded section from storage
      try {
        const saved = localStorage.getItem(STORAGE_KEYS.expandedNavSection);
        if (saved) {
          setExpandedKey(saved);
        }
      } catch {}
    }
  }, [pathname, scope]);

  // Handle toggling accordion section (enforcing only one major section expanded at a time)
  const handleToggleExpand = (key: string, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setExpandedKey((prev) => {
      const next = prev === key ? null : key;
      try {
        if (next) {
          localStorage.setItem(STORAGE_KEYS.expandedNavSection, next);
        } else {
          localStorage.removeItem(STORAGE_KEYS.expandedNavSection);
        }
      } catch {}
      return next;
    });
  };

  // Automatic scrolling to active element
  useEffect(() => {
    if (activeItemRef.current && navContainerRef.current) {
      const container = navContainerRef.current;
      const el = activeItemRef.current;
      const containerRect = container.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();

      if (elRect.top < containerRect.top || elRect.bottom > containerRect.bottom) {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }, [pathname, searchParams, expandedKey]);

  const collapseToggleIcon = (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{
        transform: isPrimaryCollapsed ? "rotate(180deg)" : "none",
        transition: "transform 0.2s ease",
      }}
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18" />
      <path d="m16 15-3-3 3-3" />
    </svg>
  );

  return (
    <aside className="sidebar" style={{ width: `${primaryWidth}px` }}>
      {/* ── Top Header / Brand Logo & Enterprise Scope Switcher ── */}
      <div
        className="sidebar-header-wrapper"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: isPrimaryCollapsed ? "center" : "flex-start",
          height: "52px",
          width: `${primaryWidth}px`,
          maxWidth: `${primaryWidth}px`,
          boxSizing: "border-box",
          borderBottom: "1px solid var(--border)",
          background: "var(--bg-sidebar, #0d0d0d)",
          position: "relative",
          flexShrink: 0,
          transition: "width 0.2s cubic-bezier(0.4, 0, 0.2, 1), max-width 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
        }}
      >
        {/* Logo Mark */}
        <NavTooltip label="Econara" subtitle="Return to your starting view" enabled={isPrimaryCollapsed}>
          <Link
            href="/"
            prefetch={false}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: isPrimaryCollapsed ? "100%" : "52px",
              height: "100%",
              borderRight: isPrimaryCollapsed ? "none" : "1px solid var(--border)",
              color: "var(--text-primary)",
              textDecoration: "none",
              flexShrink: 0,
              transition: "background 0.15s ease",
            }}
            title={isPrimaryCollapsed ? undefined : "Econara Home"}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ color: "var(--accent, #2596be)", display: "block" }}
            >
              <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z" />
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
              <path d="M2 12h20" />
            </svg>
          </Link>
        </NavTooltip>

        {/* Enterprise Scope Switcher & Collapse Toggle (Expanded mode) */}
        {!isPrimaryCollapsed && (
          <>
            <ScopeSwitcher />
            <button
              type="button"
              onClick={togglePrimarySidebar}
              aria-label="Collapse primary sidebar"
              title="Collapse sidebar"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: "28px",
                height: "28px",
                marginRight: "8px",
                borderRadius: "6px",
                border: "1px solid transparent",
                background: "transparent",
                color: "var(--text-dim, #71717a)",
                cursor: "pointer",
                flexShrink: 0,
                transition: "background 0.15s ease, color 0.15s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "var(--bg-hover)";
                e.currentTarget.style.color = "var(--text-primary)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
                e.currentTarget.style.color = "var(--text-dim, #71717a)";
              }}
            >
              {collapseToggleIcon}
            </button>
          </>
        )}
      </div>

      {/* ── Nav Panel ── */}
      <div className="sidebar-nav-panel">
        {/* Top Controls when Collapsed: Expand Toggle + Compact Search */}
        {isPrimaryCollapsed ? (
          <div
            style={{
              padding: "10px 8px 6px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "4px",
              flexShrink: 0,
            }}
          >
            <NavTooltip label="Expand navigation" enabled={true}>
              <button
                type="button"
                onClick={togglePrimarySidebar}
                aria-label="Expand primary sidebar"
                style={{
                  width: "38px",
                  height: "36px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "transparent",
                  border: "1px solid transparent",
                  borderRadius: "7px",
                  color: "var(--text-secondary)",
                  cursor: "pointer",
                  transition: "background 0.15s ease, color 0.15s ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-hover)";
                  e.currentTarget.style.color = "var(--text-primary)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                  e.currentTarget.style.color = "var(--text-secondary)";
                }}
              >
                {collapseToggleIcon}
              </button>
            </NavTooltip>

            <NavTooltip label="Quick Search" badge={searchShortcut} enabled={true}>
              <button
                type="button"
                onClick={() => {
                  window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }));
                }}
                aria-label="Quick Search"
                style={{
                  width: "38px",
                  height: "36px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "var(--bg-card, #141414)",
                  border: "1px solid var(--border, #27272a)",
                  borderRadius: "7px",
                  color: "var(--text-dim, #71717a)",
                  cursor: "pointer",
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
              </button>
            </NavTooltip>
          </div>
        ) : (
          /* Quick Search trigger (Expanded mode) */
          <div style={{ padding: "12px 12px 6px 12px", flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }));
              }}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "7px 10px",
                background: "var(--bg-card, #141414)",
                border: "1px solid var(--border, #27272a)",
                borderRadius: "6px",
                color: "var(--text-dim, #71717a)",
                fontSize: "12px",
                cursor: "pointer",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <span>Quick Search...</span>
              </div>
              <kbd
                style={{
                  fontSize: "10px",
                  background: "rgba(255,255,255,0.06)",
                  padding: "2px 5px",
                  borderRadius: "4px",
                  border: "1px solid rgba(255,255,255,0.1)",
                }}
              >
                {searchShortcut}
              </kbd>
            </button>
          </div>
        )}

        {/* ── Navigation List ── */}
        <nav
          ref={navContainerRef}
          className="sidebar-nav"
          style={{
            padding: isPrimaryCollapsed ? "4px 8px 8px" : "4px 10px 8px",
            flex: 1,
            overflowY: "auto",
          }}
        >
          {sections.map((section, sIdx) => (
            <div key={sIdx} style={{ marginBottom: isPrimaryCollapsed ? "6px" : "8px" }}>
              {section.title &&
                (isPrimaryCollapsed ? (
                  sIdx > 0 && (
                    <div
                      style={{
                        height: "1px",
                        width: "24px",
                        background: "var(--border, #27272a)",
                        margin: "4px auto 6px",
                        opacity: 0.6,
                      }}
                    />
                  )
                ) : (
                  <div
                    style={{
                      fontSize: "10.5px",
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      color: "var(--text-dim, #71717a)",
                      padding: "3px 10px 2px",
                    }}
                  >
                    {section.title}
                  </div>
                ))}

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: isPrimaryCollapsed ? "center" : "stretch",
                  gap: isPrimaryCollapsed ? "3px" : "1px",
                }}
              >
                {section.items.map((item) => {
                  const active = isActive(item);
                  const isExternal = item.target === "_blank" || item.external;
                  const isDiscordChannel = item.channelType === "standard_primitive";

                  const hasSubNav = Boolean(
                    (item.subGroups && item.subGroups.length > 0) || (item.subItems && item.subItems.length > 0)
                  );
                  const isExpanded = expandedKey === item.href;

                  const content = isPrimaryCollapsed ? (
                    <>
                      <span
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          color: active ? "var(--accent, #2596be)" : "var(--text-secondary, #9ca3af)",
                          width: "20px",
                          height: "20px",
                          transition: "color 0.15s ease",
                        }}
                      >
                        {item.icon}
                      </span>
                      {item.badge && (
                        <span
                          style={{
                            position: "absolute",
                            top: "6px",
                            right: "6px",
                            width: "6px",
                            height: "6px",
                            borderRadius: "50%",
                            background: "var(--accent, #2596be)",
                          }}
                        />
                      )}
                    </>
                  ) : (
                    <>
                      <div style={{ display: "flex", alignItems: "center", gap: isDiscordChannel ? "8px" : "11px", minWidth: 0, flex: 1 }}>
                        <span
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: active
                              ? "var(--accent, #2596be)"
                              : isDiscordChannel
                              ? "var(--text-dim, #71717a)"
                              : "var(--text-secondary, #9ca3af)",
                            flexShrink: 0,
                            width: "20px",
                            height: "20px",
                            fontSize: isDiscordChannel ? "15px" : "13px",
                            fontWeight: isDiscordChannel ? 600 : "normal",
                            transition: "color 0.15s ease",
                          }}
                        >
                          {item.icon}
                        </span>
                        <span
                          style={{
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            fontSize: isDiscordChannel ? "13px" : "13.5px",
                            fontWeight: active ? 600 : 450,
                            color: active ? "var(--text-bright, #ffffff)" : "var(--text-secondary)",
                            fontFamily: isDiscordChannel ? "var(--font-mono, monospace), sans-serif" : "inherit",
                          }}
                        >
                          {item.label}
                        </span>
                      </div>
                      {item.badge && (
                        <span
                          style={{
                            fontSize: "10px",
                            fontWeight: 700,
                            padding: "2px 7px",
                            borderRadius: "10px",
                            background: active
                              ? "rgba(37, 150, 190, 0.25)"
                              : "rgba(245, 158, 11, 0.2)",
                            color: active ? "var(--accent)" : "#fbbf24",
                            marginLeft: "6px",
                            flexShrink: 0,
                          }}
                        >
                          {item.badge}
                        </span>
                      )}
                      {hasSubNav && (
                        <button
                          type="button"
                          onClick={(e) => handleToggleExpand(item.href, e)}
                          title={isExpanded ? `Collapse ${item.label}` : `Expand ${item.label}`}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: "20px",
                            height: "20px",
                            borderRadius: "4px",
                            background: "transparent",
                            border: "none",
                            color: isExpanded ? "var(--accent, #2596be)" : "var(--text-dim, #71717a)",
                            cursor: "pointer",
                            padding: 0,
                            marginLeft: "4px",
                            flexShrink: 0,
                            transition: "all 0.15s ease",
                          }}
                        >
                          <svg
                            width="13"
                            height="13"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            style={{
                              transform: isExpanded ? "rotate(90deg)" : "rotate(0deg)",
                              transition: "transform 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                            }}
                          >
                            <polyline points="9 18 15 12 9 6" />
                          </svg>
                        </button>
                      )}
                      {isExternal && (
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          style={{ opacity: 0.6, flexShrink: 0, marginLeft: "6px" }}
                        >
                          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                          <polyline points="15 3 21 3 21 9" />
                          <line x1="10" y1="14" x2="21" y2="3" />
                        </svg>
                      )}
                    </>
                  );

                  const itemStyle: React.CSSProperties = isPrimaryCollapsed
                    ? {
                        position: "relative",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: "38px",
                        height: "38px",
                        borderRadius: "7px",
                        background: active ? "var(--bg-hover, rgba(255, 255, 255, 0.08))" : "transparent",
                        border: active ? "1px solid rgba(255, 255, 255, 0.08)" : "1px solid transparent",
                        color: active ? "var(--text-bright, #ffffff)" : "var(--text-secondary)",
                        textDecoration: "none",
                        transition: "all 0.12s ease",
                      }
                    : {
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: isDiscordChannel ? "5px 10px" : "5px 10px 5px 12px",
                        borderRadius: "7px",
                        background: active ? "var(--bg-hover, rgba(255, 255, 255, 0.08))" : "transparent",
                        border: active ? "1px solid rgba(255, 255, 255, 0.08)" : "1px solid transparent",
                        color: active ? "var(--text-bright, #ffffff)" : "var(--text-secondary)",
                        textDecoration: "none",
                        transition: "all 0.12s ease",
                      };

                  const linkEl = isExternal ? (
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={active ? "nav-item active" : "nav-item"}
                      data-active={active ? "true" : "false"}
                      style={itemStyle}
                    >
                      {content}
                    </a>
                  ) : (
                    <Link
                      href={item.href}
                      prefetch={false}
                      onClick={() => {
                        if (hasSubNav && !isExpanded) {
                          setExpandedKey(item.href);
                          try {
                            localStorage.setItem(STORAGE_KEYS.expandedNavSection, item.href);
                          } catch {}
                        }
                      }}
                      className={active ? "nav-item active" : "nav-item"}
                      data-active={active ? "true" : "false"}
                      style={itemStyle}
                    >
                      {content}
                    </Link>
                  );

                  return (
                    <div key={item.href} style={{ width: "100%" }}>
                      <NavTooltip
                        label={item.label}
                        subtitle={item.subtitle}
                        badge={item.badge}
                        enabled={isPrimaryCollapsed}
                      >
                        {linkEl}
                      </NavTooltip>

                      {/* ── Hierarchical Subnavigation Directly Underneath ── */}
                      {hasSubNav && isExpanded && !isPrimaryCollapsed && (
                        <div
                          style={{
                            marginLeft: "19px",
                            paddingLeft: "10px",
                            borderLeft: "1px solid var(--border-subtle, rgba(255, 255, 255, 0.08))",
                            display: "flex",
                            flexDirection: "column",
                            gap: "2px",
                            marginTop: "3px",
                            marginBottom: "6px",
                          }}
                        >
                          {/* Render SubGroups */}
                          {item.subGroups &&
                            item.subGroups.map((group, gIdx) => (
                              <div key={gIdx} style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                                {group.title && (
                                  <div
                                    style={{
                                      fontSize: "10px",
                                      fontWeight: 700,
                                      letterSpacing: "0.06em",
                                      textTransform: "uppercase",
                                      color: "var(--text-dim, #71717a)",
                                      padding: "5px 8px 3px",
                                    }}
                                  >
                                    {group.title}
                                  </div>
                                )}
                                {group.items.map((sub) => {
                                  const isSubActive = isSubItemActive(sub.href);
                                  return (
                                    <Link
                                      key={sub.href}
                                      href={sub.href}
                                      prefetch={false}
                                      ref={isSubActive ? activeItemRef : undefined}
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        padding: "5px 8px",
                                        borderRadius: "6px",
                                        fontSize: "12.5px",
                                        fontWeight: isSubActive ? 600 : 400,
                                        color: isSubActive ? "var(--text-bright, #ffffff)" : "var(--text-secondary, #9ca3af)",
                                        background: isSubActive ? "var(--bg-hover, rgba(255, 255, 255, 0.07))" : "transparent",
                                        borderLeft: isSubActive ? "2px solid var(--accent, #2596be)" : "2px solid transparent",
                                        textDecoration: "none",
                                        transition: "all 0.12s ease",
                                      }}
                                      onMouseEnter={(e) => {
                                        if (!isSubActive) {
                                          e.currentTarget.style.color = "var(--text-primary, #ffffff)";
                                          e.currentTarget.style.background = "var(--bg-hover, rgba(255, 255, 255, 0.04))";
                                        }
                                      }}
                                      onMouseLeave={(e) => {
                                        if (!isSubActive) {
                                          e.currentTarget.style.color = "var(--text-secondary, #9ca3af)";
                                          e.currentTarget.style.background = "transparent";
                                        }
                                      }}
                                    >
                                      <span
                                        style={{
                                          whiteSpace: "nowrap",
                                          overflow: "hidden",
                                          textOverflow: "ellipsis",
                                        }}
                                      >
                                        {sub.label}
                                      </span>
                                      {sub.badge && (
                                        <span
                                          style={{
                                            fontSize: "9.5px",
                                            fontWeight: 700,
                                            padding: "1px 5px",
                                            borderRadius: "8px",
                                            background: "rgba(255, 255, 255, 0.06)",
                                            color: "var(--text-dim)",
                                          }}
                                        >
                                          {sub.badge}
                                        </span>
                                      )}
                                    </Link>
                                  );
                                })}
                              </div>
                            ))}

                          {/* Render Loose SubItems */}
                          {item.subItems &&
                            item.subItems.map((sub) => {
                              const isSubActive = isSubItemActive(sub.href);
                              return (
                                <Link
                                  key={sub.href}
                                  href={sub.href}
                                  prefetch={false}
                                  ref={isSubActive ? activeItemRef : undefined}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    padding: "5px 8px",
                                    borderRadius: "6px",
                                    fontSize: "12.5px",
                                    fontWeight: isSubActive ? 600 : 400,
                                    color: isSubActive ? "var(--text-bright, #ffffff)" : "var(--text-secondary, #9ca3af)",
                                    background: isSubActive ? "var(--bg-hover, rgba(255, 255, 255, 0.07))" : "transparent",
                                    borderLeft: isSubActive ? "2px solid var(--accent, #2596be)" : "2px solid transparent",
                                    textDecoration: "none",
                                    transition: "all 0.12s ease",
                                  }}
                                  onMouseEnter={(e) => {
                                    if (!isSubActive) {
                                      e.currentTarget.style.color = "var(--text-primary, #ffffff)";
                                      e.currentTarget.style.background = "var(--bg-hover, rgba(255, 255, 255, 0.04))";
                                    }
                                  }}
                                  onMouseLeave={(e) => {
                                    if (!isSubActive) {
                                      e.currentTarget.style.color = "var(--text-secondary, #9ca3af)";
                                      e.currentTarget.style.background = "transparent";
                                    }
                                  }}
                                >
                                  <span
                                    style={{
                                      whiteSpace: "nowrap",
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                    }}
                                  >
                                    {sub.label}
                                  </span>
                                  {sub.badge && (
                                    <span
                                      style={{
                                        fontSize: "9.5px",
                                        fontWeight: 700,
                                        padding: "1px 5px",
                                        borderRadius: "8px",
                                        background: "rgba(255, 255, 255, 0.06)",
                                        color: "var(--text-dim)",
                                      }}
                                    >
                                      {sub.badge}
                                    </span>
                                  )}
                                </Link>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* ── Footer ── */}
        <div
          className="sidebar-footer"
          style={{
            borderTop: "1px solid var(--border)",
            padding: isPrimaryCollapsed ? "10px 8px" : "10px 16px",
            display: "flex",
            flexDirection: isPrimaryCollapsed ? "column" : "row",
            alignItems: "center",
            justifyContent: isPrimaryCollapsed ? "center" : "space-between",
            gap: isPrimaryCollapsed ? "6px" : "0",
            flexShrink: 0,
          }}
        >
          <NavTooltip label="Documentation" enabled={isPrimaryCollapsed}>
            <a
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "7px",
                fontSize: "12px",
                color: "var(--text-secondary)",
                textDecoration: "none",
                width: isPrimaryCollapsed ? "34px" : "auto",
                height: isPrimaryCollapsed ? "34px" : "auto",
                borderRadius: "6px",
                transition: "color 0.15s ease",
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z" />
                <path d="M6 6h10" />
                <path d="M6 10h10" />
              </svg>
              {!isPrimaryCollapsed && <span>Docs</span>}
            </a>
          </NavTooltip>

          <div
            style={{
              display: "flex",
              flexDirection: isPrimaryCollapsed ? "column" : "row",
              alignItems: "center",
              gap: isPrimaryCollapsed ? "6px" : "8px",
            }}
          >
            <NavTooltip label="Company Settings" enabled={isPrimaryCollapsed}>
              <Link
                href="/settings"
                prefetch={false}
                className="theme-toggle"
                aria-label="Platform Settings"
                title={isPrimaryCollapsed ? undefined : "Platform Settings"}
                style={{
                  textDecoration: "none",
                  color: pathname === "/settings" ? "var(--accent, #2596be)" : "var(--text-secondary)",
                  borderColor: pathname === "/settings" ? "var(--accent, #2596be)" : "var(--border)",
                }}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </Link>
            </NavTooltip>
            <NavTooltip label="Toggle Theme" enabled={isPrimaryCollapsed}>
              <div>
                <ThemeToggle />
              </div>
            </NavTooltip>
          </div>
        </div>
      </div>
    </aside>
  );
}
