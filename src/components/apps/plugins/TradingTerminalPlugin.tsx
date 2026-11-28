"use client";

import React, { useState } from "react";
import type { EconaraAppContext } from "@/lib/apps/types";

export interface TradingTerminalPluginProps {
  context: EconaraAppContext;
}

interface OrderBookRow {
  side: "bid" | "ask";
  price: number;
  quantity: number;
  total: number;
}

const INITIAL_BIDS: OrderBookRow[] = [
  { side: "bid", price: 18450.0, quantity: 10, total: 184500 },
  { side: "bid", price: 18445.0, quantity: 25, total: 461125 },
  { side: "bid", price: 18440.0, quantity: 50, total: 922000 },
];

const INITIAL_ASKS: OrderBookRow[] = [
  { side: "ask", price: 18462.5, quantity: 12, total: 221550 },
  { side: "ask", price: 18465.0, quantity: 30, total: 553950 },
  { side: "ask", price: 18470.0, quantity: 45, total: 831150 },
];

export default function TradingTerminalPlugin({ context }: TradingTerminalPluginProps) {
  const [bids, setBids] = useState<OrderBookRow[]>(INITIAL_BIDS);
  const [asks, setAsks] = useState<OrderBookRow[]>(INITIAL_ASKS);
  const [orderQuantity, setOrderQuantity] = useState<number>(5);
  const [orderPrice, setOrderPrice] = useState<number>(18450);
  const [executing, setExecuting] = useState<boolean>(false);
  const [lastMessage, setLastMessage] = useState<string | null>(null);

  const handleSubmitOrder = async (side: "buy" | "sell") => {
    try {
      setExecuting(true);
      setLastMessage(null);

      const op = await context.executeCapability("trading:submit_order", {
        market: "H100-COMPUTE",
        side,
        quantity: orderQuantity,
        price: orderPrice,
      });

      const newRow: OrderBookRow = {
        side: side === "buy" ? "bid" : "ask",
        price: orderPrice,
        quantity: orderQuantity,
        total: orderPrice * orderQuantity,
      };

      if (side === "buy") {
        setBids((prev) => [newRow, ...prev.slice(0, 4)]);
      } else {
        setAsks((prev) => [newRow, ...prev.slice(0, 4)]);
      }

      context.worldModel.setState(`trading/orders/${op.id}`, {
        market: "H100-COMPUTE",
        side,
        quantity: orderQuantity,
        price: orderPrice,
        operationId: op.id,
      });

      setLastMessage(`Order filled: ${side.toUpperCase()} ${orderQuantity} H100 units @ $${orderPrice.toLocaleString()}`);
    } catch (err: any) {
      setLastMessage(`Order failed: ${err?.message || String(err)}`);
    } finally {
      setExecuting(false);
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
          <span style={{ fontSize: "20px" }}>⚡</span>
          <h3 style={{ fontSize: "16px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
            Trading Terminal BYOC App
          </h3>
        </div>
        <div style={{ fontSize: "12px", color: "var(--text-dim)", fontFamily: "monospace" }}>
          App: {context.app.id} v{context.app.version}
        </div>
      </div>

      <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: "1.5", margin: "0 0 14px" }}>
        High-frequency autonomous market orderbook plugin running in isolated CapBAC context.
      </p>

      {/* Primary Liquidity Vital Signs */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "16px" }}>
        <div
          style={{
            background: "rgba(16, 185, 129, 0.05)",
            border: "1px solid rgba(16, 185, 129, 0.2)",
            borderRadius: "6px",
            padding: "12px",
          }}
        >
          <div style={{ fontSize: "11px", color: "#10b981", fontWeight: 600 }}>BID LIQUIDITY</div>
          <div style={{ fontSize: "18px", fontWeight: 700, color: "#10b981", marginTop: "4px" }}>
            $18,450.00
          </div>
        </div>
        <div
          style={{
            background: "rgba(239, 68, 68, 0.05)",
            border: "1px solid rgba(239, 68, 68, 0.2)",
            borderRadius: "6px",
            padding: "12px",
          }}
        >
          <div style={{ fontSize: "11px", color: "#ef4444", fontWeight: 600 }}>ASK LIQUIDITY</div>
          <div style={{ fontSize: "18px", fontWeight: 700, color: "#ef4444", marginTop: "4px" }}>
            $18,462.50
          </div>
        </div>
      </div>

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

      {/* Order Execution Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "10px",
          padding: "12px",
          borderRadius: "6px",
          background: "rgba(255, 255, 255, 0.02)",
          border: "1px solid var(--border)",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>Qty:</span>
          <input
            type="number"
            value={orderQuantity}
            onChange={(e) => setOrderQuantity(Number(e.target.value))}
            style={{
              width: "60px",
              padding: "4px 8px",
              borderRadius: "4px",
              background: "#1c1c1c",
              border: "1px solid var(--border)",
              color: "#fff",
              fontSize: "12px",
            }}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>Price:</span>
          <input
            type="number"
            value={orderPrice}
            onChange={(e) => setOrderPrice(Number(e.target.value))}
            style={{
              width: "80px",
              padding: "4px 8px",
              borderRadius: "4px",
              background: "#1c1c1c",
              border: "1px solid var(--border)",
              color: "#fff",
              fontSize: "12px",
            }}
          />
        </div>

        <button
          type="button"
          onClick={() => handleSubmitOrder("buy")}
          disabled={executing}
          style={{
            padding: "5px 12px",
            borderRadius: "4px",
            background: "#10b981",
            color: "#fff",
            border: "none",
            fontWeight: 600,
            fontSize: "12px",
            cursor: executing ? "not-allowed" : "pointer",
            opacity: executing ? 0.6 : 1,
          }}
        >
          Bid Buy
        </button>

        <button
          type="button"
          onClick={() => handleSubmitOrder("sell")}
          disabled={executing}
          style={{
            padding: "5px 12px",
            borderRadius: "4px",
            background: "#ef4444",
            color: "#fff",
            border: "none",
            fontWeight: 600,
            fontSize: "12px",
            cursor: executing ? "not-allowed" : "pointer",
            opacity: executing ? 0.6 : 1,
          }}
        >
          Ask Sell
        </button>
      </div>
    </div>
  );
}
