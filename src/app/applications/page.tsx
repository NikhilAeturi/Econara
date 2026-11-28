"use client";

import React from "react";

const MOCK_APPS = [
  { id: "app-01", name: "Trading Terminal", category: "Finance", status: "Active", icon: "⚡" },
  { id: "app-02", name: "Dispatch Map", category: "Logistics", status: "Active", icon: "🗺️" },
  { id: "app-03", name: "CRM Pipeline", category: "Sales", status: "Active", icon: "📊" },
  { id: "app-04", name: "Inventory Sync", category: "Operations", status: "Inactive", icon: "📦" },
];

export default function ApplicationsPage() {
  return (
    <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
      <div style={{ marginBottom: "28px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
          <span style={{ fontSize: "24px" }}>⚙️</span>
          <h1 style={{ fontSize: "24px", fontWeight: 700, color: "var(--text-bright, #fff)", margin: 0 }}>
            Applications
          </h1>
        </div>
        <p style={{ color: "var(--text-secondary, #9ca3af)", fontSize: "14px", margin: 0 }}>
          Installed 3rd-party integrations and Bring-Your-Own-Code application packages.
        </p>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
          gap: "16px",
        }}
      >
        {MOCK_APPS.map((app) => (
          <div
            key={app.id}
            style={{
              background: "var(--bg-card, #141414)",
              border: "1px solid var(--border, #27272a)",
              borderRadius: "10px",
              padding: "20px",
              display: "flex",
              flexDirection: "column",
              gap: "12px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <span style={{ fontSize: "28px" }}>{app.icon}</span>
                <div>
                  <div style={{ fontWeight: 600, color: "var(--text-bright, #fff)", fontSize: "14px" }}>
                    {app.name}
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)" }}>{app.category}</div>
                </div>
              </div>
              <span
                style={{
                  fontSize: "11px",
                  fontWeight: 600,
                  padding: "3px 8px",
                  borderRadius: "4px",
                  background: app.status === "Active" ? "rgba(37,150,190,0.15)" : "rgba(255,255,255,0.05)",
                  color: app.status === "Active" ? "#2596be" : "var(--text-dim, #71717a)",
                  border: `1px solid ${app.status === "Active" ? "rgba(37,150,190,0.3)" : "var(--border, #27272a)"}`,
                }}
              >
                {app.status}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
