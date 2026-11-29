"use client";

import React, { Component, ErrorInfo, ReactNode, useContext, useMemo } from "react";
import type { AppDefinition, EconaraAppContext } from "@/lib/apps/types";
import { createEconaraAppContext } from "@/lib/apps/sdk";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import type { Actor } from "@/lib/kernel/types";
import type { CapBACAuthorityToken } from "@/lib/identity/types";
import { RoleGraph } from "@/lib/identity/role-graph";
import { useCapBACAuth } from "@/context/CapBACAuthContext";

// Reference Plugins
import CrmPipelinePlugin from "./plugins/CrmPipelinePlugin";
import FleetDispatchPlugin from "./plugins/FleetDispatchPlugin";
import TradingTerminalPlugin from "./plugins/TradingTerminalPlugin";

// ── 1. React Error Boundary for Guest Plugins ──

interface ErrorBoundaryProps {
  appId: string;
  appName: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class PluginErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(`[AppPluginContainer] Error caught in plugin '${this.props.appId}':`, error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            padding: "20px",
            borderRadius: "8px",
            background: "rgba(239, 68, 68, 0.05)",
            border: "1px solid rgba(239, 68, 68, 0.3)",
            color: "#fff",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
            <span style={{ fontSize: "18px" }}>⚠️</span>
            <h4 style={{ margin: 0, fontSize: "15px", color: "#ef4444", fontWeight: 650 }}>
              Plugin Runtime Fault: {this.props.appName}
            </h4>
          </div>
          <p style={{ margin: "0 0 12px", fontSize: "13px", color: "var(--text-secondary)" }}>
            The guest plugin encountered an unhandled exception. The host Cockpit remains operational.
          </p>
          <pre
            style={{
              padding: "10px",
              borderRadius: "4px",
              background: "#111",
              fontSize: "12px",
              color: "#f87171",
              overflowX: "auto",
            }}
          >
            {this.state.error?.message || String(this.state.error)}
          </pre>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, error: null })}
            style={{
              marginTop: "10px",
              padding: "5px 12px",
              borderRadius: "4px",
              background: "rgba(255, 255, 255, 0.1)",
              border: "1px solid var(--border)",
              color: "#fff",
              fontSize: "12px",
              cursor: "pointer",
            }}
          >
            Retry Plugin
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

// ── 2. CapBAC Access Denied Banner ──

function CapBACAccessDenied({
  app,
  actorRoles,
}: {
  app: AppDefinition;
  actorRoles: string[];
}) {
  return (
    <div
      style={{
        padding: "20px",
        borderRadius: "8px",
        background: "rgba(239, 68, 68, 0.04)",
        border: "1px solid rgba(239, 68, 68, 0.25)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
        <span style={{ fontSize: "20px" }}>🛡️</span>
        <h4 style={{ margin: 0, fontSize: "15px", color: "#ef4444", fontWeight: 650 }}>
          CapBAC Access Denied
        </h4>
      </div>
      <p style={{ margin: "0 0 10px", fontSize: "13px", color: "var(--text-secondary)" }}>
        Your current actor credentials do not hold the required CapBAC roles to launch{" "}
        <strong style={{ color: "#fff" }}>{app.name}</strong>.
      </p>
      <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>
        <div>Required Roles: <code style={{ color: "var(--accent)" }}>{app.requiredRoles.join(", ") || "None"}</code></div>
        <div style={{ marginTop: "4px" }}>
          Active Roles: <code style={{ color: "#aaa" }}>{actorRoles.join(", ") || "(none)"}</code>
        </div>
      </div>
    </div>
  );
}

// ── 3. Application Disabled Banner ──

function AppDisabledNotice({ app }: { app: AppDefinition }) {
  const isInstalled = app.status === "installed";
  return (
    <div
      style={{
        padding: "20px",
        borderRadius: "8px",
        background: isInstalled ? "rgba(59, 130, 246, 0.05)" : "rgba(245, 158, 11, 0.05)",
        border: `1px solid ${isInstalled ? "rgba(59, 130, 246, 0.25)" : "rgba(245, 158, 11, 0.25)"}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
        <span style={{ fontSize: "20px" }}>{isInstalled ? "📦" : "⏸️"}</span>
        <h4 style={{ margin: 0, fontSize: "15px", color: isInstalled ? "#3b82f6" : "#f59e0b", fontWeight: 650 }}>
          {isInstalled ? "Application Pending Activation" : "Application Suspended"}
        </h4>
      </div>
      <p style={{ margin: 0, fontSize: "13px", color: "var(--text-secondary)" }}>
        <strong style={{ color: "#fff" }}>{app.name}</strong> is currently{" "}
        <span style={{ color: isInstalled ? "#3b82f6" : "#f59e0b", fontWeight: 600 }}>{app.status}</span>. All 5W1H capability executions
        and autonomous workflows are blocked{isInstalled ? " until activated" : ""}.
      </p>
    </div>
  );
}

// ── 4. Main AppPluginContainer Component ──

export interface AppPluginContainerProps {
  app: AppDefinition;
  scope: HierarchyScope;
  actor?: Actor;
  token?: CapBACAuthorityToken | null;
  children?: ReactNode;
}

export default function AppPluginContainer({
  app,
  scope,
  actor: propActor,
  token: propToken,
  children,
}: AppPluginContainerProps) {
  // Resolve actor from auth context if available
  let authContext: any = null;
  try {
    authContext = useCapBACAuth();
  } catch {
    // If rendered outside CapBACAuthProvider, fallback smoothly
  }

  const activeActorId = propActor?.id ?? authContext?.activeActor?.id ?? "actor:root:admin";
  const activeActorName = propActor?.name ?? authContext?.activeActor?.name ?? "Econara Operator";
  const activeRoles: string[] = propActor?.roles ?? authContext?.activeActor?.roles ?? ["*"];
  const activeToken = propToken ?? authContext?.activeToken ?? null;

  // Evaluate CapBAC Access Permission
  const isAuthorized = useMemo(() => {
    if (activeRoles.includes("*") || activeRoles.includes("role:admin") || activeRoles.includes("admin")) {
      return true;
    }
    if (!app.requiredRoles || app.requiredRoles.length === 0) {
      return true;
    }
    return app.requiredRoles.some((reqRole) =>
      activeRoles.some((userRole) => RoleGraph.matchesAction(userRole, reqRole) || userRole === reqRole)
    );
  }, [activeRoles, app.requiredRoles]);

  // Instantiate typed EconaraAppContext
  const appContext = useMemo(() => {
    return createEconaraAppContext({
      app,
      scope,
      user: {
        actorId: activeActorId,
        name: activeActorName,
        roles: activeRoles,
        token: activeToken,
      },
      token: activeToken,
    });
  }, [app, scope, activeActorId, activeActorName, activeRoles, activeToken]);

  // 1. Check Status Gate
  if (app.status !== "active") {
    return <AppDisabledNotice app={app} />;
  }

  // 2. Check CapBAC Access Gate
  if (!isAuthorized) {
    return <CapBACAccessDenied app={app} actorRoles={activeRoles} />;
  }

  // 3. Render plugin wrapped in Error Boundary
  return (
    <PluginErrorBoundary appId={app.id} appName={app.name}>
      {children ? (
        children
      ) : app.id === "app_crm_pipeline" || app.componentSource === "CrmPipelinePlugin" ? (
        <CrmPipelinePlugin context={appContext} />
      ) : app.id === "app_fleet_dispatch" || app.componentSource === "FleetDispatchPlugin" ? (
        <FleetDispatchPlugin context={appContext} />
      ) : app.id === "app_trading_terminal" || app.componentSource === "TradingTerminalPlugin" ? (
        <TradingTerminalPlugin context={appContext} />
      ) : (
        <div
          style={{
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "20px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "10px" }}>
            <span style={{ fontSize: "20px" }}>{app.icon || "⚡"}</span>
            <h3 style={{ fontSize: "16px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
              {app.name}
            </h3>
            <span
              style={{
                fontSize: "11px",
                padding: "2px 6px",
                borderRadius: "4px",
                background: "rgba(16, 185, 129, 0.15)",
                color: "#10b981",
              }}
            >
              v{app.version}
            </span>
          </div>
          <p style={{ fontSize: "13px", color: "var(--text-secondary)", margin: "0 0 12px" }}>
            {app.description || "Third-party BYOC guest plugin running in isolated Econara container."}
          </p>
          <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>
            Source: <code style={{ color: "#aaa" }}>{app.componentSource}</code> • Target: {app.targetScope}
          </div>
        </div>
      )}
    </PluginErrorBoundary>
  );
}
