"use client";

import React, { use, useState, useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useHierarchy } from "@/context/HierarchyContext";
import { type AppDefinition, type AppLifecycleStatus, DEFAULT_REFERENCE_APPS } from "@/lib/apps/types";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import AppPluginContainer from "@/components/apps/AppPluginContainer";
import { useMultiplayerPresence } from "@/hooks/use-multiplayer-presence";
import { MultiplayerAvatarGroup, OccContentionBanner } from "@/components/multiplayer";
import UnifiedFilesExplorer from "@/components/files/UnifiedFilesExplorer";

export default function WorkspaceDetailPage({ params }: { params: Promise<{ wsId: string }> }) {
  const resolvedParams = use(params);
  const wsId = resolvedParams.wsId;
  const searchParams = useSearchParams();
  const currentTab = searchParams?.get("tab") || "overview";

  const { workspaces, projects } = useHierarchy();

  const workspace =
    workspaces.find((w) => w.id === wsId || w.slug === wsId) ||
    workspaces[0] || {
      id: wsId,
      name: "Autonomous Fleet Operations",
      slug: wsId,
      description: "Operational endeavor space",
      status: "active",
      installedApps: ["trading-terminal", "dispatch-map", "crm-pipeline"],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

  const wsProjects = projects.filter((p) => p.workspaceId === workspace.id);

  const presenceScope = useMemo<HierarchyScope>(
    () => ({
      level: "workspace",
      companyId: workspace.companyId || "company-atlas",
      workspaceId: workspace.id,
    }),
    [workspace.companyId, workspace.id]
  );

  const {
    collaborators,
    latestContention,
    clearContention,
    currentActorId,
  } = useMultiplayerPresence({
    scope: presenceScope,
  });

  const [launchedAppId, setLaunchedAppId] = useState<string | null>(null);
  const [appStatuses, setAppStatuses] = useState<Record<string, AppLifecycleStatus>>({});

  const handleToggleApp = async (id: string) => {
    const current = appStatuses[id] || DEFAULT_REFERENCE_APPS[id]?.status || "active";
    const nextStatus: AppLifecycleStatus = current === "active" ? "disabled" : "active";
    setAppStatuses((prev) => ({ ...prev, [id]: nextStatus }));
    try {
      await fetch(`/api/apps/${id}/toggle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: nextStatus === "active" ? "enable" : "disable" }),
      });
    } catch {}
  };

  const tabs = [
    { id: "overview", label: "Overview & Health", icon: "📊" },
    { id: "projects", label: `Projects (${wsProjects.length})`, icon: "🎯" },
    { id: "knowledge", label: "Knowledge", icon: "🧠" },
    { id: "team", label: "Teams & Agents", icon: "👥" },
    { id: "performance", label: "Performance", icon: "⚡" },
    { id: "resources", label: "Resources & Quotas", icon: "⚖️" },
    { id: "files", label: "Files", icon: "📄" },
    { id: "apps", label: `Applications (${workspace.installedApps?.length ?? 0})`, icon: "🧩" },
    { id: "permissions", label: "Permissions & Policies", icon: "🛡️" },
    { id: "activity", label: "Activity", icon: "📜" },
    { id: "settings", label: "Workspace Settings", icon: "⚙️" },
  ];

  return (
    <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
      {/* ── Header ── */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          marginBottom: "20px",
          gap: "16px",
          flexWrap: "wrap",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
            <span style={{ fontSize: "24px" }}>⚡</span>
            <h1 style={{ fontSize: "22px", fontWeight: 700, color: "var(--text-bright, #fff)", margin: 0 }}>
              {workspace.name}
            </h1>
            <span
              style={{
                fontSize: "10.5px",
                fontWeight: 700,
                textTransform: "uppercase",
                padding: "3px 8px",
                borderRadius: "12px",
                background: workspace.status === "active" ? "rgba(16, 185, 129, 0.15)" : "rgba(234, 179, 8, 0.15)",
                color: workspace.status === "active" ? "#10b981" : "#eab308",
              }}
            >
              {workspace.status}
            </span>
          </div>
          <p style={{ color: "var(--text-secondary, #9ca3af)", fontSize: "13.5px", margin: 0 }}>
            {workspace.description}
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <MultiplayerAvatarGroup
            collaborators={collaborators}
            currentActorId={currentActorId}
          />
          <Link
            href="/workspaces"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              padding: "7px 14px",
              borderRadius: "6px",
              background: "rgba(255, 255, 255, 0.05)",
              border: "1px solid var(--border)",
              color: "var(--text-secondary)",
              textDecoration: "none",
              fontSize: "12.5px",
            }}
          >
            ← All Workspaces
          </Link>
        </div>
      </div>

      {/* ── Real-Time OCC Contention Alert Banner ── */}
      <OccContentionBanner
        contention={latestContention}
        onDismiss={clearContention}
      />

      {/* ── Sub-navigation Tabs ── */}
      <div
        style={{
          display: "flex",
          gap: "6px",
          borderBottom: "1px solid var(--border)",
          paddingBottom: "8px",
          marginBottom: "24px",
          overflowX: "auto",
        }}
      >
        {tabs.map((tab) => {
          const isActive = currentTab === tab.id;
          return (
            <Link
              key={tab.id}
              href={`/workspaces/${wsId}?tab=${tab.id}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                padding: "8px 14px",
                borderRadius: "6px",
                background: isActive ? "rgba(37, 150, 190, 0.15)" : "transparent",
                border: isActive ? "1px solid rgba(37, 150, 190, 0.3)" : "1px solid transparent",
                color: isActive ? "var(--text-bright, #fff)" : "var(--text-secondary)",
                textDecoration: "none",
                fontSize: "13px",
                fontWeight: isActive ? 600 : 450,
                whiteSpace: "nowrap",
                transition: "all 0.12s ease",
              }}
            >
              <span>{tab.icon}</span>
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>

      {/* ── Tab Content ── */}
      {currentTab === "overview" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          {/* Quick Metrics */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px" }}>
            <div style={{ background: "var(--bg-card, #141414)", border: "1px solid var(--border)", borderRadius: "8px", padding: "16px" }}>
              <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)", marginBottom: "6px" }}>Active Projects</div>
              <div style={{ fontSize: "24px", fontWeight: 700, color: "var(--text-bright, #fff)" }}>{wsProjects.length}</div>
              <div style={{ fontSize: "12px", color: "#10b981", marginTop: "4px" }}>Multiplayer mission spaces active</div>
            </div>
            <div style={{ background: "var(--bg-card, #141414)", border: "1px solid var(--border)", borderRadius: "8px", padding: "16px" }}>
              <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)", marginBottom: "6px" }}>Installed BYOC Apps</div>
              <div style={{ fontSize: "24px", fontWeight: 700, color: "var(--text-bright, #fff)" }}>{workspace.installedApps?.length ?? 0}</div>
              <div style={{ fontSize: "12px", color: "var(--accent, #2596be)", marginTop: "4px" }}>Plugins ready</div>
            </div>
            <div style={{ background: "var(--bg-card, #141414)", border: "1px solid var(--border)", borderRadius: "8px", padding: "16px" }}>
              <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)", marginBottom: "6px" }}>Conservation Invariant</div>
              <div style={{ fontSize: "20px", fontWeight: 700, color: "#10b981" }}>|ε| ≤ 10⁻⁹</div>
              <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "4px" }}>Strict stock balance checked</div>
            </div>
          </div>

          {/* Projects inside this Workspace */}
          <div style={{ background: "var(--bg-card, #141414)", border: "1px solid var(--border)", borderRadius: "8px", padding: "20px" }}>
            <h3 style={{ fontSize: "15px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: "0 0 14px" }}>
              Mission Projects
            </h3>
            {wsProjects.length === 0 ? (
              <p style={{ color: "var(--text-secondary)", fontSize: "13px" }}>No projects registered yet in this workspace.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {wsProjects.map((p) => (
                  <Link
                    key={p.id}
                    href={`/projects/${p.slug}`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "12px 16px",
                      borderRadius: "6px",
                      background: "rgba(255, 255, 255, 0.02)",
                      border: "1px solid rgba(255, 255, 255, 0.05)",
                      color: "var(--text-primary)",
                      textDecoration: "none",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                      <span style={{ fontSize: "16px" }}>🎯</span>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: "13.5px", color: "var(--text-bright, #fff)" }}>{p.name}</div>
                        <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)" }}>{p.description}</div>
                      </div>
                    </div>
                    <span style={{ fontSize: "11px", color: "var(--accent, #2596be)", fontWeight: 550 }}>Open Mission Control →</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {currentTab === "projects" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3 style={{ fontSize: "16px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
              Workspace Projects ({wsProjects.length})
            </h3>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "16px" }}>
            {wsProjects.map((p) => (
              <div
                key={p.id}
                style={{
                  background: "var(--bg-card, #141414)",
                  border: "1px solid var(--border)",
                  borderRadius: "8px",
                  padding: "16px",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  gap: "12px",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
                    <span>🎯</span>
                    <h4 style={{ margin: 0, fontSize: "14.5px", fontWeight: 600, color: "var(--text-bright, #fff)" }}>{p.name}</h4>
                  </div>
                  <p style={{ margin: 0, fontSize: "12.5px", color: "var(--text-secondary)", lineHeight: "1.4" }}>{p.description}</p>
                </div>
                <Link
                  href={`/projects/${p.slug}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "8px",
                    borderRadius: "5px",
                    background: "rgba(37, 150, 190, 0.12)",
                    color: "var(--accent, #2596be)",
                    fontSize: "12.5px",
                    fontWeight: 600,
                    textDecoration: "none",
                  }}
                >
                  Enter Project Mission Control →
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {currentTab === "resources" && (
        <div style={{ background: "var(--bg-card, #141414)", border: "1px solid var(--border)", borderRadius: "8px", padding: "20px" }}>
          <h3 style={{ fontSize: "15px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: "0 0 16px" }}>
            Carved-Out Quotas & Capacity Health
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "12px", background: "rgba(255, 255, 255, 0.02)", borderRadius: "6px", border: "1px solid var(--border)" }}>
              <div>
                <div style={{ fontWeight: 600, color: "var(--text-bright, #fff)", fontSize: "13.5px" }}>USD Escrow Allocation</div>
                <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)" }}>Parent Company → {workspace.name}</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontWeight: 700, color: "#10b981", fontSize: "15px" }}>$50,000.00 USD</div>
                <div style={{ fontSize: "11px", color: "var(--text-dim)" }}>Sub-allocated: $20,000.00</div>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "12px", background: "rgba(255, 255, 255, 0.02)", borderRadius: "6px", border: "1px solid var(--border)" }}>
              <div>
                <div style={{ fontWeight: 600, color: "var(--text-bright, #fff)", fontSize: "13.5px" }}>H100 GPU Compute Hours</div>
                <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)" }}>Parent Company → {workspace.name}</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontWeight: 700, color: "var(--accent, #2596be)", fontSize: "15px" }}>400.00 Hrs</div>
                <div style={{ fontSize: "11px", color: "var(--text-dim)" }}>Sub-allocated: 150.00 Hrs</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {currentTab === "apps" && (
        <div style={{ background: "var(--bg-card, #141414)", border: "1px solid var(--border)", borderRadius: "8px", padding: "20px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
            <h3 style={{ fontSize: "15px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
              Installed BYOC Apps ({workspace.installedApps?.length ?? 0})
            </h3>
            <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>
              Isolated guest plugins running under CapBAC bounds
            </span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "14px", marginBottom: launchedAppId ? "20px" : 0 }}>
            {workspace.installedApps?.map((appStr) => {
              const canonicalId =
                appStr === "trading-terminal"
                  ? "app_trading_terminal"
                  : appStr === "dispatch-map"
                  ? "app_fleet_dispatch"
                  : appStr === "crm-pipeline"
                  ? "app_crm_pipeline"
                  : appStr;

              const appDef: AppDefinition = DEFAULT_REFERENCE_APPS[canonicalId] || {
                id: canonicalId,
                name: appStr.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
                version: "1.0.0",
                author: "BYOC Verified Partner",
                icon: "⚡",
                description: "Verified 3rd-party BYOC plug-in operating under CapBAC bounds.",
                targetScope: "workspace",
                requiredRoles: [],
                requiredCapabilities: [],
                componentSource: appStr,
                status: "active",
                integrityHash: `sha256-ws-${canonicalId}`,
                installedAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };

              const currentStatus = appStatuses[canonicalId] || appDef.status;
              const isLaunched = launchedAppId === canonicalId;

              return (
                <div
                  key={appStr}
                  style={{
                    padding: "16px",
                    borderRadius: "6px",
                    border: `1px solid ${isLaunched ? "var(--accent, #38bdf8)" : "var(--border)"}`,
                    background: "rgba(255, 255, 255, 0.02)",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                  }}
                >
                  <div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <span style={{ fontSize: "18px" }}>{appDef.icon || "⚡"}</span>
                        <div style={{ fontWeight: 600, color: "var(--text-bright, #fff)", fontSize: "14px" }}>
                          {appDef.name}
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: "10.5px",
                          padding: "2px 6px",
                          borderRadius: "4px",
                          background: currentStatus === "active" ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)",
                          color: currentStatus === "active" ? "#10b981" : "#ef4444",
                          fontWeight: 600,
                        }}
                      >
                        {currentStatus.toUpperCase()}
                      </span>
                    </div>

                    <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)", lineHeight: "1.4", marginBottom: "14px" }}>
                      {appDef.description || "Verified 3rd-party BYOC plug-in operating under CapBAC bounds."}
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "auto" }}>
                    <button
                      type="button"
                      onClick={() => handleToggleApp(canonicalId)}
                      style={{
                        padding: "5px 10px",
                        borderRadius: "4px",
                        background: "rgba(255, 255, 255, 0.05)",
                        border: "1px solid var(--border)",
                        color: "var(--text-secondary)",
                        fontSize: "11px",
                        cursor: "pointer",
                      }}
                    >
                      {currentStatus === "active" ? "Disable" : "Enable"}
                    </button>

                    <button
                      type="button"
                      onClick={() => setLaunchedAppId(isLaunched ? null : canonicalId)}
                      style={{
                        padding: "5px 12px",
                        borderRadius: "4px",
                        background: isLaunched ? "rgba(239, 68, 68, 0.2)" : "var(--accent, #2563eb)",
                        color: "#fff",
                        border: "none",
                        fontSize: "11px",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {isLaunched ? "Close Console" : "Launch Plugin"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live App Plugin Container mount */}
          {launchedAppId && (() => {
            const launchedAppDef: AppDefinition = DEFAULT_REFERENCE_APPS[launchedAppId] || {
              id: launchedAppId,
              name: launchedAppId.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
              version: "1.0.0",
              author: "BYOC Verified Partner",
              icon: "⚡",
              description: "Verified 3rd-party BYOC plug-in operating under CapBAC bounds.",
              targetScope: "workspace",
              requiredRoles: [],
              requiredCapabilities: [],
              componentSource: launchedAppId,
              status: appStatuses[launchedAppId] || "active",
              integrityHash: `sha256-ws-${launchedAppId}`,
              installedAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };

            const wsScope: HierarchyScope = {
              level: "workspace",
              companyId: workspace.companyId || "company-atlas",
              workspaceId: workspace.id,
            };

            return (
              <div style={{ marginTop: "16px", borderTop: "1px solid var(--border)", paddingTop: "16px" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
                  <h4 style={{ margin: 0, fontSize: "14px", color: "var(--text-bright, #fff)" }}>
                    Live Container: {launchedAppDef.name}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setLaunchedAppId(null)}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "var(--text-dim)",
                      cursor: "pointer",
                      fontSize: "12px",
                    }}
                  >
                    ✕ Close Console
                  </button>
                </div>
                <AppPluginContainer
                  app={{ ...launchedAppDef, status: appStatuses[launchedAppId] || launchedAppDef.status }}
                  scope={wsScope}
                />
              </div>
            );
          })()}
        </div>
      )}

      {currentTab === "team" && (
        <div style={{ background: "var(--bg-card, #141414)", border: "1px solid var(--border)", borderRadius: "8px", padding: "20px" }}>
          <h3 style={{ fontSize: "15px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: "0 0 16px" }}>
            Team & CapBAC Role Bindings
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "12px", background: "rgba(255, 255, 255, 0.02)", borderRadius: "6px", border: "1px solid var(--border)" }}>
              <div>
                <div style={{ fontWeight: 600, color: "var(--text-bright, #fff)", fontSize: "13.5px" }}>Alex Rivera</div>
                <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)" }}>actor:human:alex_r</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <span style={{ fontSize: "11px", padding: "3px 8px", borderRadius: "10px", background: "rgba(37, 150, 190, 0.15)", color: "var(--accent)" }}>
                  role:finance:treasury_director
                </span>
                <div style={{ fontSize: "11px", color: "var(--text-dim)", marginTop: "4px" }}>Limit: $50,000</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {currentTab === "settings" && (
        <div style={{ background: "var(--bg-card, #141414)", border: "1px solid var(--border)", borderRadius: "8px", padding: "20px" }}>
          <h3 style={{ fontSize: "15px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: "0 0 16px" }}>
            Workspace Domain Settings
          </h3>
          <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
            <div><strong>Workspace ID:</strong> <code>{workspace.id}</code></div>
            <div style={{ marginTop: "6px" }}><strong>Slug:</strong> <code>{workspace.slug}</code></div>
            <div style={{ marginTop: "6px" }}><strong>Company ID:</strong> <code>{workspace.companyId}</code></div>
            <div style={{ marginTop: "6px" }}><strong>Created At:</strong> {new Date(workspace.createdAt).toLocaleString()}</div>
          </div>
        </div>
      )}

      {currentTab === "files" && (
        <UnifiedFilesExplorer
          scopeLevel="workspace"
          companyId={workspace.companyId}
          workspaceId={workspace.id}
          compact
        />
      )}

      {(currentTab === "knowledge" ||
        currentTab === "performance" ||
        currentTab === "permissions" ||
        currentTab === "activity") && (
        <div style={{ background: "var(--bg-card, #141414)", border: "1px solid var(--border)", borderRadius: "8px", padding: "20px" }}>
          <h3 style={{ fontSize: "15px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: "0 0 8px", textTransform: "capitalize" }}>
            {currentTab === "permissions" ? "Permissions & Policies" : currentTab}
          </h3>
          <p style={{ fontSize: "13px", color: "var(--text-secondary)", margin: 0 }}>
            Scoped {currentTab} view for <strong>{workspace.name}</strong>.
          </p>
        </div>
      )}
    </div>
  );
}
