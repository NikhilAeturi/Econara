"use client";

import React from "react";
import type { Project, Workspace } from "@/lib/hierarchy/types";

export interface MissionControlChannelProps {
  project: Project;
  workspace?: Workspace;
}

export default function MissionControlChannel({ project, workspace }: MissionControlChannelProps) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {/* ── Mission Control Vitals Header ── */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
          gap: "16px",
        }}
      >
        {/* OCC Concurrency Health */}
        <div
          style={{
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "16px",
          }}
        >
          <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)", marginBottom: "6px" }}>
            OCC Concurrency Health
          </div>
          <div style={{ fontSize: "20px", fontWeight: 700, color: "#10b981" }}>
            0 Conflicts (0.00%)
          </div>
          <div style={{ fontSize: "11.5px", color: "var(--text-secondary)", marginTop: "4px" }}>
            Bernstein disjoint: W_A ∩ (R_B ∪ W_B) = ∅
          </div>
        </div>

        {/* Live Presence */}
        <div
          style={{
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "16px",
          }}
        >
          <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)", marginBottom: "6px" }}>
            Live Presence
          </div>
          <div style={{ fontSize: "20px", fontWeight: 700, color: "var(--text-bright, #fff)" }}>
            3 Autonomous Agents
          </div>
          <div style={{ fontSize: "11.5px", color: "var(--accent, #2596be)", marginTop: "4px" }}>
            Active in execution ring
          </div>
        </div>

        {/* Escrow Reserve Status */}
        <div
          style={{
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "16px",
          }}
        >
          <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)", marginBottom: "6px" }}>
            Escrow Reserve Status
          </div>
          <div style={{ fontSize: "20px", fontWeight: 700, color: "#10b981" }}>
            $20,000.00 USD
          </div>
          <div style={{ fontSize: "11.5px", color: "var(--text-secondary)", marginTop: "4px" }}>
            Bilateral commitment active
          </div>
        </div>

        {/* Invariant Conservation Status */}
        <div
          style={{
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "16px",
          }}
        >
          <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)", marginBottom: "6px" }}>
            Conservation Invariant
          </div>
          <div style={{ fontSize: "20px", fontWeight: 700, color: "#10b981" }}>
            |ε| &lt; 10⁻⁹
          </div>
          <div style={{ fontSize: "11.5px", color: "var(--text-secondary)", marginTop: "4px" }}>
            C_tot = C_avail + C_res (Verified)
          </div>
        </div>
      </div>

      {/* ── Autonomous Agent Presence Indicators ── */}
      <div
        style={{
          background: "var(--bg-card, #141414)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "20px",
        }}
      >
        <h3
          style={{
            fontSize: "15px",
            fontWeight: 650,
            color: "var(--text-bright, #fff)",
            margin: "0 0 14px",
          }}
        >
          Autonomous Agent Roster & Presence
        </h3>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
            gap: "12px",
          }}
        >
          <div
            style={{
              padding: "12px 14px",
              background: "rgba(255, 255, 255, 0.02)",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: "13px", color: "var(--text-bright, #fff)" }}>
                settlement_agent_alpha
              </div>
              <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)" }}>
                Evaluating bilateral SLA fulfillment against Ed25519 contract
              </div>
            </div>
            <span
              style={{
                fontSize: "11px",
                fontWeight: 600,
                padding: "3px 8px",
                borderRadius: "10px",
                background: "rgba(16, 185, 129, 0.15)",
                color: "#10b981",
              }}
            >
              Active
            </span>
          </div>

          <div
            style={{
              padding: "12px 14px",
              background: "rgba(255, 255, 255, 0.02)",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: "13px", color: "var(--text-bright, #fff)" }}>
                fuel_optimizer_beta
              </div>
              <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)" }}>
                Evaluating bunker fuel curves and waypoint deviations
              </div>
            </div>
            <span
              style={{
                fontSize: "11px",
                fontWeight: 600,
                padding: "3px 8px",
                borderRadius: "10px",
                background: "rgba(37, 150, 190, 0.15)",
                color: "var(--accent, #2596be)",
              }}
            >
              Active
            </span>
          </div>

          <div
            style={{
              padding: "12px 14px",
              background: "rgba(255, 255, 255, 0.02)",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: "13px", color: "var(--text-bright, #fff)" }}>
                escrow_monitor_gamma
              </div>
              <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)" }}>
                Monitoring State Footprint OCC lock on stock:capacity:usd-escrow
              </div>
            </div>
            <span
              style={{
                fontSize: "11px",
                fontWeight: 600,
                padding: "3px 8px",
                borderRadius: "10px",
                background: "rgba(245, 158, 11, 0.15)",
                color: "#f59e0b",
              }}
            >
              Monitoring
            </span>
          </div>
        </div>
      </div>

      {/* ── Real-Time Multiplayer Activity Feed ── */}
      <div
        style={{
          background: "var(--bg-card, #141414)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "20px",
        }}
      >
        <h3
          style={{
            fontSize: "15px",
            fontWeight: 650,
            color: "var(--text-bright, #fff)",
            margin: "0 0 14px",
          }}
        >
          Live Multiplayer Presence & Activity
        </h3>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 14px",
              background: "rgba(255, 255, 255, 0.02)",
              borderRadius: "6px",
              border: "1px solid var(--border)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "#10b981" }} />
              <div>
                <div style={{ fontWeight: 600, fontSize: "13px", color: "var(--text-bright, #fff)" }}>
                  Settlement Agent <code style={{ fontSize: "12px" }}>settlement_agent_alpha</code>
                </div>
                <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)" }}>
                  Evaluated SLA telematic fulfillment against Ed25519 contract
                </div>
              </div>
            </div>
            <span style={{ fontSize: "11.5px", color: "var(--text-dim)" }}>Just now</span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 14px",
              background: "rgba(255, 255, 255, 0.02)",
              borderRadius: "6px",
              border: "1px solid var(--border)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "var(--accent, #2596be)" }} />
              <div>
                <div style={{ fontWeight: 600, fontSize: "13px", color: "var(--text-bright, #fff)" }}>
                  OCC State Footprint Monitor
                </div>
                <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)" }}>
                  Acquired reservation footprint <code style={{ fontSize: "12px" }}>stock:capacity:usd-escrow</code>
                </div>
              </div>
            </div>
            <span style={{ fontSize: "11.5px", color: "var(--text-dim)" }}>2m ago</span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 14px",
              background: "rgba(255, 255, 255, 0.02)",
              borderRadius: "6px",
              border: "1px solid var(--border)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "#a855f7" }} />
              <div>
                <div style={{ fontWeight: 600, fontSize: "13px", color: "var(--text-bright, #fff)" }}>
                  Ledger Block #8491 Signed
                </div>
                <div style={{ fontSize: "11.5px", color: "var(--text-dim, #71717a)" }}>
                  Append-only RFC 8785 canonical hash committed to cryptographic ledger
                </div>
              </div>
            </div>
            <span style={{ fontSize: "11.5px", color: "var(--text-dim)" }}>5m ago</span>
          </div>
        </div>
      </div>
    </div>
  );
}
