"use client";

import React, { useState } from "react";
import type { ActorPresence } from "@/lib/multiplayer/types";

export interface MultiplayerAvatarGroupProps {
  collaborators: ActorPresence[];
  currentActorId?: string;
  maxVisible?: number;
  showChannelBadges?: boolean;
}

const AVATAR_COLORS = [
  "linear-gradient(135deg, #3b82f6, #1d4ed8)",
  "linear-gradient(135deg, #10b981, #047857)",
  "linear-gradient(135deg, #8b5cf6, #6d28d9)",
  "linear-gradient(135deg, #f59e0b, #b45309)",
  "linear-gradient(135deg, #ec4899, #be185d)",
  "linear-gradient(135deg, #06b6d4, #0e7490)",
  "linear-gradient(135deg, #6366f1, #4338ca)",
  "linear-gradient(135deg, #14b8a6, #0f766e)",
];

export function MultiplayerAvatarGroup({
  collaborators,
  currentActorId,
  maxVisible = 5,
  showChannelBadges = true,
}: MultiplayerAvatarGroupProps) {
  const [hoveredActor, setHoveredActor] = useState<ActorPresence | null>(null);

  if (!collaborators || collaborators.length === 0) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
        <span
          style={{
            width: "8px",
            height: "8px",
            borderRadius: "50%",
            background: "#10b981",
            boxShadow: "0 0 6px #10b981",
            display: "inline-block",
          }}
        />
        <span style={{ fontSize: "12px", color: "var(--text-dim, #888)" }}>
          1 active
        </span>
      </div>
    );
  }

  const visible = collaborators.slice(0, maxVisible);
  const overflowCount = Math.max(0, collaborators.length - maxVisible);

  return (
    <div
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
      }}
    >
      {/* Avatar stack */}
      <div style={{ display: "flex", alignItems: "center", marginLeft: "4px" }}>
        {visible.map((actor, idx) => {
          const isCurrent = actor.actorId === currentActorId;
          const isAgent = actor.actorType === "agent";
          const color = AVATAR_COLORS[(actor.colorIndex || 0) % AVATAR_COLORS.length];
          const name = actor.name || "Operator";
          const initials =
            name
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .map((n) => n[0])
              .slice(0, 2)
              .join("")
              .toUpperCase() || "OP";

          return (
            <div
              key={actor.actorId}
              onMouseEnter={() => setHoveredActor(actor)}
              onMouseLeave={() => setHoveredActor(null)}
              style={{
                width: "28px",
                height: "28px",
                borderRadius: "50%",
                background: isAgent
                  ? "linear-gradient(135deg, #4f46e5, #7c3aed)"
                  : color,
                border: isCurrent
                  ? "2px solid #38bdf8"
                  : "2px solid var(--background, #0d0d0d)",
                marginLeft: idx === 0 ? "0" : "-8px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "11px",
                fontWeight: 700,
                color: "#ffffff",
                cursor: "pointer",
                boxShadow: isAgent
                  ? "0 0 8px rgba(124, 58, 237, 0.5)"
                  : "0 2px 4px rgba(0,0,0,0.3)",
                position: "relative",
                zIndex: visible.length - idx,
                transition: "transform 0.15s ease, z-index 0.15s ease",
              }}
              title={`${actor.name} (${actor.actorType})`}
            >
              {isAgent ? "🤖" : initials || "OP"}

              {/* Online pulse indicator */}
              <span
                style={{
                  position: "absolute",
                  bottom: "-1px",
                  right: "-1px",
                  width: "8px",
                  height: "8px",
                  borderRadius: "50%",
                  background: isAgent ? "#a855f7" : "#10b981",
                  border: "1.5px solid var(--background, #0d0d0d)",
                  boxShadow: `0 0 4px ${isAgent ? "#a855f7" : "#10b981"}`,
                }}
              />
            </div>
          );
        })}

        {/* Overflow badge */}
        {overflowCount > 0 && (
          <div
            style={{
              width: "28px",
              height: "28px",
              borderRadius: "50%",
              background: "#262626",
              border: "2px solid var(--background, #0d0d0d)",
              marginLeft: "-8px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "10px",
              fontWeight: 700,
              color: "var(--text-bright, #fff)",
              zIndex: 0,
            }}
          >
            +{overflowCount}
          </div>
        )}
      </div>

      {/* Online collaborator count */}
      <span
        style={{
          marginLeft: "10px",
          fontSize: "12px",
          color: "var(--text-dim, #888)",
          fontWeight: 500,
        }}
      >
        {collaborators.length} online
      </span>

      {/* Hover popover card */}
      {hoveredActor && (
        <div
          style={{
            position: "absolute",
            top: "36px",
            left: "0",
            zIndex: 100,
            background: "#161616",
            border: "1px solid var(--border, #2a2a2a)",
            borderRadius: "8px",
            padding: "10px 14px",
            boxShadow: "0 10px 25px rgba(0,0,0,0.6)",
            minWidth: "220px",
            pointerEvents: "none",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span style={{ fontSize: "14px" }}>
              {hoveredActor.actorType === "agent" ? "🤖" : "👤"}
            </span>
            <div>
              <div
                style={{
                  fontWeight: 600,
                  fontSize: "13px",
                  color: "var(--text-bright, #fff)",
                }}
              >
                {hoveredActor.name}
              </div>
              <div style={{ fontSize: "11px", color: "var(--text-dim, #888)" }}>
                {hoveredActor.actorType === "agent"
                  ? "Autonomous Engine"
                  : "Human Operator"}
              </div>
            </div>
          </div>

          {hoveredActor.activeChannelId && (
            <div
              style={{
                marginTop: "8px",
                fontSize: "11.5px",
                color: "var(--accent, #38bdf8)",
                background: "rgba(56, 189, 248, 0.08)",
                padding: "3px 8px",
                borderRadius: "4px",
                display: "inline-block",
              }}
            >
              Viewing: #{hoveredActor.activeChannelId}
            </div>
          )}

          <div
            style={{
              marginTop: "6px",
              display: "flex",
              flexWrap: "wrap",
              gap: "4px",
            }}
          >
            {hoveredActor.roles.slice(0, 3).map((role) => (
              <span
                key={role}
                style={{
                  fontSize: "10px",
                  padding: "1px 6px",
                  borderRadius: "3px",
                  background: "#222",
                  color: "#aaa",
                }}
              >
                {role}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
