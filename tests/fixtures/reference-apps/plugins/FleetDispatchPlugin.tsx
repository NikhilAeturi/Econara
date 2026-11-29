"use client";

import React, { useState } from "react";
import type { EconaraAppContext } from "@/lib/apps/types";

export interface FleetDispatchPluginProps {
  context: EconaraAppContext;
}

interface VesselRecord {
  id: string;
  name: string;
  origin: string;
  destination: string;
  cargoTeu: number;
  status: "In Transit" | "Dispatched" | "Docked";
  coordinates: { lat: number; lon: number };
}

const INITIAL_VESSELS: VesselRecord[] = [
  {
    id: "vessel-nordic-01",
    name: "MV Nordic Star",
    origin: "Rotterdam",
    destination: "Singapore",
    cargoTeu: 1200,
    status: "In Transit",
    coordinates: { lat: 12.34, lon: 45.67 },
  },
  {
    id: "vessel-atlantic-02",
    name: "MV Atlantic Pioneer",
    origin: "Hamburg",
    destination: "New York",
    cargoTeu: 950,
    status: "In Transit",
    coordinates: { lat: 40.71, lon: -74.0 },
  },
];

export default function FleetDispatchPlugin({ context }: FleetDispatchPluginProps) {
  const [vessels, setVessels] = useState<VesselRecord[]>(INITIAL_VESSELS);
  const [executing, setExecuting] = useState<string | null>(null);
  const [lastMessage, setLastMessage] = useState<string | null>(null);

  const handleDispatch = async (vessel: VesselRecord) => {
    try {
      setExecuting(vessel.id);
      setLastMessage(null);

      const op = await context.executeCapability("fleet:dispatch_vessel", {
        vesselId: vessel.id,
        destination: vessel.destination,
        cargoTeu: vessel.cargoTeu,
        computeHours: 2,
      });

      // Emit telematics ping event
      context.events.emit("fleet:telematics_ping", {
        vesselId: vessel.id,
        coordinates: vessel.coordinates,
        eta: new Date(Date.now() + 86400000 * 5).toISOString(),
      });

      // Update local state and record in world model
      setVessels((prev) =>
        prev.map((v) => (v.id === vessel.id ? { ...v, status: "Dispatched" } : v))
      );

      context.worldModel.setState(`fleet/vessels/${vessel.id}`, {
        ...vessel,
        status: "Dispatched",
        operationId: op.id,
      });

      setLastMessage(`Vessel ${vessel.name} dispatched to ${vessel.destination} (Op: ${op.id}).`);
    } catch (err: any) {
      setLastMessage(`Dispatch failed: ${err?.message || String(err)}`);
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
          <span style={{ fontSize: "20px" }}>🗺️</span>
          <h3 style={{ fontSize: "16px", fontWeight: 650, color: "var(--text-bright, #fff)", margin: 0 }}>
            Telematics Dispatch Map BYOC App
          </h3>
        </div>
        <div style={{ fontSize: "12px", color: "var(--text-dim)", fontFamily: "monospace" }}>
          Scope: {context.scope.level}
        </div>
      </div>

      <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: "1.5", margin: "0 0 14px" }}>
        Autonomous freight GPS tracking, geofence boundaries, and arrival event triggers.
      </p>

      {/* Live telematics container */}
      <div
        style={{
          height: "140px",
          background: "rgba(255, 255, 255, 0.02)",
          border: "1px dashed var(--border)",
          borderRadius: "6px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--text-dim)",
          marginBottom: "16px",
          fontSize: "13px",
        }}
      >
        [Live Maritime &amp; Freight GPS Telematics Active: 14 Vessels in Transit]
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

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {vessels.map((vessel) => (
          <div
            key={vessel.id}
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
                {vessel.name}
              </div>
              <div style={{ fontSize: "12px", color: "var(--text-dim)", marginTop: "2px" }}>
                Route: {vessel.origin} ➔ {vessel.destination} • {vessel.cargoTeu} TEU
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span
                style={{
                  fontSize: "11px",
                  padding: "3px 8px",
                  borderRadius: "10px",
                  background: vessel.status === "Dispatched" ? "rgba(16, 185, 129, 0.15)" : "rgba(37, 150, 190, 0.15)",
                  color: vessel.status === "Dispatched" ? "#10b981" : "var(--accent, #38bdf8)",
                  fontWeight: 600,
                }}
              >
                {vessel.status}
              </span>

              <button
                type="button"
                onClick={() => handleDispatch(vessel)}
                disabled={executing === vessel.id}
                style={{
                  padding: "4px 10px",
                  borderRadius: "4px",
                  background: "var(--accent, #2563eb)",
                  color: "#fff",
                  border: "none",
                  fontSize: "12px",
                  cursor: executing === vessel.id ? "not-allowed" : "pointer",
                  opacity: executing === vessel.id ? 0.6 : 1,
                }}
              >
                {executing === vessel.id ? "Dispatching..." : "Dispatch Load"}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
