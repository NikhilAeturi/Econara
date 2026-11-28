"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useCapBACAuth } from "@/context/CapBACAuthContext";
import type { Resource } from "@/lib/kernel/types";
import type { ResourceTypeDefinition, UnitDefinition } from "@/lib/kernel/ontology-types";
import type { BYOCModuleDefinition } from "@/lib/byoc/types";
import type { OverviewCapabilityItem, KnowledgeTabId } from "./KnowledgeOverview";

interface OperationRecord {
  id: string;
  action?: string;
  capability?: string;
  status?: string;
  actorId?: string;
  createdAt?: string;
  timestamp?: string;
  payload?: Record<string, any>;
}

interface LedgerEntryRecord {
  index?: number;
  eventType?: string;
  timestamp?: string;
  payload?: Record<string, any>;
}

interface BusinessObjectsViewProps {
  companyName: string;
  resources: Resource[];
  resourceTypes: ResourceTypeDefinition[];
  units: UnitDefinition[];
  capabilities: OverviewCapabilityItem[];
  byocModules: BYOCModuleDefinition[];
  isLoading: boolean;
  onRefresh: () => Promise<void>;
  onSelectTab: (tab: KnowledgeTabId) => void;
  onNotify: (type: "success" | "error", message: string) => void;
}

type DetailSubTab = "properties" | "relationships" | "history" | "actions";

function getObjectStatus(r: Resource): { label: string; color: string } {
  if (r.availableCapacity <= 0) {
    return { label: "Depleted", color: "var(--red, #ef4444)" };
  }
  if (r.reservedCapacity > 0) {
    return { label: "In Use / Reserved", color: "var(--amber, #f59e0b)" };
  }
  return { label: "Available", color: "var(--green, #10b981)" };
}

function formatRelative(iso?: string): string {
  if (!iso) return "Live";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return iso;
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin} minute${diffMin === 1 ? "" : "s"} ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hour${diffHr === 1 ? "" : "s"} ago`;
  return new Date(ts).toLocaleDateString();
}

export default function BusinessObjectsView({
  companyName,
  resources,
  resourceTypes,
  units,
  capabilities,
  byocModules,
  isLoading,
  onRefresh,
  onSelectTab,
  onNotify,
}: BusinessObjectsViewProps) {
  const { activeActor } = useCapBACAuth();
  const [search, setSearch] = useState("");
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailSubTab>("properties");
  const [statusFilter, setStatusFilter] = useState<"all" | "Available" | "In Use / Reserved" | "Depleted">("all");

  // Create form state
  const [showCreate, setShowCreate] = useState(false);
  const [createMode, setCreateMode] = useState<"instance" | "type">("instance");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Create instance fields
  const [newResName, setNewResName] = useState("");
  const [newResId, setNewResId] = useState("");
  const [newResType, setNewResType] = useState(resourceTypes[0]?.type || "custom");
  const [newResUnit, setNewResUnit] = useState(resourceTypes[0]?.defaultUnit || units[0]?.symbol || "units");
  const [newResTotal, setNewResTotal] = useState("100");

  // Create type fields
  const [newTypeName, setNewTypeName] = useState("");
  const [newTypeId, setNewTypeId] = useState("");
  const [newTypeDesc, setNewTypeDesc] = useState("");
  const [newTypeUnit, setNewTypeUnit] = useState(units[0]?.symbol || "USD");

  // Fund capacity state
  const [fundAmount, setFundAmount] = useState("");
  const [showFundInput, setShowFundInput] = useState(false);

  // History data from operations/ledger
  const [operations, setOperations] = useState<OperationRecord[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntryRecord[]>([]);

  useEffect(() => {
    fetch("/api/runtime?section=operations")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) {
          setOperations(data.operations || []);
          setLedgerEntries(data.ledgerEntries || []);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (resourceTypes.length > 0 && !resourceTypes.some((rt) => rt.type === newResType)) {
      setNewResType(resourceTypes[0].type);
      setNewResUnit(resourceTypes[0].defaultUnit);
    }
  }, [resourceTypes, newResType]);

  // Build unified list of object type cards from ontology + any uncategorized resource types
  const typeCards = useMemo(() => {
    const map = new Map<string, { type: string; name: string; count: number }>();
    for (const rt of resourceTypes) {
      map.set(rt.type, {
        type: rt.type,
        name: rt.name,
        count: resources.filter((r) => r.type === rt.type).length,
      });
    }
    for (const r of resources) {
      if (!map.has(r.type)) {
        map.set(r.type, {
          type: r.type,
          name: r.type.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
          count: resources.filter((item) => item.type === r.type).length,
        });
      }
    }
    const q = search.trim().toLowerCase();
    return Array.from(map.values()).filter(
      (c) => !q || c.name.toLowerCase().includes(q) || c.type.toLowerCase().includes(q)
    );
  }, [resourceTypes, resources, search]);

  const filteredObjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return resources.filter((r) => {
      if (selectedType && r.type !== selectedType) return false;
      if (statusFilter !== "all" && getObjectStatus(r).label !== statusFilter) return false;
      if (
        q &&
        !r.name.toLowerCase().includes(q) &&
        !r.id.toLowerCase().includes(q) &&
        !r.type.toLowerCase().includes(q) &&
        !r.unit.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [resources, selectedType, statusFilter, search]);

  const selectedObject = useMemo(
    () => resources.find((r) => r.id === selectedObjectId) || null,
    [resources, selectedObjectId]
  );

  const selectedTypeMeta = useMemo(
    () =>
      selectedObject
        ? resourceTypes.find((rt) => rt.type === selectedObject.type)
        : selectedType
        ? resourceTypes.find((rt) => rt.type === selectedType)
        : undefined,
    [selectedObject, selectedType, resourceTypes]
  );

  const handleExportCsv = () => {
    const header = "ID,Name,Type,Available,Reserved,Total,Unit,UpdatedAt\n";
    const rows = filteredObjects
      .map(
        (r) =>
          `"${r.id}","${r.name}","${r.type}",${r.availableCapacity},${r.reservedCapacity},${r.totalCapacity},"${r.unit}","${r.updatedAt}"`
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `business-objects-${selectedType || "all"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      if (createMode === "type") {
        const slug =
          newTypeId.trim() ||
          newTypeName
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9]+/g, "_");
        const res = await fetch("/api/runtime", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "register_ontology",
            resourceTypes: [
              {
                type: slug,
                name: newTypeName.trim(),
                description: newTypeDesc.trim(),
                allowedUnits: [newTypeUnit],
                defaultUnit: newTypeUnit,
              },
            ],
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to create object type");
        onNotify("success", `Object type "${newTypeName.trim()}" registered.`);
        setNewTypeName("");
        setNewTypeId("");
        setNewTypeDesc("");
      } else {
        const id =
          newResId.trim() ||
          newResName
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9]+/g, "-");
        const total = Number(newResTotal);
        if (!Number.isFinite(total) || total < 0) throw new Error("Capacity must be a valid non-negative number.");
        const res = await fetch("/api/runtime", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "register_ontology",
            resources: [
              {
                id,
                name: newResName.trim(),
                type: newResType,
                unit: newResUnit,
                totalCapacity: total,
              },
            ],
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to create business object");
        onNotify("success", `Business object "${newResName.trim()}" created.`);
        setNewResName("");
        setNewResId("");
      }
      setShowCreate(false);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to save");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleFundSelected(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedObject) return;
    const amt = Number(fundAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify("error", "Enter a positive amount to fund.");
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "fund_resource",
          resourceId: selectedObject.id,
          amount: amt,
          actorId: activeActor?.id || "actor:root:admin",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Funding failed");
      onNotify("success", `Added ${amt} ${selectedObject.unit} to ${selectedObject.name}.`);
      setFundAmount("");
      setShowFundInput(false);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Funding failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  // ── Detail Inspector View (Screenshot 2) ──
  if (selectedObject) {
    const status = getObjectStatus(selectedObject);
    const isConserved =
      Math.abs(
        selectedObject.totalCapacity -
          (selectedObject.availableCapacity + selectedObject.reservedCapacity)
      ) < 1e-9;

    const relatedHistory = [
      ...operations
        .filter((op) =>
          JSON.stringify(op).toLowerCase().includes(selectedObject.id.toLowerCase()) ||
          JSON.stringify(op).toLowerCase().includes(selectedObject.type.toLowerCase())
        )
        .map((op) => ({
          id: `op-${op.id}`,
          title: op.capability || op.action || "Operation",
          status: op.status || "recorded",
          time: formatRelative(op.timestamp || op.createdAt),
        })),
      ...ledgerEntries
        .filter((le) =>
          JSON.stringify(le).toLowerCase().includes(selectedObject.id.toLowerCase())
        )
        .map((le, idx) => ({
          id: `le-${le.index ?? idx}`,
          title: le.eventType || "Ledger Event",
          status: `Block #${le.index ?? idx}`,
          time: formatRelative(le.timestamp),
        })),
    ].slice(0, 10);

    const relatedRules = byocModules.filter(
      (m) =>
        m.status === "active" &&
        (m.description.toLowerCase().includes(selectedObject.type.toLowerCase()) ||
          m.actionName.toLowerCase().includes(selectedObject.type.toLowerCase()) ||
          m.category === "compliance" ||
          m.category === "dispatch")
    );

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "960px" }}>
        <button
          type="button"
          onClick={() => {
            setSelectedObjectId(null);
            setShowFundInput(false);
          }}
          style={{
            alignSelf: "flex-start",
            background: "transparent",
            border: "none",
            color: "var(--accent, #2596be)",
            fontSize: "13px",
            fontWeight: 600,
            cursor: "pointer",
            padding: 0,
          }}
        >
          ← Back to Business Objects
        </button>

        <div
          style={{
            background: "var(--bg-card-solid)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "14px",
            padding: "20px",
            display: "flex",
            flexDirection: "column",
            gap: "18px",
          }}
        >
          {/* Inspector Header */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <div
                style={{
                  width: "36px",
                  height: "36px",
                  borderRadius: "8px",
                  background: "rgba(37, 150, 190, 0.12)",
                  border: "1px solid rgba(37, 150, 190, 0.25)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--accent, #2596be)",
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <ellipse cx="12" cy="5" rx="9" ry="3" />
                  <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
                  <path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3" />
                </svg>
              </div>
              <div>
                <div style={{ fontSize: "18px", fontWeight: 700, color: "var(--text-bright)" }}>
                  {selectedObject.name}
                </div>
                <div style={{ fontSize: "12.5px", color: "var(--text-secondary)" }}>
                  {selectedTypeMeta?.name || selectedObject.type} · {companyName}
                </div>
              </div>
            </div>
            <span style={{ fontSize: "13px", fontWeight: 600, color: status.color }}>{status.label}</span>
          </div>

          {/* Sub-tabs: Properties | Relationships | History | Actions */}
          <div style={{ display: "flex", gap: "20px", borderBottom: "1px solid var(--border-subtle)", paddingBottom: "10px" }}>
            {(
              [
                { id: "properties", label: "Properties" },
                { id: "relationships", label: "Relationships" },
                { id: "history", label: "History" },
                { id: "actions", label: "Actions" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setDetailTab(t.id)}
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  fontSize: "13.5px",
                  fontWeight: detailTab === t.id ? 600 : 450,
                  color: detailTab === t.id ? "var(--accent, #2596be)" : "var(--text-secondary)",
                  cursor: "pointer",
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Tab Content */}
          {detailTab === "properties" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              {[
                { label: "Object ID", value: selectedObject.id, mono: true },
                { label: "Object Type", value: selectedTypeMeta?.name || selectedObject.type },
                {
                  label: "Available Capacity",
                  value: `${selectedObject.availableCapacity.toLocaleString()} ${selectedObject.unit}`,
                },
                {
                  label: "Reserved Capacity",
                  value: `${selectedObject.reservedCapacity.toLocaleString()} ${selectedObject.unit}`,
                },
                {
                  label: "Total Capacity",
                  value: `${selectedObject.totalCapacity.toLocaleString()} ${selectedObject.unit}`,
                },
                {
                  label: "Conservation Invariant",
                  value: isConserved ? "Verified (C_tot = C_avail + C_res)" : "Invariant Violation",
                },
                { label: "Source", value: "Econara World Model" },
                { label: "Last synchronized", value: formatRelative(selectedObject.updatedAt) },
              ].map((row) => (
                <div
                  key={row.label}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "12px",
                    fontSize: "13.5px",
                  }}
                >
                  <span style={{ color: "var(--text-dim)" }}>{row.label}</span>
                  <span
                    style={{
                      color: "var(--text-bright)",
                      fontWeight: 500,
                      fontFamily: row.mono ? "monospace" : "inherit",
                    }}
                  >
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          )}

          {detailTab === "relationships" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                Linked capabilities and policies operating on <strong style={{ color: "var(--text-bright)" }}>{selectedObject.type}</strong>:
              </div>
              {capabilities.slice(0, 5).map((cap) => (
                <div
                  key={cap.id}
                  style={{
                    padding: "10px 12px",
                    borderRadius: "8px",
                    background: "rgba(255,255,255,0.03)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-bright)" }}>{cap.name}</div>
                    <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>{cap.description}</div>
                  </div>
                  <span style={{ fontSize: "11px", color: "var(--accent)" }}>{cap.type}</span>
                </div>
              ))}
              <button
                type="button"
                onClick={() => onSelectTab("knowledge-graph")}
                style={{
                  alignSelf: "flex-start",
                  background: "none",
                  border: "none",
                  color: "var(--accent)",
                  fontSize: "12.5px",
                  fontWeight: 600,
                  cursor: "pointer",
                  padding: "4px 0 0",
                }}
              >
                Inspect in Knowledge Graph →
              </button>
            </div>
          )}

          {detailTab === "history" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {relatedHistory.length === 0 ? (
                <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                  No ledger or operation events recorded for {selectedObject.id} yet.
                </div>
              ) : (
                relatedHistory.map((h) => (
                  <div
                    key={h.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      background: "rgba(255,255,255,0.03)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: "13px", fontWeight: 500, color: "var(--text-bright)" }}>{h.title}</div>
                      <div style={{ fontSize: "11.5px", color: "var(--text-dim)" }}>{h.status}</div>
                    </div>
                    <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>{h.time}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {detailTab === "actions" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {relatedRules.map((rule) => (
                <div
                  key={rule.id}
                  style={{
                    padding: "10px 12px",
                    borderRadius: "8px",
                    background: "rgba(255,255,255,0.03)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-bright)" }}>{rule.name}</div>
                    <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>{rule.description}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectTab("rules")}
                    style={{ background: "none", border: "none", color: "var(--accent)", fontSize: "12px", fontWeight: 600, cursor: "pointer" }}
                  >
                    Open Rule →
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Available Business Actions Footer (matches Screenshot 2) */}
          <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ fontSize: "14.5px", fontWeight: 600, color: "var(--text-bright)" }}>
              Available business actions
            </div>

            {showFundInput && (
              <form onSubmit={handleFundSelected} style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <input
                  type="number"
                  min={1}
                  step="any"
                  placeholder={`Amount in ${selectedObject.unit}...`}
                  value={fundAmount}
                  onChange={(e) => setFundAmount(e.target.value)}
                  style={{
                    padding: "7px 10px",
                    borderRadius: "8px",
                    background: "var(--bg-main, #0a0a0a)",
                    border: "1px solid var(--border-color-light)",
                    color: "var(--text-primary)",
                    fontSize: "13px",
                    width: "180px",
                  }}
                />
                <button
                  type="submit"
                  disabled={isSubmitting}
                  style={{
                    padding: "7px 14px",
                    borderRadius: "8px",
                    background: "var(--accent)",
                    border: "none",
                    color: "#fff",
                    fontSize: "13px",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {isSubmitting ? "Funding..." : "Confirm"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowFundInput(false)}
                  style={{
                    padding: "7px 12px",
                    borderRadius: "8px",
                    background: "transparent",
                    border: "1px solid var(--border-subtle)",
                    color: "var(--text-secondary)",
                    fontSize: "12.5px",
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
              </form>
            )}

            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
              <button
                type="button"
                onClick={() => setShowFundInput((v) => !v)}
                style={actionPillStyle}
              >
                + Fund Capacity
              </button>
              {capabilities.slice(0, 3).map((cap) => (
                <button
                  key={cap.id}
                  type="button"
                  onClick={() => onSelectTab("processes")}
                  style={actionPillStyle}
                >
                  {cap.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setDetailTab("history")}
                style={actionPillStyle}
              >
                View history
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Main Business Objects View (Screenshot 1) ──
  const activeTypeTitle = selectedType
    ? typeCards.find((t) => t.type === selectedType)?.name || selectedType
    : "All Business Objects";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px", maxWidth: "1080px" }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
        <h2 style={{ fontSize: "20px", fontWeight: 700, color: "var(--text-bright)", margin: 0 }}>
          Business Objects
        </h2>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          aria-label="Create business object or type"
          title="Create business object or type"
          style={{
            width: "32px",
            height: "32px",
            borderRadius: "8px",
            border: "1px solid var(--border-subtle)",
            background: showCreate ? "rgba(37, 150, 190, 0.15)" : "transparent",
            color: "var(--accent, #2596be)",
            fontSize: "20px",
            lineHeight: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
          }}
        >
          {showCreate ? "×" : "+"}
        </button>
      </div>

      {/* Inline Create Panel */}
      {showCreate && (
        <form
          onSubmit={handleCreateSubmit}
          style={{
            background: "var(--bg-card-solid)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "12px",
            padding: "16px",
            display: "flex",
            flexDirection: "column",
            gap: "12px",
          }}
        >
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              onClick={() => setCreateMode("instance")}
              style={{
                padding: "6px 12px",
                borderRadius: "6px",
                fontSize: "12.5px",
                fontWeight: 600,
                cursor: "pointer",
                background: createMode === "instance" ? "var(--accent)" : "transparent",
                color: createMode === "instance" ? "#fff" : "var(--text-secondary)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              New Object Instance
            </button>
            <button
              type="button"
              onClick={() => setCreateMode("type")}
              style={{
                padding: "6px 12px",
                borderRadius: "6px",
                fontSize: "12.5px",
                fontWeight: 600,
                cursor: "pointer",
                background: createMode === "type" ? "var(--accent)" : "transparent",
                color: createMode === "type" ? "#fff" : "var(--text-secondary)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              New Object Type
            </button>
          </div>

          {createMode === "instance" ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }}>
              <input
                type="text"
                required
                placeholder="Name (e.g. TRK-001)"
                value={newResName}
                onChange={(e) => setNewResName(e.target.value)}
                style={fieldInputStyle}
              />
              <select
                value={newResType}
                onChange={(e) => {
                  setNewResType(e.target.value);
                  const rt = resourceTypes.find((t) => t.type === e.target.value);
                  if (rt) setNewResUnit(rt.defaultUnit);
                }}
                style={fieldInputStyle}
              >
                {resourceTypes.map((rt) => (
                  <option key={rt.type} value={rt.type}>
                    {rt.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                required
                min={0}
                step="any"
                placeholder="Initial Capacity"
                value={newResTotal}
                onChange={(e) => setNewResTotal(e.target.value)}
                style={fieldInputStyle}
              />
              <input
                type="text"
                required
                placeholder="Unit (e.g. USD, GPU_HR)"
                value={newResUnit}
                onChange={(e) => setNewResUnit(e.target.value)}
                style={fieldInputStyle}
              />
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }}>
              <input
                type="text"
                required
                placeholder="Type Name (e.g. Vehicles)"
                value={newTypeName}
                onChange={(e) => setNewTypeName(e.target.value)}
                style={fieldInputStyle}
              />
              <input
                type="text"
                placeholder="Description"
                value={newTypeDesc}
                onChange={(e) => setNewTypeDesc(e.target.value)}
                style={fieldInputStyle}
              />
              <select value={newTypeUnit} onChange={(e) => setNewTypeUnit(e.target.value)} style={fieldInputStyle}>
                {units.map((u) => (
                  <option key={u.symbol} value={u.symbol}>
                    {u.symbol} ({u.name})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button
              type="submit"
              disabled={isSubmitting}
              style={{
                padding: "7px 14px",
                borderRadius: "8px",
                background: "var(--accent)",
                border: "none",
                color: "#fff",
                fontSize: "13px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {isSubmitting ? "Saving..." : createMode === "instance" ? "Create Object" : "Register Type"}
            </button>
          </div>
        </form>
      )}

      {/* Search Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "10px",
          background: "var(--bg-card-solid)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "10px",
          padding: "9px 14px",
        }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--text-dim)" strokeWidth="2">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Find any business object..."
          style={{
            flex: 1,
            background: "transparent",
            border: "none",
            outline: "none",
            color: "var(--text-primary)",
            fontSize: "13.5px",
          }}
        />
      </div>

      {/* Object Type Cards Grid */}
      {isLoading ? (
        <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Loading business objects...</div>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: "12px" }}>
            {typeCards.map((card) => {
              const isSelected = selectedType === card.type;
              return (
                <button
                  key={card.type}
                  type="button"
                  onClick={() => setSelectedType(isSelected ? null : card.type)}
                  style={{
                    textAlign: "left",
                    padding: "16px",
                    borderRadius: "12px",
                    background: isSelected ? "rgba(37, 150, 190, 0.14)" : "var(--bg-card-solid)",
                    border: `1px solid ${isSelected ? "var(--accent, #2596be)" : "var(--border-subtle)"}`,
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: "10px",
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--accent, #2596be)" strokeWidth="2">
                    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                    <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
                    <line x1="12" y1="22.08" x2="12" y2="12" />
                  </svg>
                  <div style={{ fontSize: "26px", fontWeight: 700, color: "var(--text-bright)", lineHeight: 1 }}>
                    {card.count}
                  </div>
                  <div style={{ fontSize: "13px", color: "var(--text-secondary)", fontWeight: 500 }}>
                    {card.name}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Objects Table */}
          <div
            style={{
              background: "var(--bg-card-solid)",
              border: "1px solid var(--border-subtle)",
              borderRadius: "14px",
              padding: "18px 20px",
              display: "flex",
              flexDirection: "column",
              gap: "12px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-bright)", margin: 0 }}>
                  {activeTypeTitle}
                </h3>
                {selectedType && (
                  <button
                    type="button"
                    onClick={() => setSelectedType(null)}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "var(--accent)",
                      fontSize: "12px",
                      cursor: "pointer",
                    }}
                  >
                    Show all
                  </button>
                )}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  aria-label="Filter by status"
                  style={{
                    background: "transparent",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "6px",
                    color: "var(--text-secondary)",
                    fontSize: "12px",
                    padding: "4px 8px",
                  }}
                >
                  <option value="all">All statuses</option>
                  <option value="Available">Available</option>
                  <option value="In Use / Reserved">In Use / Reserved</option>
                  <option value="Depleted">Depleted</option>
                </select>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  title="Export CSV"
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "var(--text-secondary)",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    padding: "4px",
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                </button>
              </div>
            </div>

            {filteredObjects.length === 0 ? (
              <div style={{ fontSize: "13px", color: "var(--text-secondary)", padding: "12px 0" }}>
                No business objects match the current filter.
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13.5px" }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--border-subtle)", color: "var(--text-dim)", textAlign: "left", fontSize: "12px" }}>
                      <th style={{ padding: "8px 4px", fontWeight: 500 }}>Object</th>
                      <th style={{ padding: "8px 4px", fontWeight: 500 }}>Status</th>
                      <th style={{ padding: "8px 4px", fontWeight: 500 }}>Capacity</th>
                      <th style={{ padding: "8px 4px", fontWeight: 500 }}>Type</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredObjects.map((r) => {
                      const st = getObjectStatus(r);
                      return (
                        <tr
                          key={r.id}
                          onClick={() => {
                            setSelectedObjectId(r.id);
                            setDetailTab("properties");
                          }}
                          style={{
                            borderBottom: "1px solid var(--border-subtle)",
                            cursor: "pointer",
                          }}
                        >
                          <td style={{ padding: "11px 4px", color: "var(--accent, #2596be)", fontWeight: 500 }}>
                            {r.name}
                          </td>
                          <td style={{ padding: "11px 4px", color: st.color, fontWeight: 500 }}>
                            {st.label}
                          </td>
                          <td style={{ padding: "11px 4px", color: "var(--text-primary)" }}>
                            {r.availableCapacity.toLocaleString()} / {r.totalCapacity.toLocaleString()} {r.unit}
                          </td>
                          <td style={{ padding: "11px 4px", color: "var(--text-secondary)" }}>
                            {r.type}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const actionPillStyle: React.CSSProperties = {
  padding: "8px 14px",
  borderRadius: "8px",
  background: "rgba(255, 255, 255, 0.04)",
  border: "1px solid var(--border-subtle)",
  color: "var(--text-bright)",
  fontSize: "13px",
  fontWeight: 500,
  cursor: "pointer",
};

const fieldInputStyle: React.CSSProperties = {
  padding: "8px 10px",
  borderRadius: "8px",
  background: "var(--bg-main, #0a0a0a)",
  border: "1px solid var(--border-color-light)",
  color: "var(--text-primary)",
  fontSize: "13px",
};
