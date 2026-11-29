"use client";

import React, { useState } from "react";
import type { EconaraAppContext } from "@/lib/apps/types";

export interface CrmPipelinePluginProps {
  context: EconaraAppContext;
}

interface DealItem {
  id: string;
  title: string;
  stage: "Lead" | "Qualified" | "Negotiation" | "Closed Won";
  valueUsd: number;
  counterparty: string;
  settled: boolean;
}

const INITIAL_DEALS: DealItem[] = [
  {
    id: "deal-teu-forward-01",
    title: "Global Logistics TEU Forward Contract",
    stage: "Negotiation",
    valueUsd: 45000,
    counterparty: "Pacific Liner Corp",
    settled: false,
  },
  {
    id: "deal-compute-h100-02",
    title: "Enterprise AI Cluster Compute Reserve",
    stage: "Qualified",
    valueUsd: 12500,
    counterparty: "HelioGrid Energy",
    settled: false,
  },
  {
    id: "deal-maritime-bunker-03",
    title: "IMO-2026 Low-Sulfur Fuel Allotment",
    stage: "Lead",
    valueUsd: 28000,
    counterparty: "Nordea Logistics AG",
    settled: false,
  },
];

export default function CrmPipelinePlugin({ context }: CrmPipelinePluginProps) {
  const [deals, setDeals] = useState<DealItem[]>(INITIAL_DEALS);
  const [executing, setExecuting] = useState<string | null>(null);
  const [lastMessage, setLastMessage] = useState<string | null>(null);

  const handleCloseDeal = async (deal: DealItem) => {
    try {
      setExecuting(deal.id);
      setLastMessage(null);

      const op = await context.executeCapability("crm:close_deal", {
        dealId: deal.id,
        value: deal.valueUsd,
        currency: "USD",
        resourceId: "usd-escrow",
      });

      // Update local state and record in world model
      setDeals((prev) =>
        prev.map((d) =>
          d.id === deal.id ? { ...d, stage: "Closed Won", settled: true } : d
        )
      );

      context.worldModel.setState(`crm/deals/${deal.id}`, {
        ...deal,
        stage: "Closed Won",
        settled: true,
        operationId: op.id,
      });

      setLastMessage(`Deal ${deal.id} settled: $${deal.valueUsd.toLocaleString()} reserved in escrow.`);
    } catch (err: any) {
      setLastMessage(`Execution failed: ${err?.message || String(err)}`);
    } finally {
      setExecuting(null);
    }
  };

  return (
    <div
      style={{
        background: "var(--bg-card, #141414)",
        border: "1px solid var(--border)",
        borderRadius: "8px",
        padding: "20px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "14px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ fontSize: "20px" }}>📊</span>
          <h3 style={{ fontSize: "16px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
            Customer Pipeline BYOC App
          </h3>
        </div>
        <div style={{ fontSize: "12px", color: "var(--text-dim)", fontFamily: "monospace" }}>
          Actor: {context.user.actorId}
        </div>
      </div>

      <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: "1.5", margin: "0 0 16px" }}>
        Autonomous contract negotiations and bilateral Valueflows pipeline running in isolated CapBAC context.
      </p>

      {lastMessage && (
        <div
          style={{
            padding: "8px 12px",
            borderRadius: "6px",
            marginBottom: "14px",
            fontSize: "12px",
            background: lastMessage.includes("failed") ? "rgba(239, 68, 68, 0.1)" : "rgba(16, 185, 129, 0.1)",
            border: `1px solid ${lastMessage.includes("failed") ? "rgba(239, 68, 68, 0.3)" : "rgba(16, 185, 129, 0.3)"}`,
            color: lastMessage.includes("failed") ? "#ef4444" : "#10b981",
          }}
        >
          {lastMessage}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {deals.map((deal) => (
          <div
            key={deal.id}
            style={{
              padding: "12px 14px",
              borderRadius: "6px",
              background: "rgba(255, 255, 255, 0.02)",
              border: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div>
              <div style={{ fontWeight: 600, color: "var(--text-bright, #fff)", fontSize: "13.5px" }}>
                {deal.title}
              </div>
              <div style={{ fontSize: "12px", color: "var(--text-dim)", marginTop: "2px" }}>
                Counterparty: {deal.counterparty} • Value: ${deal.valueUsd.toLocaleString()} USD
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span
                style={{
                  fontSize: "11px",
                  padding: "3px 8px",
                  borderRadius: "10px",
                  background: deal.stage === "Closed Won" ? "rgba(16, 185, 129, 0.15)" : "rgba(37, 150, 190, 0.15)",
                  color: deal.stage === "Closed Won" ? "#10b981" : "var(--accent, #38bdf8)",
                  fontWeight: 600,
                }}
              >
                {deal.stage}
              </span>

              {deal.stage !== "Closed Won" && (
                <button
                  type="button"
                  onClick={() => handleCloseDeal(deal)}
                  disabled={executing === deal.id}
                  style={{
                    padding: "4px 10px",
                    borderRadius: "4px",
                    background: "var(--accent, #2563eb)",
                    color: "#fff",
                    border: "none",
                    fontSize: "12px",
                    cursor: executing === deal.id ? "not-allowed" : "pointer",
                    opacity: executing === deal.id ? 0.6 : 1,
                  }}
                >
                  {executing === deal.id ? "Closing..." : "Close Deal"}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
