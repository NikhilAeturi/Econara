"use client";

import React, { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { useHierarchy } from "@/context/HierarchyContext";

const VIEW_MODE_KEY = "econara_workspaces_view_mode";

export default function WorkspacesPage() {
  const { workspaces, projects, activeCompanyId, refreshHierarchy } = useHierarchy();
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "box">("list");
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_MODE_KEY);
      if (saved === "list" || saved === "box") {
        setViewMode(saved);
      }
    } catch {
      // Ignore storage errors
    }
    function handleClickOutside(e: MouseEvent) {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setShowFilters(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function handleSetViewMode(mode: "list" | "box") {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }

  const q = search.toLowerCase();
  const filtered = workspaces.filter((ws) => {
    const matchesSearch =
      ws.name.toLowerCase().includes(q) ||
      (ws.description || "").toLowerCase().includes(q) ||
      ws.id.toLowerCase().includes(q);
    const matchesStatus =
      statusFilter === "all"
        ? true
        : statusFilter === "active"
        ? ws.status === "active"
        : ws.status !== "active";
    return matchesSearch && matchesStatus;
  });

  async function handleCreateWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_workspace",
          companyId: activeCompanyId,
          name: newName.trim(),
          description: newDescription.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to create workspace");
      }
      setNewName("");
      setNewDescription("");
      setShowCreate(false);
      await refreshHierarchy();
    } catch (err: any) {
      setError(err?.message || "Failed to create workspace");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "20px" }}>
      {/* ── Top Search Bar + New Button ── */}
      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            gap: "10px",
            padding: "9px 14px",
            borderRadius: "4px",
            border: "1px solid var(--border-subtle)",
            background: "transparent",
          }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ color: "var(--text-dim)", flexShrink: 0 }}
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            type="text"
            placeholder="Search workspaces"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              flex: 1,
              background: "transparent",
              border: "none",
              outline: "none",
              color: "var(--text-primary)",
              fontSize: "13.5px",
            }}
          />
        </div>

        {/* ── List / Box View Switcher ── */}
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            borderRadius: "4px",
            border: "1px solid var(--border-subtle)",
            overflow: "hidden",
          }}
        >
          <button
            type="button"
            onClick={() => handleSetViewMode("list")}
            aria-label="List view"
            title="List view"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "9px 11px",
              border: "none",
              background: viewMode === "list" ? "var(--bg-hover)" : "transparent",
              color: viewMode === "list" ? "var(--text-bright)" : "var(--text-dim)",
              cursor: "pointer",
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="8" y1="6" x2="21" y2="6" />
              <line x1="8" y1="12" x2="21" y2="12" />
              <line x1="8" y1="18" x2="21" y2="18" />
              <line x1="3" y1="6" x2="3.01" y2="6" />
              <line x1="3" y1="12" x2="3.01" y2="12" />
              <line x1="3" y1="18" x2="3.01" y2="18" />
            </svg>
          </button>
          <div style={{ width: "1px", height: "18px", background: "var(--border-subtle)" }} />
          <button
            type="button"
            onClick={() => handleSetViewMode("box")}
            aria-label="Box view"
            title="Box view"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "9px 11px",
              border: "none",
              background: viewMode === "box" ? "var(--bg-hover)" : "transparent",
              color: viewMode === "box" ? "var(--text-bright)" : "var(--text-dim)",
              cursor: "pointer",
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="14" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
            </svg>
          </button>
        </div>

        <div ref={filterRef} style={{ position: "relative" }}>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "9px 14px",
              borderRadius: "4px",
              border: `1px solid ${showFilters || statusFilter !== "all" ? "var(--accent)" : "var(--border-subtle)"}`,
              background: showFilters || statusFilter !== "all" ? "var(--accent-dim)" : "transparent",
              color: showFilters || statusFilter !== "all" ? "var(--accent)" : "var(--text-primary)",
              fontSize: "13px",
              fontWeight: 500,
              cursor: "pointer",
              whiteSpace: "nowrap",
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
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
            </svg>
            <span>Filters</span>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          {showFilters && (
            <div
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                right: 0,
                minWidth: "180px",
                padding: "6px",
                borderRadius: "6px",
                border: "1px solid var(--border-color-light)",
                background: "var(--bg-card-solid)",
                boxShadow: "0 8px 24px rgba(0, 0, 0, 0.35)",
                zIndex: 50,
                display: "flex",
                flexDirection: "column",
                gap: "2px",
              }}
            >
              <div
                style={{
                  padding: "4px 8px 6px",
                  fontSize: "10.5px",
                  fontFamily: "monospace",
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                  color: "var(--text-dim)",
                }}
              >
                Status
              </div>
              {(["all", "active", "inactive"] as const).map((status) => {
                const active = statusFilter === status;
                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => {
                      setStatusFilter(status);
                      setShowFilters(false);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      width: "100%",
                      padding: "7px 10px",
                      borderRadius: "4px",
                      border: "none",
                      background: active ? "var(--accent-dim)" : "transparent",
                      color: active ? "var(--accent)" : "var(--text-primary)",
                      fontSize: "12.5px",
                      fontWeight: active ? 600 : 400,
                      textTransform: "capitalize",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <span>{status}</span>
                    {active && <span>✓</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setShowCreate((v) => !v);
            setError(null);
          }}
          style={{
            padding: "9px 16px",
            borderRadius: "4px",
            border: `1px solid ${showCreate ? "var(--border-subtle)" : "var(--accent)"}`,
            background: showCreate ? "transparent" : "var(--accent)",
            color: showCreate ? "var(--text-primary)" : "#ffffff",
            fontSize: "13px",
            fontWeight: 600,
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {showCreate ? "Cancel" : "+ New"}
        </button>
      </div>

      {/* ── Inline Create Workspace Form ── */}
      {showCreate && (
        <form
          onSubmit={handleCreateWorkspace}
          style={{
            padding: "16px",
            borderRadius: "6px",
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-card-solid)",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-end",
            gap: "12px",
          }}
        >
          <label style={{ flex: "1 1 220px", display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "var(--text-secondary)" }}>
            Workspace Name *
            <input
              type="text"
              required
              placeholder="e.g. APAC Treasury & Logistics"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              style={{
                padding: "8px 10px",
                borderRadius: "4px",
                border: "1px solid var(--border-color-light)",
                background: "var(--bg-primary)",
                color: "var(--text-primary)",
                fontSize: "13px",
                outline: "none",
              }}
            />
          </label>

          <label style={{ flex: "2 1 300px", display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "var(--text-secondary)" }}>
            Domain Description
            <input
              type="text"
              placeholder="Operational domain or business unit scope"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              style={{
                padding: "8px 10px",
                borderRadius: "4px",
                border: "1px solid var(--border-color-light)",
                background: "var(--bg-primary)",
                color: "var(--text-primary)",
                fontSize: "13px",
                outline: "none",
              }}
            />
          </label>

          <button
            type="submit"
            disabled={isSubmitting}
            style={{
              padding: "8px 16px",
              borderRadius: "4px",
              border: "none",
              background: "var(--accent)",
              color: "#ffffff",
              fontSize: "13px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {isSubmitting ? "Creating..." : "Create Workspace"}
          </button>

          {error && (
            <div style={{ width: "100%", fontSize: "12.5px", color: "var(--red)" }}>{error}</div>
          )}
        </form>
      )}

      {/* ── Workspaces List or Box View ── */}
      {viewMode === "list" ? (
        <div style={{ width: "100%", overflowX: "auto" }}>
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              textAlign: "left",
            }}
          >
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                <th style={thStyle}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                    <span>WORKSPACE NAME</span>
                    <span
                      style={{
                        padding: "1px 6px",
                        borderRadius: "4px",
                        background: "var(--bg-hover)",
                        border: "1px solid var(--border-subtle)",
                        color: "var(--text-secondary)",
                        fontSize: "11px",
                        fontWeight: 600,
                      }}
                    >
                      {filtered.length}
                    </span>
                  </span>
                </th>
                <th style={thStyle}>STATUS</th>
                <th style={thStyle}>PROJECTS</th>
                <th style={thStyle}>APPS</th>
                <th style={thStyle}>DOMAIN</th>
                <th style={{ ...thStyle, textAlign: "right", width: "48px" }} />
              </tr>
            </thead>

            <tbody>
              {filtered.map((ws) => {
                const wsProjects = projects.filter((p) => p.workspaceId === ws.id);
                const appsCount = ws.installedApps?.length ?? 0;
                const isActive = ws.status === "active";

                return (
                  <tr
                    key={ws.id}
                    style={{
                      borderBottom: "1px solid var(--border-subtle)",
                      transition: "background 0.15s ease",
                    }}
                  >
                    {/* Workspace Name */}
                    <td style={tdStyle}>
                      <Link
                        href={`/workspaces/${ws.id}`}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "10px",
                          color: "var(--text-bright)",
                          fontSize: "14px",
                          fontWeight: 500,
                          textDecoration: "underline",
                          textUnderlineOffset: "4px",
                          textDecorationColor: "var(--border)",
                        }}
                      >
                        <svg
                          width="15"
                          height="15"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          style={{ color: "var(--text-secondary)", flexShrink: 0 }}
                        >
                          <polygon points="12 2 2 7 12 12 22 7 12 2" />
                          <polyline points="2 17 12 22 22 17" />
                          <polyline points="2 12 12 17 22 12" />
                        </svg>
                        <span>{ws.name}</span>
                      </Link>
                    </td>

                    {/* Status */}
                    <td style={tdStyle}>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "6px",
                          padding: "3px 10px",
                          borderRadius: "4px",
                          fontSize: "12px",
                          fontWeight: 500,
                          background: isActive ? "var(--green-dim)" : "var(--amber-dim)",
                          color: isActive ? "var(--green)" : "var(--amber)",
                        }}
                      >
                        <span>{isActive ? "✓" : "•"}</span>
                        <span style={{ textTransform: "capitalize" }}>{ws.status}</span>
                      </span>
                    </td>

                    {/* Projects */}
                    <td style={tdStyle}>
                      <span style={pillStyle}>
                        {wsProjects.length} {wsProjects.length === 1 ? "Project" : "Projects"}
                      </span>
                    </td>

                    {/* Apps */}
                    <td style={tdStyle}>
                      <span style={pillStyle}>
                        {appsCount} {appsCount === 1 ? "App" : "Apps"}
                      </span>
                    </td>

                    {/* Domain / Description */}
                    <td
                      style={{
                        ...tdStyle,
                        color: "var(--text-secondary)",
                        fontSize: "13px",
                        maxWidth: "360px",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {ws.description || "Operational domain container"}
                    </td>

                    {/* Actions */}
                    <td style={{ ...tdStyle, textAlign: "right" }}>
                      <Link
                        href={`/workspaces/${ws.id}`}
                        aria-label={`Open ${ws.name}`}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          padding: "4px 6px",
                          borderRadius: "4px",
                          color: "var(--text-secondary)",
                          textDecoration: "none",
                        }}
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                          <circle cx="5" cy="12" r="1.75" />
                          <circle cx="12" cy="12" r="1.75" />
                          <circle cx="19" cy="12" r="1.75" />
                        </svg>
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
            gap: "14px",
          }}
        >
          {filtered.map((ws) => {
            const wsProjects = projects.filter((p) => p.workspaceId === ws.id);
            const appsCount = ws.installedApps?.length ?? 0;
            const isActive = ws.status === "active";

            return (
              <Link
                key={ws.id}
                href={`/workspaces/${ws.id}`}
                style={{
                  textDecoration: "none",
                  background: "var(--bg-card-solid)",
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "6px",
                  padding: "18px",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  gap: "14px",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "8px",
                        fontSize: "14.5px",
                        fontWeight: 600,
                        color: "var(--text-bright)",
                      }}
                    >
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        style={{ color: "var(--text-secondary)", flexShrink: 0 }}
                      >
                        <polygon points="12 2 2 7 12 12 22 7 12 2" />
                        <polyline points="2 17 12 22 22 17" />
                        <polyline points="2 12 12 17 22 12" />
                      </svg>
                      <span>{ws.name}</span>
                    </span>

                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "5px",
                        padding: "2px 8px",
                        borderRadius: "4px",
                        fontSize: "11.5px",
                        fontWeight: 500,
                        background: isActive ? "var(--green-dim)" : "var(--amber-dim)",
                        color: isActive ? "var(--green)" : "var(--amber)",
                      }}
                    >
                      <span>{isActive ? "✓" : "•"}</span>
                      <span style={{ textTransform: "capitalize" }}>{ws.status}</span>
                    </span>
                  </div>

                  <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "8px", lineHeight: 1.45 }}>
                    {ws.description || "Operational domain container"}
                  </p>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    borderTop: "1px solid var(--border-subtle)",
                    paddingTop: "12px",
                  }}
                >
                  <span style={pillStyle}>
                    {wsProjects.length} {wsProjects.length === 1 ? "Project" : "Projects"}
                  </span>
                  <span style={pillStyle}>
                    {appsCount} {appsCount === 1 ? "App" : "Apps"}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

const thStyle: React.CSSProperties = {
  padding: "12px 16px",
  fontSize: "11px",
  fontFamily: "monospace",
  fontWeight: 500,
  letterSpacing: "0.06em",
  color: "var(--text-dim)",
  whiteSpace: "nowrap",
};

const tdStyle: React.CSSProperties = {
  padding: "16px",
  verticalAlign: "middle",
  whiteSpace: "nowrap",
};

const pillStyle: React.CSSProperties = {
  display: "inline-block",
  padding: "3px 10px",
  borderRadius: "4px",
  background: "var(--bg-hover)",
  border: "1px solid var(--border-subtle)",
  color: "var(--text-primary)",
  fontSize: "12px",
  fontFamily: "monospace",
};
