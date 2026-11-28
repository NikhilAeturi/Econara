"use client";

import { useEffect, useState } from "react";

export default function OptimizationPage() {
  const [vitals, setVitals] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetch("/api/runtime?section=vital_signs")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.vitalSigns) setVitals(data.vitalSigns);
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, []);

  if (isLoading) {
    return <div style={{ maxWidth: "1280px", margin: "0 auto", fontSize: "13px", color: "var(--text-secondary)" }}>Loading optimization telemetry...</div>;
  }

  const concurrency = vitals?.concurrencyHealth || {};
  const resourceHealth = vitals?.resourceHealth || {};

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px" }}>
      <div style={cardStyle}>
        <div style={labelStyle}>P95 Execution Latency</div>
        <div style={valueStyle}>{concurrency.p95LatencyMs ?? 0} ms</div>
      </div>
      <div style={cardStyle}>
        <div style={labelStyle}>OCC Conflict Rate</div>
        <div style={valueStyle}>{((concurrency.occConflictRate ?? 0) * 100).toFixed(2)}%</div>
      </div>
      <div style={cardStyle}>
        <div style={labelStyle}>In-Flight Operations</div>
        <div style={valueStyle}>{concurrency.inFlightOperations ?? 0}</div>
      </div>
      <div style={cardStyle}>
        <div style={labelStyle}>Average Reserve Ratio</div>
        <div style={valueStyle}>{((resourceHealth.averageReserveRatio ?? 0) * 100).toFixed(1)}%</div>
      </div>
    </div>
  );
}

const cardStyle: React.CSSProperties = {
  background: "var(--bg-card-solid)",
  border: "1px solid var(--border-subtle)",
  borderRadius: "8px",
  padding: "18px",
  display: "flex",
  flexDirection: "column",
  gap: "6px",
};

const labelStyle: React.CSSProperties = {
  fontSize: "11px",
  fontFamily: "monospace",
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: "var(--text-dim)",
};

const valueStyle: React.CSSProperties = {
  fontSize: "22px",
  fontWeight: 700,
  color: "var(--text-bright)",
};
