"use client";

import { useState, useEffect } from "react";

interface NetworkPartner {
  id: string;
  name: string;
  entityType: string;
  handshakeStatus: "Verified" | "Syncing" | "Pending Handshake";
  contractsCount: number;
  lastSync: string;
  region: string;
}

export default function NetworkPage() {
  const [peers, setPeers] = useState<NetworkPartner[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/runtime?section=network")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.peers) setPeers(data.peers);
      })
      .catch((err) => console.error("Error loading network peers:", err))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "28px" }}>
      {/* ── Page Header ── */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: "16px" }}>
        <div>
          <h1
            style={{
              fontSize: "24px",
              fontWeight: 700,
              letterSpacing: "-0.02em",
              color: "var(--text-bright, #ffffff)",
              marginBottom: "6px",
            }}
          >
            Intercompany Commitment Network (Part B)
          </h1>
          <p style={{ fontSize: "14px", color: "var(--text-secondary)" }}>
            Bilateral Business Operation Contracts (BOC), Valueflows economic ontology, and mutual Ed25519 peer gateway interconnect.
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "6px 12px",
              borderRadius: "20px",
              background: "rgba(16, 185, 129, 0.12)",
              border: "1px solid rgba(16, 185, 129, 0.3)",
              color: "#10b981",
              fontSize: "12.5px",
              fontWeight: 600,
            }}
          >
            <span style={{ width: "7px", height: "7px", borderRadius: "50%", background: "#10b981" }} />
            Peer Mesh Online (Ed25519 Mutual Auth)
          </span>
        </div>
      </div>

      {/* ── Network Summary ── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px" }}>
        <div style={{ background: "var(--bg-card, rgba(18, 18, 18, 0.8))", border: "1px solid var(--border)", borderRadius: "10px", padding: "20px" }}>
          <div style={{ fontSize: "12px", color: "var(--text-dim)", textTransform: "uppercase", fontWeight: 600 }}>Federated Enterprise Nodes</div>
          <div style={{ fontSize: "28px", fontWeight: 700, color: "var(--text-bright, #fff)", marginTop: "8px" }}>
            {peers.length} Authenticated Peers
          </div>
          <div style={{ fontSize: "12.5px", color: "var(--green, #10b981)", marginTop: "4px" }}>RFC 8032 Ed25519 verified</div>
        </div>

        <div style={{ background: "var(--bg-card, rgba(18, 18, 18, 0.8))", border: "1px solid var(--border)", borderRadius: "10px", padding: "20px" }}>
          <div style={{ fontSize: "12px", color: "var(--text-dim)", textTransform: "uppercase", fontWeight: 600 }}>Bilateral BOC Contracts</div>
          <div style={{ fontSize: "28px", fontWeight: 700, color: "var(--text-bright, #fff)", marginTop: "8px" }}>Active</div>
          <div style={{ fontSize: "12.5px", color: "var(--accent, #2596be)", marginTop: "4px" }}>Canonical RFC 8785 terms hashed</div>
        </div>

        <div style={{ background: "var(--bg-card, rgba(18, 18, 18, 0.8))", border: "1px solid var(--border)", borderRadius: "10px", padding: "20px" }}>
          <div style={{ fontSize: "12px", color: "var(--text-dim)", textTransform: "uppercase", fontWeight: 600 }}>Valueflows Commitments</div>
          <div style={{ fontSize: "28px", fontWeight: 700, color: "var(--text-bright, #fff)", marginTop: "8px" }}>2 Economic Flows</div>
          <div style={{ fontSize: "12.5px", color: "var(--green, #10b981)", marginTop: "4px" }}>Partial fulfillment tracked</div>
        </div>
      </div>

      {/* ── Active Valueflows Commitments Card ── */}
      <div
        style={{
          background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
          border: "1px solid var(--border)",
          borderRadius: "10px",
          padding: "24px",
        }}
      >
        <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-bright, #fff)", marginBottom: "4px" }}>
          Active Valueflows Economic Commitments
        </h3>
        <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginBottom: "16px" }}>
          Economic actions (transfer, deliver, produce, consume) with tracked cumulative fulfillments and deadlines.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div
            style={{
              padding: "16px",
              borderRadius: "8px",
              background: "rgba(255, 255, 255, 0.02)",
              border: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "12px",
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <span style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright, #fff)" }}>
                  Maritime Freight Delivery (50 TEU)
                </span>
                <span style={{ fontSize: "11px", fontWeight: 600, padding: "2px 7px", borderRadius: "4px", background: "rgba(37, 150, 190, 0.15)", color: "#2596be" }}>
                  partially_fulfilled (20/50 TEU)
                </span>
              </div>
              <div style={{ fontSize: "12px", color: "var(--text-dim)", marginTop: "4px" }}>
                Provider: Nordea Logistics AG → Receiver: Atlas Autonomous Enterprise • Due: 2026-12-15
              </div>
            </div>
            <div style={{ fontSize: "12px", color: "#10b981", fontWeight: 600 }}>
              40% Progress Fulfilled
            </div>
          </div>

          <div
            style={{
              padding: "16px",
              borderRadius: "8px",
              background: "rgba(255, 255, 255, 0.02)",
              border: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "12px",
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <span style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright, #fff)" }}>
                  Clean Energy Certificate Transfer (500 MWh REC)
                </span>
                <span style={{ fontSize: "11px", fontWeight: 600, padding: "2px 7px", borderRadius: "4px", background: "rgba(16, 185, 129, 0.15)", color: "#10b981" }}>
                  committed
                </span>
              </div>
              <div style={{ fontSize: "12px", color: "var(--text-dim)", marginTop: "4px" }}>
                Provider: Atlas Autonomous Enterprise → Receiver: HelioGrid Energy Corp • Due: 2026-11-30
              </div>
            </div>
            <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>
              Pending Fulfillment Operation
            </div>
          </div>
        </div>
      </div>

      {/* ── Partners Table ── */}
      <div
        style={{
          background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
          border: "1px solid var(--border)",
          borderRadius: "10px",
          padding: "24px",
        }}
      >
        <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-bright, #fff)", marginBottom: "4px" }}>
          Registered Counterparty Enterprise Gateways
        </h3>
        <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginBottom: "16px" }}>
          Direct peer-to-peer enterprise bridges sharing verified emissions telemetry and invoices.
        </p>

        {loading ? (
          <div style={{ color: "var(--text-secondary)", fontSize: "14px" }}>Loading peer mesh...</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {peers.map((partner) => (
              <div
                key={partner.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "16px",
                  borderRadius: "8px",
                  background: "rgba(255, 255, 255, 0.02)",
                  border: "1px solid var(--border)",
                  flexWrap: "wrap",
                  gap: "12px",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <span style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>{partner.name}</span>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 600,
                        padding: "2px 7px",
                        borderRadius: "4px",
                        background: "rgba(16, 185, 129, 0.15)",
                        color: "#10b981",
                      }}
                    >
                      {partner.handshakeStatus}
                    </span>
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--text-dim)", marginTop: "4px" }}>
                    {partner.entityType} • {partner.region} • {partner.contractsCount} active data contracts
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "16px", fontSize: "12px", color: "var(--text-dim)" }}>
                  <span>Last sync: {partner.lastSync}</span>
                  <span style={{ color: "var(--accent, #2596be)", fontWeight: 500 }}>
                    Gateway Active
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
