"use client";

import React from "react";
import Link from "next/link";
import { useHierarchy } from "@/context/HierarchyContext";

export default function ProjectsPage() {
  const { projects, workspaces } = useHierarchy();

  return (
    <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
      {/* Header */}
      <div style={{ marginBottom: "28px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
          <span style={{ fontSize: "24px" }}>🎯</span>
          <h1 style={{ fontSize: "24px", fontWeight: 700, color: "var(--text-bright, #fff)", margin: 0 }}>
            Multiplayer Mission Projects
          </h1>
        </div>
        <p style={{ color: "var(--text-secondary, #9ca3af)", fontSize: "14px", margin: 0 }}>
          Time-bounded operational endeavors and focused execution channels with scoped resource quotas and live presence.
        </p>
      </div>

      {/* Grid of Projects */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(360px, 1fr))",
          gap: "20px",
        }}
      >
        {projects.map((proj) => {
          const parentWs = workspaces.find((w) => w.id === proj.workspaceId);

          return (
            <div
              key={proj.id}
              style={{
                background: "var(--bg-card, #141414)",
                border: "1px solid var(--border, #27272a)",
                borderRadius: "10px",
                padding: "20px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: "16px",
              }}
            >
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ fontSize: "18px" }}>🎯</span>
                    <h2 style={{ fontSize: "16px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
                      {proj.name}
                    </h2>
                  </div>
                  <span
                    style={{
                      fontSize: "10.5px",
                      fontWeight: 700,
                      textTransform: "uppercase",
                      padding: "3px 8px",
                      borderRadius: "12px",
                      background: "rgba(16, 185, 129, 0.15)",
                      color: "#10b981",
                    }}
                  >
                    {proj.health || "healthy"}
                  </span>
                </div>

                <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)", marginBottom: "10px" }}>
                  Workspace: <strong>{parentWs?.name || proj.workspaceId}</strong>
                </div>

                <p style={{ color: "var(--text-secondary, #9ca3af)", fontSize: "13px", lineHeight: "1.5", margin: "0 0 16px" }}>
                  {proj.description || "Active multiplayer execution mission."}
                </p>

                {/* Channels Count */}
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "12px" }}>
                  {proj.channels?.map((ch) => (
                    <span
                      key={ch.id}
                      style={{
                        fontSize: "11px",
                        padding: "2px 8px",
                        borderRadius: "4px",
                        background: "rgba(255, 255, 255, 0.04)",
                        color: "var(--text-secondary)",
                        fontFamily: "monospace",
                      }}
                    >
                      #{ch.slug}
                    </span>
                  ))}
                </div>
              </div>

              {/* Action Button */}
              <Link
                href={`/projects/${proj.slug}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  padding: "9px 16px",
                  borderRadius: "6px",
                  background: "rgba(37, 150, 190, 0.12)",
                  border: "1px solid rgba(37, 150, 190, 0.3)",
                  color: "var(--accent, #2596be)",
                  textDecoration: "none",
                  fontSize: "13px",
                  fontWeight: 600,
                }}
              >
                Open Mission Control
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </Link>
            </div>
          );
        })}
      </div>
    </div>
  );
}
