"use client";

import { useState } from "react";

interface Member {
  name: string;
  email: string;
  role: "Administrator" | "Auditor" | "Engineer" | "Viewer";
  type: "Human" | "Autonomous Agent";
  status: "Active" | "Standby";
}

const MEMBERS: Member[] = [
  { name: "Naganikhil", email: "admin@econara.io", role: "Administrator", type: "Human", status: "Active" },
  { name: "Alex Rivera", email: "alex@econara.io", role: "Engineer", type: "Human", status: "Active" },
  { name: "Elena Miller", email: "elena@econara.io", role: "Auditor", type: "Human", status: "Active" },
  { name: "Devon Thorne", email: "devon@econara.io", role: "Engineer", type: "Human", status: "Active" },
  { name: "SettlementBot-4", email: "agent.settlement@econara.io", role: "Engineer", type: "Autonomous Agent", status: "Active" },
  { name: "CSRD-Auditor-Agent", email: "agent.audit@econara.io", role: "Auditor", type: "Autonomous Agent", status: "Active" },
  { name: "Telemetry-Stream-Daemon", email: "agent.telemetry@econara.io", role: "Engineer", type: "Autonomous Agent", status: "Active" },
];

export default function PeopleAccessPage() {
  const [filterType, setFilterType] = useState<"all" | "Human" | "Autonomous Agent">("all");

  const filtered = MEMBERS.filter((m) => filterType === "all" || m.type === filterType);

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "28px" }}>
      {/* ── Page Header ── */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: "16px" }}>
        <div>
          <h1
            style={{
              fontSize: "24px",
              fontWeight: 700,
              letterSpacing: "-0.02em",
              color: "var(--text-bright, #ffffff)",
              marginBottom: "6px",
            }}
          >
            People & Access
          </h1>
          <p style={{ fontSize: "14px", color: "var(--text-secondary)" }}>
            Teams, agents and permissions: manage collaborative access, autonomous agent privileges, and RBAC policies.
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <button
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "8px 14px",
              borderRadius: "6px",
              background: "var(--accent, #2596be)",
              color: "#ffffff",
              fontSize: "13px",
              fontWeight: 600,
              border: "none",
              cursor: "pointer",
            }}
          >
            <span>+ Invite Member / Agent</span>
          </button>
        </div>
      </div>

      {/* ── Summary Stats ── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
        <div style={{ background: "var(--bg-card, rgba(18, 18, 18, 0.8))", border: "1px solid var(--border)", borderRadius: "10px", padding: "18px" }}>
          <div style={{ fontSize: "12px", color: "var(--text-dim)", textTransform: "uppercase", fontWeight: 600 }}>Total Humans</div>
          <div style={{ fontSize: "26px", fontWeight: 700, color: "var(--text-bright, #fff)", marginTop: "6px" }}>30</div>
          <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "3px" }}>Across 4 enterprise domains</div>
        </div>

        <div style={{ background: "var(--bg-card, rgba(18, 18, 18, 0.8))", border: "1px solid var(--border)", borderRadius: "10px", padding: "18px" }}>
          <div style={{ fontSize: "12px", color: "var(--text-dim)", textTransform: "uppercase", fontWeight: 600 }}>Autonomous AI Agents</div>
          <div style={{ fontSize: "26px", fontWeight: 700, color: "var(--text-bright, #fff)", marginTop: "6px" }}>8</div>
          <div style={{ fontSize: "12px", color: "var(--accent, #2596be)", marginTop: "3px" }}>Active cryptographic credentials</div>
        </div>

        <div style={{ background: "var(--bg-card, rgba(18, 18, 18, 0.8))", border: "1px solid var(--border)", borderRadius: "10px", padding: "18px" }}>
          <div style={{ fontSize: "12px", color: "var(--text-dim)", textTransform: "uppercase", fontWeight: 600 }}>RBAC Roles Defined</div>
          <div style={{ fontSize: "26px", fontWeight: 700, color: "var(--text-bright, #fff)", marginTop: "6px" }}>6</div>
          <div style={{ fontSize: "12px", color: "var(--green, #10b981)", marginTop: "3px" }}>Granular scope enforcement</div>
        </div>
      </div>

      {/* ── Filter Tabs ── */}
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        {(["all", "Human", "Autonomous Agent"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setFilterType(t)}
            style={{
              padding: "6px 12px",
              borderRadius: "6px",
              border: "none",
              background: filterType === t ? "var(--bg-hover, rgba(255, 255, 255, 0.08))" : "transparent",
              color: filterType === t ? "var(--text-primary)" : "var(--text-secondary)",
              fontWeight: filterType === t ? 600 : 450,
              fontSize: "13px",
              cursor: "pointer",
            }}
          >
            {t === "all" ? "All Principals" : t === "Human" ? "Team Members" : "Autonomous Agents"}
          </button>
        ))}
      </div>

      {/* ── Table ── */}
      <div
        style={{
          background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
          border: "1px solid var(--border)",
          borderRadius: "10px",
          padding: "24px",
          overflowX: "auto",
        }}
      >
        <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
          <thead>
            <tr style={{ borderBottom: "1px solid var(--border)", fontSize: "12px", color: "var(--text-dim)", textTransform: "uppercase" }}>
              <th style={{ padding: "10px 12px", paddingLeft: 0 }}>Name & Identity</th>
              <th style={{ padding: "10px 12px" }}>Principal Type</th>
              <th style={{ padding: "10px 12px" }}>RBAC Role</th>
              <th style={{ padding: "10px 12px" }}>Status</th>
              <th style={{ padding: "10px 12px", paddingRight: 0, textAlign: "right" }}>Permissions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((m, idx) => (
              <tr key={idx} style={{ borderBottom: "1px solid var(--border)" }}>
                <td style={{ padding: "14px 12px", paddingLeft: 0 }}>
                  <div style={{ fontSize: "13.5px", fontWeight: 600, color: "var(--text-primary)" }}>{m.name}</div>
                  <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>{m.email}</div>
                </td>
                <td style={{ padding: "14px 12px", fontSize: "13px", color: "var(--text-secondary)" }}>
                  {m.type === "Autonomous Agent" ? "🤖 Autonomous Agent" : "👤 Human User"}
                </td>
                <td style={{ padding: "14px 12px" }}>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 600,
                      padding: "2px 8px",
                      borderRadius: "4px",
                      background: "rgba(37, 150, 190, 0.15)",
                      color: "var(--accent, #2596be)",
                    }}
                  >
                    {m.role}
                  </span>
                </td>
                <td style={{ padding: "14px 12px", fontSize: "12.5px", color: "var(--green, #10b981)" }}>
                  ● {m.status}
                </td>
                <td style={{ padding: "14px 12px", paddingRight: 0, textAlign: "right" }}>
                  <button
                    style={{
                      background: "transparent",
                      border: "1px solid var(--border)",
                      borderRadius: "5px",
                      padding: "5px 10px",
                      color: "var(--text-secondary)",
                      fontSize: "12px",
                      cursor: "pointer",
                    }}
                  >
                    Configure
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
