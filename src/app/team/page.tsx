"use client";

import { useCapBACAuth } from "@/context/CapBACAuthContext";

export default function PeopleAndAgentsPage() {
  const { activeActor, presetActors } = useCapBACAuth();

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "16px" }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: "14px" }}>
        {presetActors.map((actor) => {
          const isCurrent = activeActor?.id === actor.id;
          const actorKind = actor.id.includes(":agent:")
            ? "agent"
            : actor.id.includes(":human:")
            ? "human"
            : "system";
          return (
            <div
              key={actor.id}
              style={{
                background: "var(--bg-card-solid)",
                border: `1px solid ${isCurrent ? "var(--accent)" : "var(--border-subtle)"}`,
                borderRadius: "8px",
                padding: "18px",
                display: "flex",
                flexDirection: "column",
                gap: "10px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                <span style={{ fontSize: "14.5px", fontWeight: 600, color: "var(--text-bright)" }}>{actor.name}</span>
                <span
                  style={{
                    fontSize: "11px",
                    fontFamily: "monospace",
                    padding: "2px 8px",
                    borderRadius: "4px",
                    background: actorKind === "agent" ? "var(--accent-dim)" : "var(--green-dim)",
                    color: actorKind === "agent" ? "var(--accent)" : "var(--green)",
                    textTransform: "uppercase",
                  }}
                >
                  {actorKind}
                </span>
              </div>
              <div style={{ fontSize: "12px", fontFamily: "monospace", color: "var(--text-dim)" }}>{actor.id}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                {actor.roles.map((r) => (
                  <span
                    key={r}
                    style={{
                      fontSize: "11px",
                      padding: "2px 7px",
                      borderRadius: "4px",
                      background: "var(--bg-hover)",
                      border: "1px solid var(--border-subtle)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    {r}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
