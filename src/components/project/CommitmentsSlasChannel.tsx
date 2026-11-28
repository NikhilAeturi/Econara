"use client";

import React, { useState } from "react";
import type { Project, Workspace } from "@/lib/hierarchy/types";

export interface CommitmentsSlasChannelProps {
  project: Project;
  workspace?: Workspace;
}

export default function CommitmentsSlasChannel({ project, workspace }: CommitmentsSlasChannelProps) {
  const [showProofTree, setShowProofTree] = useState(false);

  const slas = [
    {
      metric: "Voyage ETA Window",
      target: "≤ 14d 6h (Before 2026-11-26T18:00:00Z)",
      actual: "13d 21h (Estimated Arrival 2026-11-26T09:15:00Z)",
      compliance: "SLA Fulfilled",
      status: "compliant",
      proofKey: "telematics:ais:eta_proof",
    },
    {
      metric: "Bunker Fuel Consumption Cap",
      target: "≤ 32,500 Liters (IMO Carbon Benchmark)",
      actual: "31,850 Liters (Current cumulative)",
      compliance: "SLA Fulfilled",
      status: "compliant",
      proofKey: "telematics:fuel:flowmeter_proof",
    },
    {
      metric: "Cold-Chain Reefer Temperature",
      target: "-20°C ± 2°C (Continuous threshold)",
      actual: "-20.4°C Mean (Min: -21.1°C, Max: -19.7°C)",
      compliance: "SLA Fulfilled",
      status: "compliant",
      proofKey: "telematics:iot:reefer_sensor_proof",
    },
    {
      metric: "Geofence Channel Route Adherence",
      target: "No deviation > 5.0 nautical miles",
      actual: "Max deviation: 0.8 nm (Suez corridor)",
      compliance: "SLA Fulfilled",
      status: "compliant",
      proofKey: "telematics:ais:geofence_proof",
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {/* ── Active Bilateral Contract ── */}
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
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <h3 style={{ fontSize: "16px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
                Bilateral Commitment #CT-2026-Q1-004
              </h3>
              <span
                style={{
                  fontSize: "11px",
                  fontWeight: 600,
                  padding: "3px 8px",
                  borderRadius: "10px",
                  background: "rgba(16, 185, 129, 0.15)",
                  color: "#10b981",
                  border: "1px solid rgba(16, 185, 129, 0.3)",
                }}
              >
                Active Bilateral Contract
              </span>
            </div>
            <div style={{ fontSize: "12.5px", color: "var(--text-dim, #71717a)", marginTop: "4px" }}>
              Counterparty: Pacific Liner Corp (DID: <code style={{ color: "var(--accent, #2596be)" }}>did:key:z6MkqB3...7xPq</code>)
            </div>
          </div>

          <button
            onClick={() => setShowProofTree(!showProofTree)}
            style={{
              padding: "6px 12px",
              fontSize: "12px",
              fontWeight: 600,
              background: "rgba(255, 255, 255, 0.05)",
              color: "var(--accent, #2596be)",
              border: "1px solid var(--border)",
              borderRadius: "4px",
              cursor: "pointer",
            }}
          >
            {showProofTree ? "Hide Merkle Tree" : "Inspect Merkle Proof"}
          </button>
        </div>

        {/* Cryptographic Proof Badges */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
            gap: "12px",
            marginBottom: "16px",
          }}
        >
          <div style={{ padding: "12px", background: "rgba(255, 255, 255, 0.02)", borderRadius: "6px", border: "1px solid var(--border)" }}>
            <div style={{ fontSize: "11px", color: "var(--text-dim)", textTransform: "uppercase", fontWeight: 600 }}>
              RFC 8785 Canonical JSON Terms Hash
            </div>
            <div style={{ fontSize: "12px", fontFamily: "monospace", color: "#10b981", marginTop: "4px", wordBreak: "break-all" }}>
              0x9f83a4c8e10d29b76c8e31005b72a441e89b
            </div>
            <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "2px" }}>
              Deterministic cross-runtime canonical representation
            </div>
          </div>

          <div style={{ padding: "12px", background: "rgba(255, 255, 255, 0.02)", borderRadius: "6px", border: "1px solid var(--border)" }}>
            <div style={{ fontSize: "11px", color: "var(--text-dim)", textTransform: "uppercase", fontWeight: 600 }}>
              Ed25519 Dual Signatures
            </div>
            <div style={{ display: "flex", gap: "8px", marginTop: "6px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "11px", padding: "2px 6px", borderRadius: "4px", background: "rgba(16, 185, 129, 0.15)", color: "#10b981" }}>
                ✓ Carrier Signed
              </span>
              <span style={{ fontSize: "11px", padding: "2px 6px", borderRadius: "4px", background: "rgba(16, 185, 129, 0.15)", color: "#10b981" }}>
                ✓ Shipper Signed
              </span>
            </div>
            <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "4px" }}>
              Verifiable offline without vendor lock-in (RFC 8032)
            </div>
          </div>
        </div>

        {/* Merkle Proof Tree Drawer */}
        {showProofTree && (
          <div
            style={{
              padding: "14px",
              background: "rgba(0, 0, 0, 0.3)",
              border: "1px solid var(--border)",
              borderRadius: "6px",
              fontSize: "12px",
              marginBottom: "16px",
            }}
          >
            <div style={{ fontWeight: 600, color: "var(--accent, #2596be)", marginBottom: "8px" }}>
              Cryptographic Merkle Fulfillment Tree
            </div>
            <div style={{ fontFamily: "monospace", lineHeight: "1.6", color: "var(--text-secondary)" }}>
              <div>Root: <code>0x7b2a9e14fc83...c32d</code> (Verified)</div>
              <div style={{ paddingLeft: "16px" }}>├── Hash(Left): <code>0x4e8a...</code> (Waypoints & GPS)</div>
              <div style={{ paddingLeft: "16px" }}>└── Hash(Right): <code>0x1f9c...</code> (Cold-chain & Fuel)</div>
              <div style={{ paddingLeft: "32px" }}>├── Leaf #1: ETA Delivery Window (Valid)</div>
              <div style={{ paddingLeft: "32px" }}>├── Leaf #2: Bunker Fuel Limit (Valid)</div>
              <div style={{ paddingLeft: "32px" }}>├── Leaf #3: Reefer Temperature (Valid)</div>
              <div style={{ paddingLeft: "32px" }}>└── Leaf #4: Escrow Release Condition (Fulfilled)</div>
            </div>
          </div>
        )}
      </div>

      {/* ── Machine-Verifiable Telematics SLAs ── */}
      <div
        style={{
          background: "var(--bg-card, #141414)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "20px",
        }}
      >
        <h3
          style={{
            fontSize: "15px",
            fontWeight: 650,
            color: "var(--text-bright, #fff)",
            margin: "0 0 14px",
          }}
        >
          Machine-Verifiable Telematics SLA Compliance
        </h3>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {slas.map((s) => (
            <div
              key={s.metric}
              style={{
                padding: "12px 16px",
                background: "rgba(255, 255, 255, 0.02)",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
              }}
            >
              <div>
                <div style={{ fontWeight: 600, color: "var(--text-bright, #fff)", fontSize: "13.5px" }}>
                  {s.metric}
                </div>
                <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)", marginTop: "2px" }}>
                  Target: {s.target}
                </div>
                <div style={{ fontSize: "12px", color: "var(--accent, #2596be)", marginTop: "2px" }}>
                  Actual: {s.actual}
                </div>
              </div>

              <div style={{ textAlign: "right" }}>
                <span
                  style={{
                    padding: "3px 8px",
                    borderRadius: "10px",
                    background: "rgba(16, 185, 129, 0.15)",
                    color: "#10b981",
                    fontSize: "11px",
                    fontWeight: 600,
                  }}
                >
                  ✓ {s.compliance}
                </span>
                <div style={{ fontSize: "10.5px", color: "var(--text-dim)", marginTop: "4px", fontFamily: "monospace" }}>
                  Receipt: {s.proofKey}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
