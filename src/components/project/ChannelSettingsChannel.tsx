"use client";

import React, { useState } from "react";
import type { Project, ProjectChannelConfig } from "@/lib/hierarchy/types";
import { useHierarchy } from "@/context/HierarchyContext";
import { useCapBACAuth } from "@/context/CapBACAuthContext";

export interface ChannelSettingsChannelProps {
  project: Project;
  onChannelsUpdated?: (channels: ProjectChannelConfig[]) => void;
}

export default function ChannelSettingsChannel({ project, onChannelsUpdated }: ChannelSettingsChannelProps) {
  const { updateProjectChannels } = useHierarchy();
  const { activeActor, checkPermission } = useCapBACAuth();

  // CapBAC role authorization check: requires project:settings or admin/lead role
  const isAuthorized = checkPermission("project:settings", [
    "role:project:lead",
    "role:workspace:owner",
    "role:admin",
    "admin",
    "owner",
    "*",
  ]);

  const [channels, setChannels] = useState<ProjectChannelConfig[]>(
    project.channels && project.channels.length > 0 ? [...project.channels] : []
  );
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const handleToggle = (id: string) => {
    if (!isAuthorized) return;
    setChannels((prev) =>
      prev.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c))
    );
  };

  const handleMoveUp = (index: number) => {
    if (!isAuthorized || index <= 0) return;
    setChannels((prev) => {
      const copy = [...prev];
      const temp = copy[index - 1];
      copy[index - 1] = copy[index];
      copy[index] = temp;
      return copy.map((c, idx) => ({ ...c, order: idx }));
    });
  };

  const handleMoveDown = (index: number) => {
    if (!isAuthorized || index >= channels.length - 1) return;
    setChannels((prev) => {
      const copy = [...prev];
      const temp = copy[index + 1];
      copy[index + 1] = copy[index];
      copy[index] = temp;
      return copy.map((c, idx) => ({ ...c, order: idx }));
    });
  };

  const handleNameChange = (id: string, newName: string) => {
    if (!isAuthorized) return;
    setChannels((prev) =>
      prev.map((c) => (c.id === id ? { ...c, name: newName } : c))
    );
  };

  const handleSave = async () => {
    if (!isAuthorized) return;
    setIsSaving(true);
    setStatusMessage(null);

    try {
      const normalized = channels.map((c, idx) => ({ ...c, order: idx }));
      const updated = await updateProjectChannels(project.id, normalized);
      if (updated && updated.channels) {
        setChannels(updated.channels);
      }
      onChannelsUpdated?.(normalized);
      setStatusMessage({
        type: "success",
        text: "Project channel configuration saved and cryptographically logged.",
      });
    } catch (err: any) {
      setStatusMessage({
        type: "error",
        text: err?.message || "Failed to persist channel configuration.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {/* ── Channel Configuration Card ── */}
      <div
        style={{
          background: "var(--bg-card, #141414)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "20px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "16px", flexWrap: "wrap", gap: "10px" }}>
          <div>
            <h3 style={{ fontSize: "16px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
              Discord-Style Channel Configuration
            </h3>
            <div style={{ fontSize: "12.5px", color: "var(--text-dim, #71717a)", marginTop: "4px" }}>
              Enable, disable, reorder, and customize standard primitives and BYOC app channels.
            </div>
          </div>

          {isAuthorized && (
            <button
              onClick={handleSave}
              disabled={isSaving}
              style={{
                padding: "8px 16px",
                fontSize: "12.5px",
                fontWeight: 650,
                background: isSaving ? "rgba(255, 255, 255, 0.1)" : "var(--accent, #2596be)",
                color: "#fff",
                border: "none",
                borderRadius: "5px",
                cursor: isSaving ? "wait" : "pointer",
              }}
            >
              {isSaving ? "Saving..." : "Save Channel Layout"}
            </button>
          )}
        </div>

        {/* CapBAC Unauthorized Warning Banner */}
        {!isAuthorized && (
          <div
            style={{
              padding: "12px 14px",
              background: "rgba(239, 68, 68, 0.1)",
              border: "1px solid rgba(239, 68, 68, 0.3)",
              borderRadius: "6px",
              color: "#ef4444",
              fontSize: "12.5px",
              marginBottom: "16px",
            }}
          >
            <strong>Access Restricted:</strong> Current actor{" "}
            <code style={{ background: "rgba(0, 0, 0, 0.3)", padding: "2px 4px", borderRadius: "3px" }}>
              {activeActor?.id || "unauthorized"}
            </code>{" "}
            lacks required CapBAC role or <code>project:settings</code> permission to modify channel configurations. Displaying in read-only mode.
          </div>
        )}

        {/* Status Message */}
        {statusMessage && (
          <div
            style={{
              padding: "10px 14px",
              borderRadius: "6px",
              background: statusMessage.type === "success" ? "rgba(16, 185, 129, 0.1)" : "rgba(239, 68, 68, 0.1)",
              border: `1px solid ${statusMessage.type === "success" ? "rgba(16, 185, 129, 0.3)" : "rgba(239, 68, 68, 0.3)"}`,
              color: statusMessage.type === "success" ? "#10b981" : "#ef4444",
              fontSize: "12.5px",
              marginBottom: "16px",
            }}
          >
            {statusMessage.type === "success" ? "✓" : "✕"} {statusMessage.text}
          </div>
        )}

        {/* ── Channels List ── */}
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {channels.map((ch, index) => (
            <div
              key={ch.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "10px 14px",
                background: ch.enabled ? "rgba(255, 255, 255, 0.02)" : "rgba(255, 255, 255, 0.01)",
                opacity: ch.enabled ? 1 : 0.6,
                border: "1px solid var(--border)",
                borderRadius: "6px",
                flexWrap: "wrap",
                gap: "10px",
              }}
            >
              {/* Order & Slug */}
              <div style={{ display: "flex", alignItems: "center", gap: "10px", flex: "1 1 240px" }}>
                <span
                  style={{
                    fontSize: "11px",
                    fontFamily: "monospace",
                    color: "var(--text-dim)",
                    width: "20px",
                    textAlign: "center",
                  }}
                >
                  #{index + 1}
                </span>

                <div style={{ display: "flex", flexDirection: "column", gap: "2px", flex: "1" }}>
                  <input
                    type="text"
                    value={ch.name}
                    disabled={!isAuthorized}
                    onChange={(e) => handleNameChange(ch.id, e.target.value)}
                    style={{
                      background: "rgba(0, 0, 0, 0.3)",
                      border: "1px solid var(--border)",
                      borderRadius: "4px",
                      padding: "4px 8px",
                      color: "var(--text-bright, #fff)",
                      fontSize: "13px",
                      fontWeight: 600,
                      maxWidth: "240px",
                    }}
                  />
                  <div style={{ fontSize: "11px", color: "var(--text-dim)", fontFamily: "monospace" }}>
                    slug: #{ch.slug} · ID: {ch.id}
                  </div>
                </div>
              </div>

              {/* Type Badge */}
              <span
                style={{
                  fontSize: "10.5px",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  padding: "3px 8px",
                  borderRadius: "10px",
                  background: ch.type === "standard_primitive" ? "rgba(37, 150, 190, 0.15)" : "rgba(168, 85, 247, 0.15)",
                  color: ch.type === "standard_primitive" ? "var(--accent, #2596be)" : "#a855f7",
                }}
              >
                {ch.type === "standard_primitive" ? "Standard Primitive" : "BYOC App"}
              </span>

              {/* Controls */}
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                {/* Reorder Buttons */}
                <button
                  type="button"
                  disabled={!isAuthorized || index === 0}
                  onClick={() => handleMoveUp(index)}
                  style={{
                    padding: "4px 8px",
                    fontSize: "11px",
                    fontWeight: 600,
                    background: "rgba(255, 255, 255, 0.05)",
                    color: "var(--text-secondary)",
                    border: "1px solid var(--border)",
                    borderRadius: "4px",
                    cursor: !isAuthorized || index === 0 ? "not-allowed" : "pointer",
                  }}
                  title="Move Up"
                >
                  ▲ Up
                </button>
                <button
                  type="button"
                  disabled={!isAuthorized || index === channels.length - 1}
                  onClick={() => handleMoveDown(index)}
                  style={{
                    padding: "4px 8px",
                    fontSize: "11px",
                    fontWeight: 600,
                    background: "rgba(255, 255, 255, 0.05)",
                    color: "var(--text-secondary)",
                    border: "1px solid var(--border)",
                    borderRadius: "4px",
                    cursor: !isAuthorized || index === channels.length - 1 ? "not-allowed" : "pointer",
                  }}
                  title="Move Down"
                >
                  ▼ Down
                </button>

                {/* Enable/Disable Toggle */}
                <button
                  type="button"
                  disabled={!isAuthorized}
                  onClick={() => handleToggle(ch.id)}
                  style={{
                    padding: "4px 10px",
                    fontSize: "11px",
                    fontWeight: 600,
                    background: ch.enabled ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)",
                    color: ch.enabled ? "#10b981" : "#ef4444",
                    border: `1px solid ${ch.enabled ? "rgba(16, 185, 129, 0.3)" : "rgba(239, 68, 68, 0.3)"}`,
                    borderRadius: "4px",
                    cursor: !isAuthorized ? "not-allowed" : "pointer",
                    minWidth: "70px",
                  }}
                >
                  {ch.enabled ? "Enabled" : "Disabled"}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
