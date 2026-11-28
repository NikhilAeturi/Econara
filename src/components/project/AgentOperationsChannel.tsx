"use client";

import React, { useState } from "react";
import type { Project, Workspace } from "@/lib/hierarchy/types";

export interface AgentOperationsChannelProps {
  project: Project;
  workspace?: Workspace;
}

export default function AgentOperationsChannel({ project, workspace }: AgentOperationsChannelProps) {
  const [executingCapability, setExecutingCapability] = useState<string | null>(null);
  const [executionResult, setExecutionResult] = useState<{ id: string; status: "success" | "error"; message: string } | null>(null);
  const [expandedCap, setExpandedCap] = useState<string | null>("settle_freight_escrow");

  const capabilities = [
    {
      id: "settle_freight_escrow",
      name: "Settle Freight Escrow",
      description: "Bilateral cryptographic escrow settlement with telematics verification.",
      actor: "settlement_agent_alpha",
      role: "role:finance:settlement_agent",
      temporalWindow: "2026-11-20T00:00:00Z - 2026-11-25T23:59:59Z",
      domainBoundary: "company-atlas/fleet-ops/contract-settlement",
      auditJustification: "Autonomous milestone completion of Baltic bulk shipment per SLA telematics.",
      executionProtocol: "Ed25519 bilateral signature verification + Merkle telematics receipt proof.",
      stateFootprint: "stock:capacity:usd-escrow, contracts:settlement:CT-2026-Q1-004",
      sagaSteps: [
        { name: "Verify Telematics SLA", status: "completed" },
        { name: "Lock State Footprint (OCC)", status: "completed" },
        { name: "Sign Ed25519 Bilateral Escrow Release", status: "completed" },
        { name: "Append to Cryptographic Ledger", status: "completed" },
      ],
    },
    {
      id: "optimize_fuel_route",
      name: "Optimize Fuel & Route",
      description: "Dynamic vessel speed and bunker fuel curve optimization.",
      actor: "fuel_optimizer_beta",
      role: "role:logistics:fuel_optimizer",
      temporalWindow: "Real-time continuous 15m intervals",
      domainBoundary: "company-atlas/emea-ops/route-eu",
      auditJustification: "Minimizing IMO CII carbon rating penalties and voyage bunker fuel consumption.",
      executionProtocol: "Multi-objective gradient descent on speed/weather/current telematics.",
      stateFootprint: "fleet:vessel:telematics:speed, fuel:bunker:diesel",
      sagaSteps: [
        { name: "Ingest AIS Weather & Wave Packets", status: "completed" },
        { name: "Compute Optimal Engine RPM", status: "completed" },
        { name: "Commit Waypoint Speed Instructions", status: "active" },
      ],
    },
    {
      id: "verify_telematics_sla",
      name: "Verify Telematics SLA",
      description: "Continuous real-time verification of temperature, speed, and GPS coordinates.",
      actor: "telematics_verifier_gamma",
      role: "role:compliance:sla_verifier",
      temporalWindow: "Continuous 30s telemetry polling",
      domainBoundary: "company-atlas/fleet-ops/contract-settlement",
      auditJustification: "Guarantee cold-chain container integrity and geofence adherence.",
      executionProtocol: "SHA-256 telemetry packet hash chaining and threshold bounds checking.",
      stateFootprint: "telematics:ais:packets, sla:compliance:coldchain",
      sagaSteps: [
        { name: "Poll Ingress Sensor Webhooks", status: "completed" },
        { name: "Evaluate Thermal Limits (-20°C ± 2°C)", status: "completed" },
        { name: "Emit SLA Compliance Attestation", status: "completed" },
      ],
    },
    {
      id: "allocate_compute_burst",
      name: "Allocate Compute Burst",
      description: "Dynamic GPU capacity allocation for autonomous rerouting inference.",
      actor: "orchestrator_kernel",
      role: "role:admin",
      temporalWindow: "On-demand 1h burst lease",
      domainBoundary: "company-atlas/fleet-ops",
      auditJustification: "Surge inference compute for multi-vessel collision avoidance.",
      executionProtocol: "CapBAC quota attenuation from workspace reserve pool.",
      stateFootprint: "compute:h100:cluster:capacity",
      sagaSteps: [
        { name: "Check Workspace Quota Availability", status: "completed" },
        { name: "Carve Out 50 H100 Hours to Project", status: "completed" },
        { name: "Enforce Conservation Law Invariant", status: "completed" },
      ],
    },
  ];

  const handleExecute = (capId: string) => {
    setExecutingCapability(capId);
    setExecutionResult(null);

    setTimeout(() => {
      setExecutingCapability(null);
      setExecutionResult({
        id: capId,
        status: "success",
        message: `Capability '${capId}' executed successfully. Ledger block appended and state footprint released with zero OCC conflicts.`,
      });
    }, 700);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {/* ── Capabilities Header ── */}
      <div
        style={{
          background: "var(--bg-card, #141414)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "20px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "10px" }}>
          <div>
            <h3 style={{ fontSize: "15px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
              Active 5W1H Autonomous Capabilities
            </h3>
            <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)", marginTop: "4px" }}>
              Registered autonomous capabilities executing under CapBAC authority and State Footprint OCC.
            </div>
          </div>
          <span
            style={{
              fontSize: "11px",
              fontWeight: 600,
              padding: "4px 10px",
              borderRadius: "12px",
              background: "rgba(37, 150, 190, 0.15)",
              color: "var(--accent, #2596be)",
              border: "1px solid rgba(37, 150, 190, 0.3)",
            }}
          >
            4 Capabilities Active
          </span>
        </div>

        {executionResult && (
          <div
            style={{
              padding: "12px 14px",
              borderRadius: "6px",
              background: executionResult.status === "success" ? "rgba(16, 185, 129, 0.1)" : "rgba(239, 68, 68, 0.1)",
              border: `1px solid ${executionResult.status === "success" ? "rgba(16, 185, 129, 0.3)" : "rgba(239, 68, 68, 0.3)"}`,
              color: executionResult.status === "success" ? "#10b981" : "#ef4444",
              fontSize: "12.5px",
              marginBottom: "16px",
            }}
          >
            ✓ {executionResult.message}
          </div>
        )}

        {/* ── Capability Cards ── */}
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {capabilities.map((cap) => {
            const isExpanded = expandedCap === cap.id;
            const isRunning = executingCapability === cap.id;

            return (
              <div
                key={cap.id}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: "6px",
                  background: "rgba(255, 255, 255, 0.02)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    padding: "14px 16px",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    cursor: "pointer",
                    borderBottom: isExpanded ? "1px solid var(--border)" : "none",
                  }}
                  onClick={() => setExpandedCap(isExpanded ? null : cap.id)}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <span style={{ fontSize: "14px", color: isExpanded ? "var(--accent, #2596be)" : "var(--text-dim)" }}>
                      {isExpanded ? "▼" : "▶"}
                    </span>
                    <div>
                      <div style={{ fontWeight: 650, color: "var(--text-bright, #fff)", fontSize: "14px" }}>
                        {cap.id}
                      </div>
                      <div style={{ fontSize: "12px", color: "var(--text-dim, #71717a)", marginTop: "2px" }}>
                        {cap.description}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }} onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => handleExecute(cap.id)}
                      disabled={isRunning}
                      style={{
                        padding: "6px 14px",
                        fontSize: "12px",
                        fontWeight: 600,
                        background: isRunning ? "rgba(255, 255, 255, 0.1)" : "var(--accent, #2596be)",
                        color: "#fff",
                        border: "none",
                        borderRadius: "4px",
                        cursor: isRunning ? "wait" : "pointer",
                      }}
                    >
                      {isRunning ? "Executing..." : "Execute Task"}
                    </button>
                  </div>
                </div>

                {/* ── 5W1H Inspection Drawer ── */}
                {isExpanded && (
                  <div style={{ padding: "16px", background: "rgba(0, 0, 0, 0.2)", fontSize: "12px" }}>
                    <div style={{ fontWeight: 600, color: "var(--text-dim)", textTransform: "uppercase", fontSize: "11px", marginBottom: "12px", letterSpacing: "0.5px" }}>
                      5W1H+Which Action Protocol Schema
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "10px" }}>
                      <div>
                        <strong style={{ color: "var(--accent, #2596be)" }}>Who (Actor & Role):</strong>
                        <div style={{ color: "var(--text-secondary)", marginTop: "2px" }}>{cap.actor} (<code>{cap.role}</code>)</div>
                      </div>
                      <div>
                        <strong style={{ color: "var(--accent, #2596be)" }}>What (Operation):</strong>
                        <div style={{ color: "var(--text-secondary)", marginTop: "2px" }}>{cap.name}</div>
                      </div>
                      <div>
                        <strong style={{ color: "var(--accent, #2596be)" }}>When (Temporal Window):</strong>
                        <div style={{ color: "var(--text-secondary)", marginTop: "2px" }}>{cap.temporalWindow}</div>
                      </div>
                      <div>
                        <strong style={{ color: "var(--accent, #2596be)" }}>Where (Domain Boundary):</strong>
                        <div style={{ color: "var(--text-secondary)", marginTop: "2px" }}><code>{cap.domainBoundary}</code></div>
                      </div>
                      <div>
                        <strong style={{ color: "var(--accent, #2596be)" }}>Why (Audit Justification):</strong>
                        <div style={{ color: "var(--text-secondary)", marginTop: "2px" }}>{cap.auditJustification}</div>
                      </div>
                      <div>
                        <strong style={{ color: "var(--accent, #2596be)" }}>How (Execution Protocol):</strong>
                        <div style={{ color: "var(--text-secondary)", marginTop: "2px" }}>{cap.executionProtocol}</div>
                      </div>
                      <div style={{ gridColumn: "1 / -1" }}>
                        <strong style={{ color: "var(--accent, #2596be)" }}>Which (State Footprint OCC Keys):</strong>
                        <div style={{ color: "#10b981", marginTop: "2px", fontFamily: "monospace" }}>{cap.stateFootprint}</div>
                      </div>
                    </div>

                    {/* Saga Steps */}
                    <div style={{ marginTop: "14px", paddingTop: "12px", borderTop: "1px solid rgba(255, 255, 255, 0.08)" }}>
                      <div style={{ fontWeight: 600, color: "var(--text-dim)", fontSize: "11px", marginBottom: "8px" }}>
                        AUTONOMOUS SAGA WORKFLOW STEPS
                      </div>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        {cap.sagaSteps.map((s, idx) => (
                          <div
                            key={s.name}
                            style={{
                              padding: "4px 8px",
                              borderRadius: "4px",
                              background: s.status === "completed" ? "rgba(16, 185, 129, 0.15)" : "rgba(37, 150, 190, 0.15)",
                              color: s.status === "completed" ? "#10b981" : "var(--accent, #2596be)",
                              fontSize: "11px",
                              border: `1px solid ${s.status === "completed" ? "rgba(16, 185, 129, 0.3)" : "rgba(37, 150, 190, 0.3)"}`,
                            }}
                          >
                            {idx + 1}. {s.name} {s.status === "completed" ? "✓" : "⏳"}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
