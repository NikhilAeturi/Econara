"use client";

import React, { useState } from "react";
import type { Project, Workspace } from "@/lib/hierarchy/types";
import { useCapBACAuth } from "@/context/CapBACAuthContext";

export interface TeamAccessChannelProps {
  project: Project;
  workspace?: Workspace;
}

export default function TeamAccessChannel({ project, workspace }: TeamAccessChannelProps) {
  const { activeActor, checkPermission } = useCapBACAuth();
  const [testAction, setTestAction] = useState("project:settings");

  const bindings = [
    {
      actorName: "Alex Rivera",
      actorId: "actor:human:alex_r",
      roleInWorkspace: "role:finance:treasury_director",
      roleInProject: "role:finance:settlement_agent",
      workspaceLimit: "$50,000.00",
      projectLimit: "$25,000.00",
      permittedActions: ["settlement:execute", "escrow:release", "quota:read"],
      status: "attenuated",
    },
    {
      actorName: "Elena Vance",
      actorId: "actor:human:elena_v",
      roleInWorkspace: "role:executive:board_member",
      roleInProject: "role:project:lead",
      workspaceLimit: "$500,000.00",
      projectLimit: "$100,000.00",
      permittedActions: ["project:settings", "project:admin", "settlement:approve", "roles:bind"],
      status: "attenuated",
    },
    {
      actorName: "Marcus Chen",
      actorId: "actor:human:dev_marcus",
      roleInWorkspace: "role:developer",
      roleInProject: "role:byoc:developer",
      workspaceLimit: "$0.00",
      projectLimit: "$0.00",
      permittedActions: ["byoc:deploy", "byoc:read", "telemetry:inspect"],
      status: "attenuated",
    },
    {
      actorName: "Settlement Agent Alpha",
      actorId: "actor:agent:settlement_alpha",
      roleInWorkspace: "role:agent:autonomous",
      roleInProject: "role:settlement:executor",
      workspaceLimit: "$20,000.00",
      projectLimit: "$20,000.00",
      permittedActions: ["settlement:evaluate", "ledger:append"],
      status: "attenuated",
    },
  ];

  const evalResult = checkPermission(testAction);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {/* ── Monotonic Attenuation Invariant Banner ── */}
      <div
        style={{
          background: "var(--bg-card, #141414)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "20px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "10px", marginBottom: "12px" }}>
          <div>
            <h3 style={{ fontSize: "15px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
              Project Team & Attenuated Role Bindings
            </h3>
            <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)", marginTop: "4px" }}>
              Parent Workspace: {workspace?.name || "Autonomous Fleet Operations"} ({project.workspaceId})
            </div>
          </div>
          <span
            style={{
              fontSize: "11px",
              fontWeight: 600,
              padding: "4px 10px",
              borderRadius: "12px",
              background: "rgba(16, 185, 129, 0.15)",
              color: "#10b981",
              border: "1px solid rgba(16, 185, 129, 0.3)",
            }}
          >
            Attenuation Invariant Enforced
          </span>
        </div>

        <div
          style={{
            padding: "12px 14px",
            background: "rgba(37, 150, 190, 0.05)",
            border: "1px solid rgba(37, 150, 190, 0.2)",
            borderRadius: "6px",
            fontSize: "12px",
            color: "var(--text-secondary)",
            lineHeight: "1.5",
          }}
        >
          <strong style={{ color: "var(--accent, #2596be)" }}>Monotonic Attenuation Law:</strong>{" "}
          Project authority is strictly attenuated from parent workspace roles:{" "}
          <code style={{ color: "#10b981" }}>Actions(P) ⊆ Actions(W)</code> and{" "}
          <code style={{ color: "#10b981" }}>Limit(P) ≤ Limit(W)</code>. An actor cannot execute any action in this project
          without holding an active ancestor binding in the parent workspace.
        </div>
      </div>

      {/* ── Role Bindings Table ── */}
      <div
        style={{
          background: "var(--bg-card, #141414)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "20px",
        }}
      >
        <h4 style={{ fontSize: "14px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: "0 0 14px" }}>
          Active Scoped Role Bindings
        </h4>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {bindings.map((b) => (
            <div
              key={b.actorId}
              style={{
                padding: "12px 16px",
                background: "rgba(255, 255, 255, 0.02)",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
              }}
            >
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={{ fontWeight: 600, color: "var(--text-bright, #fff)", fontSize: "13.5px" }}>
                    {b.actorName}
                  </span>
                  <code style={{ fontSize: "11px", color: "var(--text-dim)" }}>{b.actorId}</code>
                </div>
                <div style={{ fontSize: "12px", color: "var(--accent, #2596be)", marginTop: "3px" }}>
                  Project Role: <code>{b.roleInProject}</code>
                </div>
                <div style={{ fontSize: "11px", color: "var(--text-dim)", marginTop: "2px" }}>
                  Parent Workspace Role: <code>{b.roleInWorkspace}</code>
                </div>
              </div>

              <div style={{ textAlign: "right" }}>
                <div style={{ fontWeight: 600, color: "#10b981", fontSize: "13px" }}>
                  Spend Limit: {b.projectLimit}
                </div>
                <div style={{ fontSize: "10.5px", color: "var(--text-dim)", marginTop: "2px" }}>
                  Attenuated from {b.workspaceLimit}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Live CapBAC Evaluator ── */}
      <div
        style={{
          background: "var(--bg-card, #141414)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "20px",
        }}
      >
        <h4 style={{ fontSize: "14px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: "0 0 12px" }}>
          Live CapBAC Permission Evaluator
        </h4>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          <div style={{ fontSize: "12.5px", color: "var(--text-secondary)" }}>
            Active Actor: <strong style={{ color: "var(--text-bright)" }}>{activeActor?.name || "System"}</strong> (
            <code>{activeActor?.id}</code>)
          </div>
          <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
            <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>Test Action:</span>
            <select
              value={testAction}
              onChange={(e) => setTestAction(e.target.value)}
              style={{
                background: "var(--bg-base, #0a0a0a)",
                color: "var(--text-bright, #fff)",
                border: "1px solid var(--border)",
                borderRadius: "4px",
                padding: "4px 8px",
                fontSize: "12px",
              }}
            >
              <option value="project:settings">project:settings</option>
              <option value="project:admin">project:admin</option>
              <option value="settlement:execute">settlement:execute</option>
              <option value="byoc:deploy">byoc:deploy</option>
              <option value="quota:reclaim">quota:reclaim</option>
            </select>
          </div>
          <span
            style={{
              padding: "4px 10px",
              borderRadius: "10px",
              background: evalResult ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)",
              color: evalResult ? "#10b981" : "#ef4444",
              fontSize: "12px",
              fontWeight: 600,
            }}
          >
            {evalResult ? "✓ Access Granted" : "✕ Access Denied"}
          </span>
        </div>
      </div>
    </div>
  );
}
