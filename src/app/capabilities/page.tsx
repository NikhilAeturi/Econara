"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

interface CapabilityItem {
  id: string;
  name: string;
  rawName: string;
  description: string;
  type: string;
  requiredRoles: string[];
  hasReservation: boolean;
  hasCompensate: boolean;
}

export default function CapabilitiesPage() {
  const [capabilities, setCapabilities] = useState<CapabilityItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetch("/api/runtime?section=capabilities")
      .then((res) => (res.ok ? res.json() : { capabilities: [] }))
      .then((data) => setCapabilities(data.capabilities || []))
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, []);

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "18px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
          {capabilities.length} registered 5W1H+Which capabilities
        </span>
        <Link
          href="/knowledge?tab=rules"
          style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--accent)", textDecoration: "none" }}
        >
          Manage BYOC Rules in Company Knowledge →
        </Link>
      </div>

      {isLoading ? (
        <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Loading capabilities...</div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "14px" }}>
          {capabilities.map((cap) => (
            <div
              key={cap.id}
              style={{
                background: "var(--bg-card-solid)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "8px",
                padding: "18px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: "12px",
              }}
            >
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                  <span style={{ fontSize: "14.5px", fontWeight: 600, color: "var(--text-bright)" }}>{cap.name}</span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontFamily: "monospace",
                      padding: "2px 7px",
                      borderRadius: "4px",
                      background: "var(--green-dim)",
                      color: "var(--green)",
                    }}
                  >
                    {cap.type}
                  </span>
                </div>
                <p style={{ fontSize: "12.5px", color: "var(--text-secondary)", marginTop: "6px", lineHeight: 1.45 }}>
                  {cap.description}
                </p>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", borderTop: "1px solid var(--border-subtle)", paddingTop: "10px" }}>
                <span style={{ fontSize: "11px", fontFamily: "monospace", color: "var(--text-dim)" }}>
                  {cap.rawName}
                </span>
                {cap.hasReservation && (
                  <span style={{ fontSize: "11px", color: "var(--accent)" }}>• OCC Lock</span>
                )}
                {cap.hasCompensate && (
                  <span style={{ fontSize: "11px", color: "var(--amber)" }}>• Saga Rollback</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
