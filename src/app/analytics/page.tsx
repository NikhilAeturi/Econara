"use client";

import { useEffect, useState } from "react";
import type { Resource } from "@/lib/kernel/types";

export default function ResourcesAndBillingPage() {
  const [resources, setResources] = useState<Resource[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetch("/api/runtime?section=knowledge")
      .then((res) => (res.ok ? res.json() : { resources: [] }))
      .then((data) => setResources(data.resources || []))
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, []);

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "16px" }}>
      {isLoading ? (
        <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Loading resources...</div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "14px" }}>
          {resources.map((r) => {
            const isConserved = Math.abs(r.totalCapacity - (r.availableCapacity + r.reservedCapacity)) < 1e-9;
            return (
              <div
                key={r.id}
                style={{
                  background: "var(--bg-card-solid)",
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "8px",
                  padding: "18px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "12px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                  <span style={{ fontSize: "14.5px", fontWeight: 600, color: "var(--text-bright)" }}>{r.name}</span>
                  <span style={{ fontSize: "11px", fontFamily: "monospace", color: "var(--accent)" }}>{r.unit}</span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px", fontSize: "12.5px" }}>
                  <div>
                    <div style={{ fontSize: "11px", color: "var(--text-dim)" }}>Total</div>
                    <div style={{ fontWeight: 700, color: "var(--text-bright)" }}>{r.totalCapacity.toLocaleString()}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: "11px", color: "var(--text-dim)" }}>Available</div>
                    <div style={{ fontWeight: 700, color: "var(--green)" }}>{r.availableCapacity.toLocaleString()}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: "11px", color: "var(--text-dim)" }}>Reserved</div>
                    <div style={{ fontWeight: 700, color: "var(--amber)" }}>{r.reservedCapacity.toLocaleString()}</div>
                  </div>
                </div>
                <div style={{ fontSize: "11.5px", color: isConserved ? "var(--green)" : "var(--red)", fontWeight: 600 }}>
                  {isConserved ? "✓ Conservation Invariant Verified" : "✕ Conservation Violation"}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
