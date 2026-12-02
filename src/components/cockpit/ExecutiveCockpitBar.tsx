"use client";

import React, { useState, useEffect } from "react";
import { useRuntimeStream } from "@/hooks/use-runtime-stream";

export default function ExecutiveCockpitBar() {
  const {
    status,
    invariantHealth,
    latestBlock,
    ledgerEntries,
    reconnect,
  } = useRuntimeStream();

  const [copied, setCopied] = useState(false);
  const [pulse, setPulse] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Trigger brief pulse animation whenever latestBlock changes
  useEffect(() => {
    if (latestBlock) {
      setPulse(true);
      const timer = setTimeout(() => setPulse(false), 800);
      return () => clearTimeout(timer);
    }
  }, [latestBlock?.hash, latestBlock?.sequence]);

  const copyHash = () => {
    if (latestBlock?.hash && typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(latestBlock.hash);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const isConnected = status === "connected";
  const isConnecting = status === "connecting" || status === "reconnecting";

  const statusColor = isConnected
    ? "#10b981"
    : isConnecting
    ? "#f59e0b"
    : "#ef4444";

  const statusBg = isConnected
    ? "rgba(16, 185, 129, 0.12)"
    : isConnecting
    ? "rgba(245, 158, 11, 0.12)"
    : "rgba(239, 68, 68, 0.12)";

  const statusBorder = isConnected
    ? "rgba(16, 185, 129, 0.3)"
    : isConnecting
    ? "rgba(245, 158, 11, 0.3)"
    : "rgba(239, 68, 68, 0.3)";

  const statusText = isConnected
    ? "STREAM ACTIVE"
    : isConnecting
    ? "RECONNECTING"
    : "DISCONNECTED";

  const currentSeq = latestBlock?.sequence ?? (ledgerEntries.length > 0 ? ledgerEntries[ledgerEntries.length - 1].sequence : 0);
  const currentHash = latestBlock?.hash ?? (ledgerEntries.length > 0 ? ledgerEntries[ledgerEntries.length - 1].hash : "");
  const currentType = latestBlock?.type ?? "GENESIS";

  if (!mounted) {
    return null;
  }

  return (
    <div
      style={{
        background: "linear-gradient(180deg, rgba(20, 24, 30, 0.95) 0%, rgba(13, 16, 20, 0.95) 100%)",
        border: "1px solid rgba(255, 255, 255, 0.08)",
        borderRadius: "10px",
        padding: "10px 16px",
        marginBottom: "20px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: "12px",
        backdropFilter: "blur(12px)",
        boxShadow: "0 4px 20px rgba(0, 0, 0, 0.25)",
      }}
    >
      {/* ── Left: Real-Time Stream Status ── */}
      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            padding: "4px 10px",
            borderRadius: "20px",
            background: statusBg,
            border: `1px solid ${statusBorder}`,
            color: statusColor,
            fontSize: "11px",
            fontWeight: 700,
            letterSpacing: "0.06em",
          }}
        >
          <span
            style={{
              width: "6px",
              height: "6px",
              borderRadius: "50%",
              background: statusColor,
              boxShadow: isConnected ? "0 0 8px #10b981" : undefined,
              animation: isConnected ? "pulse 2s infinite" : undefined,
            }}
          />
          {statusText}
        </div>

        {!isConnected && (
          <button
            onClick={reconnect}
            style={{
              background: "transparent",
              border: "1px solid rgba(255, 255, 255, 0.15)",
              borderRadius: "6px",
              color: "var(--text-secondary, #94a3b8)",
              fontSize: "11px",
              padding: "3px 8px",
              cursor: "pointer",
            }}
          >
            Reconnect
          </button>
        )}
      </div>

      {/* ── Center: Mathematical Invariant Conservation Indicator ── */}
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <div
          title={`Conservation Law: C_tot = C_avail + C_res strictly preserved across all ${invariantHealth.resourceCount} active stocks.`}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "4px 12px",
            borderRadius: "6px",
            background: invariantHealth.isConserved
              ? "rgba(16, 185, 129, 0.08)"
              : "rgba(239, 68, 68, 0.15)",
            border: `1px solid ${
              invariantHealth.isConserved
                ? "rgba(16, 185, 129, 0.25)"
                : "rgba(239, 68, 68, 0.5)"
            }`,
            fontSize: "12px",
          }}
        >
          <span
            style={{
              color: invariantHealth.isConserved ? "#10b981" : "#ef4444",
              fontWeight: 600,
            }}
          >
            {invariantHealth.isConserved ? "✓ Invariants Conserved" : "✕ Invariant Breach"}
          </span>
          <span style={{ color: "rgba(255, 255, 255, 0.3)" }}>|</span>
          <span
            style={{
              fontFamily: "var(--font-mono, monospace)",
              fontSize: "11px",
              color: "var(--text-secondary, #94a3b8)",
            }}
          >
            C<sub>tot</sub> = C<sub>avail</sub> + C<sub>res</sub> (Δ &lt; 1.00e-9)
          </span>
        </div>
      </div>

      {/* ── Right: Verified activity history Block Ticker ── */}
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <span
          style={{
            fontSize: "11px",
            color: "var(--text-dim, #64748b)",
            textTransform: "uppercase",
            letterSpacing: "0.04em",
            fontWeight: 600,
          }}
        >
          Ledger Block #{currentSeq}:
        </span>

        <span
          style={{
            fontSize: "11px",
            color: "var(--text-bright, #f8fafc)",
            fontWeight: 600,
          }}
        >
          {currentType}
        </span>

        {currentHash && (
          <div
            onClick={copyHash}
            title={`Full Block Hash: ${currentHash}\nClick to copy`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              fontFamily: "var(--font-mono, monospace)",
              fontSize: "11px",
              padding: "3px 8px",
              borderRadius: "5px",
              background: pulse
                ? "rgba(37, 150, 190, 0.35)"
                : "rgba(255, 255, 255, 0.06)",
              border: pulse
                ? "1px solid #2596be"
                : "1px solid rgba(255, 255, 255, 0.12)",
              color: pulse ? "#67e8f9" : "var(--accent, #38bdf8)",
              cursor: "pointer",
              transition: "all 0.3s ease",
            }}
          >
            <span>
              {currentHash.slice(0, 8)}...{currentHash.slice(-8)}
            </span>
            <span style={{ fontSize: "10px", opacity: 0.7 }}>
              {copied ? "✓ Copied" : "📋"}
            </span>
          </div>
        )}

        <div
          style={{
            fontSize: "11px",
            padding: "2px 7px",
            borderRadius: "4px",
            background: "rgba(255, 255, 255, 0.05)",
            color: "var(--text-dim, #64748b)",
          }}
        >
          {ledgerEntries.length} Total
        </div>
      </div>
    </div>
  );
}
