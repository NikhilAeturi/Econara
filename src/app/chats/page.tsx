"use client";

import React, { useState } from "react";

const MOCK_THREADS = [
  {
    id: "t-01",
    name: "Fleet Ops · AI Dispatcher",
    lastMessage: "Cargo manifest confirmed for departure 06:00 UTC.",
    time: "2m ago",
    unread: 3,
    avatar: "🤖",
  },
  {
    id: "t-02",
    name: "Treasury · Risk Alert",
    lastMessage: "FX exposure threshold approaching limit — review required.",
    time: "14m ago",
    unread: 1,
    avatar: "⚠️",
  },
  {
    id: "t-03",
    name: "Board · Elena Vance",
    lastMessage: "Approval signed for Q4 capital deployment.",
    time: "1h ago",
    unread: 0,
    avatar: "👩‍💼",
  },
  {
    id: "t-04",
    name: "BYOC Dev · Marcus Chen",
    lastMessage: "New pricing module uploaded for review.",
    time: "3h ago",
    unread: 0,
    avatar: "👨‍💻",
  },
];

export default function ChatsPage() {
  const [active, setActive] = useState("t-01");

  return (
    <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
      <div style={{ marginBottom: "24px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
          <span style={{ fontSize: "24px" }}>💬</span>
          <h1 style={{ fontSize: "24px", fontWeight: 700, color: "var(--text-bright, #fff)", margin: 0 }}>
            Chats
          </h1>
        </div>
        <p style={{ color: "var(--text-secondary, #9ca3af)", fontSize: "14px", margin: 0 }}>
          Agent and team messaging threads across all workspaces.
        </p>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "280px 1fr",
          gap: "16px",
          height: "calc(100vh - 220px)",
          minHeight: "400px",
        }}
      >
        {/* Thread list */}
        <div
          style={{
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border, #27272a)",
            borderRadius: "10px",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div style={{ padding: "12px 14px", borderBottom: "1px solid var(--border, #27272a)" }}>
            <input
              type="text"
              placeholder="Search threads..."
              style={{
                width: "100%",
                padding: "7px 12px",
                borderRadius: "6px",
                border: "1px solid var(--border, #27272a)",
                background: "var(--bg-secondary, #0d0d0d)",
                color: "var(--text-bright, #fff)",
                fontSize: "13px",
                boxSizing: "border-box",
              }}
            />
          </div>
          {MOCK_THREADS.map((t) => (
            <div
              key={t.id}
              onClick={() => setActive(t.id)}
              style={{
                padding: "12px 14px",
                cursor: "pointer",
                borderBottom: "1px solid rgba(255,255,255,0.04)",
                background: active === t.id ? "rgba(37,150,190,0.08)" : "transparent",
                borderLeft: active === t.id ? "2px solid var(--accent, #2596be)" : "2px solid transparent",
              }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: "10px" }}>
                <span style={{ fontSize: "22px", flexShrink: 0 }}>{t.avatar}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "3px" }}>
                    <span style={{ fontWeight: 600, fontSize: "13px", color: "var(--text-bright, #fff)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "140px" }}>
                      {t.name}
                    </span>
                    <span style={{ fontSize: "11px", color: "var(--text-dim, #71717a)", flexShrink: 0 }}>{t.time}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: "12px", color: "var(--text-secondary, #9ca3af)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "160px" }}>
                      {t.lastMessage}
                    </span>
                    {t.unread > 0 && (
                      <span style={{ fontSize: "10px", fontWeight: 700, background: "var(--accent, #2596be)", color: "#fff", borderRadius: "10px", padding: "1px 6px", flexShrink: 0 }}>
                        {t.unread}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Chat window */}
        <div
          style={{
            background: "var(--bg-card, #141414)",
            border: "1px solid var(--border, #27272a)",
            borderRadius: "10px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--text-dim, #71717a)",
            fontSize: "14px",
          }}
        >
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: "36px", marginBottom: "12px" }}>💬</div>
            <div>Select a thread to view the conversation</div>
          </div>
        </div>
      </div>
    </div>
  );
}
