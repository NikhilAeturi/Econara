"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { ReadonlyURLSearchParams } from "next/navigation";
import {
  Activity,
  CalendarClock,
  GitFork,
  HardDrive,
  History,
  Plus,
  Settings,
  SquarePen,
  Zap,
} from "lucide-react";

export interface AISidebarPanelProps {
  pathname: string;
  searchParams: ReadonlyURLSearchParams | null;
}

function AskBrainIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <defs>
        <linearGradient id="econara-brain-a" x1="4" y1="3" x2="20" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ec4899" />
          <stop offset="50%" stopColor="#a855f7" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      <circle cx="12" cy="6.5" r="3" fill="#ec4899" />
      <circle cx="17.2" cy="9.5" r="3" fill="#a855f7" />
      <circle cx="17.2" cy="14.5" r="3" fill="#6366f1" />
      <circle cx="12" cy="17.5" r="3" fill="#38bdf8" />
      <circle cx="6.8" cy="14.5" r="3" fill="#8b5cf6" />
      <circle cx="6.8" cy="9.5" r="3" fill="#f472b6" />
      <circle cx="12" cy="12" r="2.6" fill="#ffffff" fillOpacity="0.92" />
    </svg>
  );
}

function CreateAgentGlassesIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <defs>
        <linearGradient id="econara-glasses-grad" x1="2" y1="8" x2="22" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ec4899" />
          <stop offset="50%" stopColor="#f43f5e" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      <rect x="2.5" y="8" width="8" height="7" rx="2.5" stroke="url(#econara-glasses-grad)" strokeWidth="2.2" />
      <rect x="13.5" y="8" width="8" height="7" rx="2.5" stroke="url(#econara-glasses-grad)" strokeWidth="2.2" />
      <path d="M10.5 11.5h3" stroke="url(#econara-glasses-grad)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

function ArtifactsHeartIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
      <defs>
        <linearGradient id="econara-ai-artifacts-grad" x1="2" y1="3" x2="22" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ec4899" />
          <stop offset="40%" stopColor="#f59e0b" />
          <stop offset="72%" stopColor="#22c55e" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      <path
        d="M12 20.5s-7.5-4.7-9.3-9.1C1.4 8.2 3.3 4.5 6.9 4.5c2 0 3.7 1.1 5.1 2.9 1.4-1.8 3.1-2.9 5.1-2.9 3.6 0 5.5 3.7 4.2 6.9-1.8 4.4-9.3 9.1-9.3 9.1Z"
        fill="url(#econara-ai-artifacts-grad)"
      />
    </svg>
  );
}

function AllAgentsClusterIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" fill="rgba(255, 255, 255, 0.9)" />
      <circle cx="9.2" cy="9.5" r="2.1" fill="#f97316" />
      <circle cx="14.8" cy="9.5" r="2.1" fill="#ec4899" />
      <circle cx="12" cy="14.5" r="2.3" fill="#3b82f6" />
      <circle cx="7.4" cy="14" r="1.7" fill="#10b981" />
      <circle cx="16.6" cy="14" r="1.7" fill="#8b5cf6" />
    </svg>
  );
}

function ConnectionsGridIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="7" cy="7" r="3" fill="#f97316" />
      <rect x="13.5" y="4" width="6" height="6" rx="1.5" fill="#ec4899" />
      <circle cx="7" cy="17" r="3" fill="#e5e7eb" />
      <path d="M16.5 13.5 20 19.5h-7l3.5-6Z" fill="#22c55e" />
    </svg>
  );
}

export function AISidebarItems({
  pathname,
  searchParams,
}: AISidebarPanelProps) {
  const tab = searchParams?.get("tab") ?? null;

  const primaryItems = [
    {
      key: "ask-brain",
      href: "/chats",
      label: "Ask Brain",
      icon: <AskBrainIcon />,
      active: pathname === "/chats",
      pill: "Planned",
    },
    {
      key: "create-agent",
      href: "/team?tab=agents",
      label: "Create Agent",
      icon: <CreateAgentGlassesIcon />,
      active: false,
      pill: "Planned",
    },
    {
      key: "artifacts",
      href: "/files",
      label: "Artifacts",
      icon: <ArtifactsHeartIcon />,
      active: pathname === "/files",
    },
    {
      key: "skills",
      href: "/capabilities",
      label: "Skills",
      icon: <Zap size={15} strokeWidth={1.85} aria-hidden />,
      active: pathname === "/capabilities",
    },
    {
      key: "workflows",
      href: "/automations",
      label: "Workflows",
      icon: <GitFork size={15} strokeWidth={1.85} aria-hidden />,
      active: pathname === "/automations" && tab !== "scheduled",
      pill: "Beta",
    },
    {
      key: "scheduled",
      href: "/automations?tab=scheduled",
      label: "Scheduled",
      icon: <CalendarClock size={15} strokeWidth={1.85} aria-hidden />,
      active: pathname === "/automations" && tab === "scheduled",
      pill: "Planned",
    },
  ];

  const manageItems = [
    {
      key: "all-agents",
      href: "/team?tab=agents",
      label: "All Agents",
      icon: <AllAgentsClusterIcon />,
      active: pathname === "/team" && tab === "agents",
    },
    {
      key: "activity",
      href: "/security",
      label: "Activity",
      icon: <History size={15} strokeWidth={1.85} aria-hidden />,
      active: pathname === "/security",
    },
    {
      key: "memory",
      href: "/knowledge?tab=institutional-memory",
      label: "Memory",
      icon: <HardDrive size={15} strokeWidth={1.85} aria-hidden />,
      active: pathname === "/knowledge" && tab === "institutional-memory",
    },
    {
      key: "analytics",
      href: "/optimization",
      label: "Analytics",
      icon: <Activity size={15} strokeWidth={1.85} aria-hidden />,
      active: pathname === "/optimization",
    },
    {
      key: "ai-settings",
      href: "/settings",
      label: "AI Settings",
      icon: <Settings size={15} strokeWidth={1.85} aria-hidden />,
      active: pathname === "/settings",
    },
    {
      key: "connections",
      href: "/integrations",
      label: "Connections",
      icon: <ConnectionsGridIcon />,
      active: pathname === "/integrations",
    },
  ];

  return (
    <div className="sidebar-ai-items">
      {primaryItems.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          prefetch={false}
          className={item.active ? "sidebar-nav-item active" : "sidebar-nav-item"}
          data-active={item.active ? "true" : "false"}
        >
          <span className="sidebar-nav-item-main">
            <span className="sidebar-nav-item-icon">{item.icon}</span>
            <span className="sidebar-nav-item-label">{item.label}</span>
          </span>
          {item.pill && <span className="ai-badge-pill">{item.pill}</span>}
        </Link>
      ))}
      <div className="home-group-title" style={{ marginTop: "8px", marginBottom: "2px", paddingLeft: "8px" }}>
        Manage
      </div>
      {manageItems.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          prefetch={false}
          className={item.active ? "sidebar-nav-item active" : "sidebar-nav-item"}
          data-active={item.active ? "true" : "false"}
        >
          <span className="sidebar-nav-item-main">
            <span className="sidebar-nav-item-icon">{item.icon}</span>
            <span className="sidebar-nav-item-label">{item.label}</span>
          </span>
        </Link>
      ))}
    </div>
  );
}

export default function AISidebarPanel({
  pathname,
  searchParams,
}: AISidebarPanelProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const createWrapRef = useRef<HTMLDivElement | null>(null);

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

  const createOptions = [
    { label: "New AI chat", href: "/chats" },
    { label: "New agent", href: "/team?tab=agents" },
    { label: "New workflow", href: "/automations" },
    { label: "New skill", href: "/capabilities" },
  ];

  return (
    <div className="home-sidebar-root">
      {/* ── Header: AI + Create ── */}
      <div className="home-sidebar-header">
        <span className="home-sidebar-title">AI</span>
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
            <div className="home-create-menu" role="menu" aria-label="Create AI item">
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

      {/* ── Scrollable Body ── */}
      <nav className="home-sidebar-scroll sidebar-nav" aria-label="AI navigation">
        <AISidebarItems pathname={pathname} searchParams={searchParams} />
      </nav>
    </div>
  );
}
