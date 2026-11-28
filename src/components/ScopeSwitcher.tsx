"use client";

import React, { useState, useRef, useEffect } from "react";
import { useHierarchy } from "@/context/HierarchyContext";
import Modal from "./Modal";

export interface SovereignCompany {
  id: string;
  name: string;
  currencyUnit: string;
  status: "ONLINE" | "STANDBY";
}

const DEFAULT_COMPANIES: SovereignCompany[] = [
  {
    id: "company-atlas",
    name: "Atlas Autonomous Enterprise",
    currencyUnit: "USD",
    status: "ONLINE",
  },
];

export default function ScopeSwitcher() {
  const {
    scope,
    activeCompanyId,
    activeCompanyName,
    activeWorkspaceId,
    activeProjectSlug,
    workspaces,
    projects,
    setCompany,
    setWorkspace,
    setProject,
  } = useHierarchy();

  const [companies, setCompanies] = useState<SovereignCompany[]>(DEFAULT_COMPANIES);
  const [openDropdown, setOpenDropdown] = useState<"company" | "workspace" | "project" | null>(null);
  const [isOnboardOpen, setIsOnboardOpen] = useState(false);

  // Onboard form state
  const [newCompanyId, setNewCompanyId] = useState("");
  const [newCompanyName, setNewCompanyName] = useState("");
  const [newCurrency, setNewCurrency] = useState("USD");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const containerRef = useRef<HTMLDivElement>(null);

  // Load companies
  useEffect(() => {
    async function loadCompanies() {
      try {
        const res = await fetch("/api/runtime?section=tenants");
        if (res.ok) {
          const data = await res.json();
          if (data.tenants && Array.isArray(data.tenants)) {
            const mapped: SovereignCompany[] = data.tenants.map((t: any) => ({
              id: t.companyId || t.id,
              name: t.name || t.companyName || t.companyId,
              currencyUnit: t.currencyUnit || "USD",
              status: "ONLINE",
            }));
            if (mapped.length > 0) {
              setCompanies(mapped);
            }
          }
        }
      } catch {
        // Fallback to default
      }
    }
    loadCompanies();
  }, []);

  // Close dropdown on click outside or Escape
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpenDropdown(null);
      }
    }
    if (openDropdown) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openDropdown]);

  // Current entity resolution
  const currentWorkspace = workspaces.find((w) => w.id === activeWorkspaceId || w.slug === activeWorkspaceId) || workspaces[0];
  const currentProject = projects.find((p) => p.slug === activeProjectSlug || p.id === activeProjectSlug) || projects[0];
  const siblingProjects = workspaces.length > 0 && currentWorkspace
    ? projects.filter((p) => p.workspaceId === currentWorkspace.id)
    : projects;

  async function handleOnboardTenant(e: React.FormEvent) {
    e.preventDefault();
    if (!newCompanyName.trim()) return;
    setIsLoading(true);
    setErrorMsg("");

    const formattedId =
      newCompanyId.trim() ||
      `company-${newCompanyName.toLowerCase().replace(/[^a-z0-9]/g, "-")}`;

    try {
      const res = await fetch("/api/runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "onboard_company",
          newCompanyId: formattedId,
          companyName: newCompanyName.trim(),
          currencyUnit: newCurrency.trim() || "USD",
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to onboard sovereign tenant");
      }

      const newCompany: SovereignCompany = {
        id: data.companyId,
        name: data.companyName,
        currencyUnit: data.currencyUnit,
        status: "ONLINE",
      };

      setCompanies((prev) => [...prev, newCompany]);
      setCompany(newCompany.id);
      setIsOnboardOpen(false);
      setNewCompanyId("");
      setNewCompanyName("");
    } catch (err: any) {
      setErrorMsg(err.message || String(err));
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div
      ref={containerRef}
      className="scope-switcher"
      style={{
        display: "flex",
        alignItems: "center",
        flex: 1,
        minWidth: 0,
        height: "100%",
        padding: "0 8px",
        position: "relative",
        userSelect: "none",
        fontSize: "12px",
      }}
    >
      {/* ── Scope Breadcrumb Trail (always visible, shows current scope hierarchy) ── */}
      <div
        className="scope-trail"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "4px",
          width: "100%",
          minWidth: 0,
          fontSize: "11px",
          color: "var(--text-dim, #71717a)",
          overflow: "hidden",
        }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: "3px", flexShrink: 0 }}>
          <span style={{ fontSize: "14px" }}>🏢</span>
          <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{activeCompanyName}</span>
        </span>
        {(scope === "workspace" || scope === "project") && currentWorkspace && (
          <>
            <span style={{ opacity: 0.4 }}>›</span>
            <span style={{ display: "flex", alignItems: "center", gap: "3px", flexShrink: 0 }}>
              <span style={{ fontSize: "14px" }}>⚡</span>
              <span style={{ color: "var(--text-primary)" }}>{currentWorkspace.name}</span>
            </span>
          </>
        )}
        {scope === "project" && currentProject && (
          <>
            <span style={{ opacity: 0.4 }}>›</span>
            <span style={{ display: "flex", alignItems: "center", gap: "3px", minWidth: 0 }}>
              <span style={{ fontSize: "14px" }}>🎯</span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{currentProject.name}</span>
            </span>
          </>
        )}
      </div>

      {/* ── Company Selector (Always displays full activeCompanyName) ── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          width: "100%",
          minWidth: 0,
        }}
      >
        <button
          type="button"
          onClick={() => setOpenDropdown(openDropdown === "company" ? null : "company")}
          title={activeCompanyName}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "6px",
            background: openDropdown === "company" ? "rgba(255, 255, 255, 0.08)" : "transparent",
            border: "none",
            borderRadius: "4px",
            padding: "5px 6px",
            cursor: "pointer",
            color: "var(--text-primary)",
            fontWeight: 600,
            fontSize: "12px",
            width: "100%",
            minWidth: 0,
            overflow: "hidden",
            transition: "background 0.15s ease",
          }}
        >
          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left" }}>
            {activeCompanyName}
          </span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ opacity: 0.6, flexShrink: 0 }}>
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      </div>

      {/* ── Dropdown: Company Selection ── */}
      {openDropdown === "company" && (
        <div
          style={{
            position: "absolute",
            top: "48px",
            left: "8px",
            width: "240px",
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border, #27272a)",
            borderRadius: "8px",
            boxShadow: "0 10px 25px rgba(0,0,0,0.5)",
            zIndex: 1000,
            padding: "6px",
            animation: "fadeIn 0.15s ease",
          }}
        >
          <div style={{ fontSize: "10.5px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-dim, #71717a)", padding: "6px 8px" }}>
            Companies
          </div>
          {companies.map((comp) => {
            const isSelected = comp.id === activeCompanyId;
            return (
              <button
                key={comp.id}
                type="button"
                onClick={() => {
                  setCompany(comp.id);
                  setOpenDropdown(null);
                }}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 10px",
                  borderRadius: "6px",
                  border: "none",
                  background: isSelected ? "rgba(37, 150, 190, 0.12)" : "transparent",
                  color: isSelected ? "var(--text-bright, #fff)" : "var(--text-primary)",
                  cursor: "pointer",
                  fontSize: "12.5px",
                  fontWeight: isSelected ? 600 : 450,
                  textAlign: "left",
                  marginBottom: "2px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0, flex: 1 }}>
                  <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {comp.name}
                  </div>
                </div>
              </button>
            );
          })}

          <div style={{ height: "1px", background: "var(--border, #27272a)", margin: "6px 0" }} />

          <button
            type="button"
            onClick={() => {
              setOpenDropdown(null);
              setIsOnboardOpen(true);
            }}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              gap: "8px",
              padding: "7px 10px",
              borderRadius: "6px",
              border: "none",
              background: "transparent",
              color: "var(--accent, #2596be)",
              cursor: "pointer",
              fontSize: "12px",
              fontWeight: 500,
            }}
          >
            + New Company
          </button>
        </div>
      )}

      {/* ── Dropdown: Workspace Selection ── */}
      {openDropdown === "workspace" && (
        <div
          style={{
            position: "absolute",
            top: "48px",
            left: "8px",
            width: "240px",
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border, #27272a)",
            borderRadius: "8px",
            boxShadow: "0 10px 25px rgba(0,0,0,0.5)",
            zIndex: 1000,
            padding: "6px",
            animation: "fadeIn 0.15s ease",
          }}
        >
          <div style={{ fontSize: "10.5px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-dim, #71717a)", padding: "6px 8px" }}>
            Workspaces ({workspaces.length})
          </div>
          {workspaces.map((ws) => {
            const isSelected = ws.id === activeWorkspaceId;
            return (
              <button
                key={ws.id}
                type="button"
                onClick={() => {
                  setWorkspace(ws.id);
                  setOpenDropdown(null);
                }}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 10px",
                  borderRadius: "6px",
                  border: "none",
                  background: isSelected ? "rgba(37, 150, 190, 0.12)" : "transparent",
                  color: isSelected ? "var(--text-bright, #fff)" : "var(--text-primary)",
                  cursor: "pointer",
                  fontSize: "12.5px",
                  fontWeight: isSelected ? 600 : 450,
                  textAlign: "left",
                  marginBottom: "2px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                  <span style={{ fontSize: "14px" }}>⚡</span>
                  <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {ws.name}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* ── Dropdown: Project Selection ── */}
      {openDropdown === "project" && (
        <div
          style={{
            position: "absolute",
            top: "48px",
            left: "8px",
            width: "240px",
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border, #27272a)",
            borderRadius: "8px",
            boxShadow: "0 10px 25px rgba(0,0,0,0.5)",
            zIndex: 1000,
            padding: "6px",
            animation: "fadeIn 0.15s ease",
          }}
        >
          <div style={{ fontSize: "10.5px", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-dim, #71717a)", padding: "6px 8px" }}>
            Projects ({siblingProjects.length})
          </div>
          {siblingProjects.map((proj) => {
            const isSelected = proj.slug === activeProjectSlug || proj.id === activeProjectSlug;
            return (
              <button
                key={proj.id}
                type="button"
                onClick={() => {
                  setProject(proj.slug);
                  setOpenDropdown(null);
                }}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 10px",
                  borderRadius: "6px",
                  border: "none",
                  background: isSelected ? "rgba(37, 150, 190, 0.12)" : "transparent",
                  color: isSelected ? "var(--accent, #2596be)" : "var(--text-primary)",
                  cursor: "pointer",
                  fontSize: "12.5px",
                  fontWeight: isSelected ? 600 : 450,
                  textAlign: "left",
                  marginBottom: "2px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                  <span style={{ fontSize: "14px" }}>🎯</span>
                  <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {proj.name}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* ── Modal: Create New Company ── */}
      <Modal
        isOpen={isOnboardOpen}
        onClose={() => setIsOnboardOpen(false)}
        title="Create New Company"
        subtitle="Establish an isolated enterprise runtime, genesis ledger, and dynamic ontology."
      >
        <form onSubmit={handleOnboardTenant} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {errorMsg && (
            <div
              style={{
                padding: "10px 12px",
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.3)",
                borderRadius: "6px",
                color: "#ef4444",
                fontSize: "12px",
              }}
            >
              {errorMsg}
            </div>
          )}

          <div>
            <label
              style={{
                display: "block",
                fontSize: "12px",
                fontWeight: 600,
                color: "var(--text-primary)",
                marginBottom: "6px",
              }}
            >
              Company Name
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Horizon Autonomous Freight Corp"
              value={newCompanyName}
              onChange={(e) => setNewCompanyName(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                background: "var(--bg-input, #1c1c1c)",
                border: "1px solid var(--border)",
                borderRadius: "6px",
                color: "var(--text-primary)",
                fontSize: "13px",
              }}
            />
          </div>

          <div>
            <label
              style={{
                display: "block",
                fontSize: "12px",
                fontWeight: 600,
                color: "var(--text-primary)",
                marginBottom: "6px",
              }}
            >
              Company ID (slug)
            </label>
            <input
              type="text"
              placeholder="company-horizon-freight (optional, auto-generated)"
              value={newCompanyId}
              onChange={(e) => setNewCompanyId(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                background: "var(--bg-input, #1c1c1c)",
                border: "1px solid var(--border)",
                borderRadius: "6px",
                color: "var(--text-primary)",
                fontSize: "13px",
              }}
            />
          </div>

          <div>
            <label
              style={{
                display: "block",
                fontSize: "12px",
                fontWeight: 600,
                color: "var(--text-primary)",
                marginBottom: "6px",
              }}
            >
              Base Currency Unit
            </label>
            <select
              value={newCurrency}
              onChange={(e) => setNewCurrency(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                background: "var(--bg-input, #1c1c1c)",
                border: "1px solid var(--border)",
                borderRadius: "6px",
                color: "var(--text-primary)",
                fontSize: "13px",
              }}
            >
              <option value="USD">USD — United States Dollar</option>
              <option value="EUR">EUR — Euro</option>
              <option value="GBP">GBP — British Pound</option>
              <option value="SGD">SGD — Singapore Dollar</option>
            </select>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "12px" }}>
            <button
              type="button"
              onClick={() => setIsOnboardOpen(false)}
              style={{
                padding: "8px 16px",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                background: "transparent",
                color: "var(--text-secondary)",
                cursor: "pointer",
                fontSize: "13px",
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading || !newCompanyName.trim()}
              style={{
                padding: "8px 18px",
                borderRadius: "6px",
                border: "none",
                background: "var(--accent, #2596be)",
                color: "#ffffff",
                cursor: isLoading ? "wait" : "pointer",
                fontSize: "13px",
                fontWeight: 600,
              }}
            >
              {isLoading ? "Creating Company..." : "Create Company"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
