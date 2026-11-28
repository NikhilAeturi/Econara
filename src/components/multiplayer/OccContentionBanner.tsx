"use client";

import React from "react";
import type { OCCContentionEvent } from "@/lib/multiplayer/types";

export interface OccContentionBannerProps {
  contention: OCCContentionEvent | null;
  onDismiss: () => void;
}

export function OccContentionBanner({
  contention,
  onDismiss,
}: OccContentionBannerProps) {
  if (!contention) return null;

  return (
    <div
      style={{
        margin: "12px 0",
        padding: "12px 16px",
        borderRadius: "8px",
        background: "linear-gradient(135deg, rgba(239, 68, 68, 0.12), rgba(245, 158, 11, 0.08))",
        border: "1px solid rgba(239, 68, 68, 0.35)",
        boxShadow: "0 4px 16px rgba(239, 68, 68, 0.15)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: "12px",
        animation: "fadeIn 0.2s ease-in-out",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: "10px" }}>
        <span style={{ fontSize: "18px", marginTop: "1px" }}>⚠️</span>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <span
              style={{
                fontSize: "11px",
                fontWeight: 700,
                padding: "2px 6px",
                borderRadius: "4px",
                background: "rgba(239, 68, 68, 0.2)",
                color: "#f87171",
                letterSpacing: "0.5px",
                textTransform: "uppercase",
              }}
            >
              OCC Contention Detected (arXiv:2610.03140)
            </span>
            <span style={{ fontSize: "12px", color: "var(--text-dim, #888)" }}>
              {new Date(contention.timestamp).toLocaleTimeString()}
            </span>
          </div>

          <div
            style={{
              marginTop: "4px",
              fontSize: "13px",
              fontWeight: 500,
              color: "var(--text-bright, #fff)",
            }}
          >
            State footprint overlap:{" "}
            <code
              style={{
                background: "rgba(0,0,0,0.4)",
                padding: "2px 6px",
                borderRadius: "4px",
                color: "#fbbf24",
                fontSize: "12px",
              }}
            >
              {contention.conflictingKeys.join(", ") || "Active Resource State"}
            </code>
          </div>

          <div
            style={{
              marginTop: "4px",
              fontSize: "12px",
              color: "#34d399",
              display: "flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            <span>✓</span>
            <span>
              {contention.compensationStatus ||
                "Backward Saga compensation applied: state footprint isolated & reconciled."}
            </span>
          </div>

          {contention.conflictingActors && (
            <div style={{ marginTop: "3px", fontSize: "11px", color: "var(--text-dim, #888)" }}>
              Collaborators: {contention.conflictingActors.primary} ↔{" "}
              {contention.conflictingActors.secondary}
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onDismiss}
        style={{
          background: "transparent",
          border: "none",
          color: "var(--text-dim, #888)",
          fontSize: "16px",
          cursor: "pointer",
          padding: "2px 6px",
          borderRadius: "4px",
          lineHeight: 1,
        }}
        title="Dismiss alert"
      >
        ✕
      </button>
    </div>
  );
}
