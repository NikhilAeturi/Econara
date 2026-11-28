"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useCapBACAuth } from "@/context/CapBACAuthContext";
import { useHierarchy } from "@/context/HierarchyContext";
import type { Resource } from "@/lib/kernel/types";
import type { ResourceTypeDefinition, UnitDefinition } from "@/lib/kernel/ontology-types";
import type { BYOCModuleDefinition } from "@/lib/byoc/types";

export type KnowledgeTabId =
  | "overview"
  | "business-objects"
  | "knowledge-graph"
  | "institutional-memory"
  | "ontology"
  | "processes"
  | "rules"
  | "sources"
  | "review"
  | "grounding";

export interface OverviewCapabilityItem {
  id: string;
  name: string;
  rawName: string;
  description: string;
  version: string;
  type: "Deterministic" | "Agentic" | "Hybrid" | "Integration";
  status: string;
  requiredRoles: string[];
  hasReservation: boolean;
  hasVerify: boolean;
  hasCompensate: boolean;
}

export interface OverviewMemoryItem {
  id: string;
  title: string;
  kind: "Episodic Playbook" | "Domain Convention" | "Governance Preference";
  content: string;
  status: "active" | "pending_review" | "archived";
  updatedAt: string;
}

interface FileRecord {
  id: string;
  name: string;
  category?: string;
  mimeType?: string;
  updatedAt?: string;
  createdAt?: string;
}

interface StorageSourceRecord {
  id: string;
  name: string;
  provider: string;
  implementationStatus?: string;
}

interface ConnectorRecord {
  id: string;
  name: string;
  description: string;
  protocol: string;
  stats?: {
    totalReceived?: number;
    lastReceivedAt?: string;
  } | null;
}

interface OperationRecord {
  id: string;
  action?: string;
  capability?: string;
  status?: string;
  actorId?: string;
  createdAt?: string;
  timestamp?: string;
}

interface LedgerEntryRecord {
  index?: number;
  eventType?: string;
  timestamp?: string;
  payload?: Record<string, any>;
}

interface PendingApprovalRecord {
  id: string;
  action?: string;
  reason?: string;
  createdAt?: string;
}

interface SearchCitation {
  id: string;
  kind: "Business Record" | "Document" | "Memory" | "Workflow" | "Policy";
  title: string;
  subtitle: string;
  targetTab?: KnowledgeTabId;
  targetHref?: string;
}

interface KnowledgeOverviewProps {
  companyName: string;
  resources: Resource[];
  resourceTypes: ResourceTypeDefinition[];
  units: UnitDefinition[];
  capabilities: OverviewCapabilityItem[];
  byocModules: BYOCModuleDefinition[];
  memories: OverviewMemoryItem[];
  onSelectTab: (tab: KnowledgeTabId) => void;
}

function formatRelativeDay(iso?: string): string {
  if (!iso) return "Recent";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "Recent";
  const diffMs = Date.now() - ts;
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;
  return new Date(ts).toLocaleDateString();
}

function isWithinDays(iso: string | undefined, days: number): boolean {
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= days * 24 * 60 * 60 * 1000;
}

function hasRoleAccess(requiredRoles: string[] | undefined, actorRoles: string[]): boolean {
  if (!requiredRoles || requiredRoles.length === 0) return true;
  if (actorRoles.includes("*")) return true;
  for (const req of requiredRoles) {
    if (actorRoles.includes(req)) return true;
    for (const actorRole of actorRoles) {
      if (actorRole.endsWith(":*")) {
        const prefix = actorRole.slice(0, -2);
        if (req === prefix || req.startsWith(`${prefix}:`)) return true;
      }
    }
  }
  return false;
}

export default function KnowledgeOverview({
  companyName,
  resources,
  resourceTypes,
  units,
  capabilities,
  byocModules,
  memories,
  onSelectTab,
}: KnowledgeOverviewProps) {
  const router = useRouter();
  const { activeActor, activeToken } = useCapBACAuth();
  const { activeCompanyId } = useHierarchy();

  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");

  const [operations, setOperations] = useState<OperationRecord[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApprovalRecord[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntryRecord[]>([]);
  const [ledgerValid, setLedgerValid] = useState<boolean>(true);
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [storageSources, setStorageSources] = useState<StorageSourceRecord[]>([]);
  const [connectors, setConnectors] = useState<ConnectorRecord[]>([]);

  const actorRoles = useMemo(() => activeActor?.roles || ["*"], [activeActor]);
  const actorId = activeActor?.id || "actor:root:admin";
  const companyId = activeCompanyId || "company-atlas";

  useEffect(() => {
    const headers: Record<string, string> = {
      "x-actor-id": actorId,
      "x-company-id": companyId,
    };
    if (activeToken) {
      headers["x-capbac-token"] =
        typeof activeToken === "string" ? activeToken : JSON.stringify(activeToken);
    }

    let cancelled = false;

    Promise.all([
      fetch("/api/runtime?section=operations").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/files", { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/files/sources", { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/ingress/connectors").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([opsData, filesData, sourcesData, connData]) => {
      if (cancelled) return;
      if (opsData) {
        setOperations(opsData.operations || []);
        setPendingApprovals(opsData.pendingApprovals || []);
        setLedgerEntries(opsData.ledgerEntries || []);
        if (opsData.integrity && typeof opsData.integrity.valid === "boolean") {
          setLedgerValid(opsData.integrity.valid);
        }
      }
      if (filesData && Array.isArray(filesData.files)) {
        setFiles(filesData.files);
      }
      if (sourcesData && Array.isArray(sourcesData.sources)) {
        setStorageSources(sourcesData.sources);
      }
      if (connData && Array.isArray(connData.connectors)) {
        setConnectors(connData.connectors);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [actorId, activeToken, companyId]);

  // CapBAC-personalized capabilities & rules
  const authorizedCapabilities = useMemo(
    () => capabilities.filter((c) => hasRoleAccess(c.requiredRoles, actorRoles)),
    [capabilities, actorRoles]
  );

  const authorizedRules = useMemo(
    () => byocModules.filter((m) => hasRoleAccess(m.requiredRoles, actorRoles)),
    [byocModules, actorRoles]
  );

  // Summary Metrics (actionable, not vanity graph stats)
  const totalSourcesCount = connectors.length + storageSources.length;
  const syncedSourcesCount =
    connectors.length +
    storageSources.filter(
      (s) => !s.implementationStatus || s.implementationStatus === "implemented" || s.implementationStatus === "active"
    ).length;

  const pendingMemories = useMemo(
    () => memories.filter((m) => m.status === "pending_review"),
    [memories]
  );
  const needsReviewCount = pendingMemories.length + pendingApprovals.length;
  const highPriorityReviewCount = pendingApprovals.length;

  const recentChangesCount = useMemo(() => {
    const recentOps = operations.filter((op) => isWithinDays(op.timestamp || op.createdAt, 7)).length;
    const recentLedger = ledgerEntries.filter((e) => isWithinDays(e.timestamp, 7)).length;
    const recentMems = memories.filter((m) => isWithinDays(m.updatedAt, 7)).length;
    const recentFiles = files.filter((f) => isWithinDays(f.updatedAt || f.createdAt, 7)).length;
    return recentOps + recentLedger + recentMems + recentFiles;
  }, [operations, ledgerEntries, memories, files]);

  // Grounded Cross-Enterprise Search & Answer
  const searchResult = useMemo(() => {
    const raw = submittedQuery.trim();
    if (!raw) return null;

    const q = raw.toLowerCase();
    const isExplainOps = q.includes("explain") && q.includes("operation");
    const isFindPolicy = q.includes("policy") || q.includes("policies") || q.includes("rule");
    const isRecent = q.includes("recent") || q.includes("changed") || q.includes("update");

    const tokens = q
      .split(/\s+/)
      .filter((t) => t.length > 2 && !["the", "and", "for", "our", "what", "how", "find", "about"].includes(t));

    const matchesText = (text: string) => {
      const lower = text.toLowerCase();
      if (lower.includes(q)) return true;
      if (tokens.length === 0) return false;
      return tokens.some((tok) => lower.includes(tok));
    };

    const citations: SearchCitation[] = [];

    // 1. Business Records (Resources & Types)
    for (const r of resources) {
      if (isExplainOps || matchesText(`${r.name} ${r.id} ${r.type} ${r.unit}`)) {
        citations.push({
          id: `res-${r.id}`,
          kind: "Business Record",
          title: r.name,
          subtitle: `${r.type} · ${r.availableCapacity}/${r.totalCapacity} ${r.unit} available`,
          targetTab: "business-objects",
        });
      }
    }
    for (const rt of resourceTypes) {
      if (matchesText(`${rt.name} ${rt.type} ${rt.description || ""}`)) {
        citations.push({
          id: `rt-${rt.type}`,
          kind: "Business Record",
          title: rt.name,
          subtitle: `Object Type · ${rt.description || rt.type}`,
          targetTab: "ontology",
        });
      }
    }

    // 2. Policies & BYOC Rules
    for (const mod of authorizedRules) {
      if (isFindPolicy || isExplainOps || matchesText(`${mod.name} ${mod.description} ${mod.category} ${mod.actionName}`)) {
        citations.push({
          id: `rule-${mod.id}`,
          kind: "Policy",
          title: mod.name,
          subtitle: `${mod.category} · ${mod.status} · ${mod.description}`,
          targetTab: "rules",
        });
      }
    }

    // 3. Workflows & 5W1H Capabilities
    for (const cap of authorizedCapabilities) {
      if (isExplainOps || matchesText(`${cap.name} ${cap.rawName} ${cap.description} ${cap.type}`)) {
        citations.push({
          id: `cap-${cap.id}`,
          kind: "Workflow",
          title: cap.name,
          subtitle: `${cap.type} · ${cap.description}`,
          targetTab: "processes",
        });
      }
    }

    // 4. Institutional Memory
    for (const mem of memories) {
      if (isRecent || isFindPolicy || matchesText(`${mem.title} ${mem.content} ${mem.kind}`)) {
        citations.push({
          id: `mem-${mem.id}`,
          kind: "Memory",
          title: mem.title,
          subtitle: `${mem.kind} · ${mem.status === "active" ? "Active" : mem.status}`,
          targetTab: "institutional-memory",
        });
      }
    }

    // 5. Documents (Files)
    for (const file of files) {
      if (isRecent || matchesText(`${file.name} ${file.category || ""} ${file.mimeType || ""}`)) {
        citations.push({
          id: `file-${file.id}`,
          kind: "Document",
          title: file.name,
          subtitle: `${file.category || "Document"} · Updated ${formatRelativeDay(file.updatedAt || file.createdAt)}`,
          targetHref: "/files",
        });
      }
    }

    const deduped = citations.slice(0, 8);

    // Build grounded summary strictly from live data
    let summary = "";
    if (isExplainOps) {
      summary = `${companyName} currently operates across ${resourceTypes.length} business object types and ${resources.length} live resource instances, governed by ${authorizedCapabilities.length} authorized 5W1H+Which workflows and ${authorizedRules.filter((r) => r.status === "active").length} active BYOC policies.`;
    } else if (isFindPolicy) {
      const activeRulesCount = authorizedRules.filter((r) => r.status === "active").length;
      const policyMemories = memories.filter((m) => m.kind === "Governance Preference" || m.kind === "Domain Convention").length;
      summary = `Found ${activeRulesCount} active BYOC policies and ${policyMemories} governance/convention directives accessible to ${activeActor?.name || "your role"}.`;
    } else if (isRecent) {
      summary = `In the past 7 days, ${recentChangesCount} changes were recorded across operations, ledger blocks, documents, and institutional memory (${needsReviewCount} items currently need review).`;
    } else if (deduped.length > 0) {
      summary = `Found ${deduped.length} matching records across your authorized enterprise sources for "${raw}".`;
    } else {
      summary = `No matching records found for "${raw}" across business records, documents, memories, workflows, or policies.`;
    }

    return { query: raw, summary, citations: deduped };
  }, [
    submittedQuery,
    resources,
    resourceTypes,
    authorizedRules,
    authorizedCapabilities,
    memories,
    files,
    companyName,
    activeActor,
    recentChangesCount,
    needsReviewCount,
  ]);

  // Important knowledge updates (derived from live state)
  const importantUpdates = useMemo(() => {
    const items: Array<{
      id: string;
      kind: "policy" | "record" | "memory" | "workflow";
      title: string;
      meta: string;
      ts: number;
      targetTab: KnowledgeTabId;
    }> = [];

    for (const mod of authorizedRules.slice(0, 4)) {
      items.push({
        id: `upd-rule-${mod.id}`,
        kind: "policy",
        title: `${mod.name} (${mod.status})`,
        meta: `Rules & Policies · ${mod.category}`,
        ts: Date.now() - 1000 * 60 * 30,
        targetTab: "rules",
      });
    }

    for (const mem of memories.slice(0, 4)) {
      const ts = new Date(mem.updatedAt).getTime() || Date.now();
      items.push({
        id: `upd-mem-${mem.id}`,
        kind: "memory",
        title: mem.title,
        meta: `Institutional Memory · ${formatRelativeDay(mem.updatedAt)}`,
        ts,
        targetTab: "institutional-memory",
      });
    }

    for (const op of operations.slice(-4)) {
      const iso = op.timestamp || op.createdAt;
      const ts = iso ? new Date(iso).getTime() : Date.now();
      items.push({
        id: `upd-op-${op.id}`,
        kind: "record",
        title: `${op.capability || op.action || "Operation"} (${op.status || "recorded"})`,
        meta: `Operations · ${formatRelativeDay(iso)}`,
        ts,
        targetTab: "processes",
      });
    }

    if (items.length === 0 && resources.length > 0) {
      for (const r of resources.slice(0, 3)) {
        items.push({
          id: `upd-res-${r.id}`,
          kind: "record",
          title: `${r.name} — ${r.availableCapacity}/${r.totalCapacity} ${r.unit} available`,
          meta: `Business Objects · Live`,
          ts: Date.now(),
          targetTab: "business-objects",
        });
      }
    }

    return items.sort((a, b) => b.ts - a.ts).slice(0, 4);
  }, [authorizedRules, memories, operations, resources]);

  // Requires attention (real anomalies, pending reviews, low reserves, disabled policies)
  const attentionItems = useMemo(() => {
    const alerts: Array<{
      id: string;
      severity: "warning" | "clock";
      title: string;
      subtitle: string;
      onClick: () => void;
    }> = [];

    if (!ledgerValid) {
      alerts.push({
        id: "att-ledger",
        severity: "warning",
        title: "Ledger integrity verification failed",
        subtitle: "Cryptographic hash chain mismatch detected",
        onClick: () => router.push("/security"),
      });
    }

    if (pendingApprovals.length > 0) {
      alerts.push({
        id: "att-approvals",
        severity: "warning",
        title: `${pendingApprovals.length} governance approval${pendingApprovals.length > 1 ? "s" : ""} pending`,
        subtitle: "High-stakes actions awaiting human sign-off",
        onClick: () => router.push("/operations"),
      });
    }

    if (pendingMemories.length > 0) {
      alerts.push({
        id: "att-mem-review",
        severity: "clock",
        title: `${pendingMemories.length} knowledge directive${pendingMemories.length > 1 ? "s" : ""} awaiting review`,
        subtitle: "Pending curation before AI grounding",
        onClick: () => onSelectTab("review"),
      });
    }

    const lowResources = resources.filter((r) => r.totalCapacity > 0 && r.availableCapacity / r.totalCapacity < 0.2);
    for (const lr of lowResources.slice(0, 2)) {
      alerts.push({
        id: `att-res-${lr.id}`,
        severity: "warning",
        title: `${lr.name} capacity below 20%`,
        subtitle: `${lr.availableCapacity} of ${lr.totalCapacity} ${lr.unit} remaining`,
        onClick: () => onSelectTab("business-objects"),
      });
    }

    const disabledRules = authorizedRules.filter((m) => m.status === "disabled");
    if (disabledRules.length > 0) {
      alerts.push({
        id: "att-disabled-rules",
        severity: "clock",
        title: `${disabledRules.length} BYOC polic${disabledRules.length > 1 ? "ies are" : "y is"} disabled`,
        subtitle: disabledRules.map((d) => d.name).slice(0, 2).join(", "),
        onClick: () => onSelectTab("rules"),
      });
    }

    return alerts;
  }, [ledgerValid, pendingApprovals, pendingMemories, resources, authorizedRules, onSelectTab, router]);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSubmittedQuery(query.trim());
  };

  const handleQuickPrompt = (prompt: string) => {
    setQuery(prompt);
    setSubmittedQuery(prompt);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px", maxWidth: "1080px" }}>
      {/* ── Personalization & Context Strip ── */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
        <div>
          <h2 style={{ fontSize: "20px", fontWeight: 700, color: "var(--text-bright)", letterSpacing: "-0.02em", margin: 0 }}>
            Company Knowledge
          </h2>
          <div style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "2px" }}>
            {companyName}
          </div>
        </div>
        {activeActor && (
          <div
            style={{
              fontSize: "11.5px",
              color: "var(--text-secondary)",
              background: "var(--bg-card-solid)",
              border: "1px solid var(--border-subtle)",
              padding: "5px 10px",
              borderRadius: "999px",
            }}
          >
            Scoped to <span style={{ color: "var(--text-bright)", fontWeight: 600 }}>{activeActor.name}</span>
          </div>
        )}
      </div>

      {/* ── Hero Search / Ask Card ── */}
      <div
        style={{
          background: "linear-gradient(180deg, rgba(37, 150, 190, 0.08) 0%, var(--bg-card-solid) 100%)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "14px",
          padding: "20px",
          display: "flex",
          flexDirection: "column",
          gap: "14px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--accent, #2596be)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z" />
            <path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z" />
            <path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4" />
          </svg>
          <span style={{ fontSize: "17px", fontWeight: 600, color: "var(--text-bright)" }}>
            What would you like to know?
          </span>
        </div>

        <form
          onSubmit={handleSubmitSearch}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "10px",
            background: "var(--bg-main, #0a0a0a)",
            border: "1px solid var(--border-color-light, rgba(255,255,255,0.12))",
            borderRadius: "10px",
            padding: "6px 8px 6px 14px",
          }}
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search or ask about your company..."
            style={{
              flex: 1,
              background: "transparent",
              border: "none",
              outline: "none",
              color: "var(--text-primary)",
              fontSize: "14px",
            }}
          />
          <button
            type="submit"
            aria-label="Search company knowledge"
            style={{
              width: "30px",
              height: "30px",
              borderRadius: "50%",
              border: "1px solid var(--accent, #2596be)",
              background: "rgba(37, 150, 190, 0.14)",
              color: "var(--accent, #2596be)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="19" x2="12" y2="5" />
              <polyline points="5 12 12 5 19 12" />
            </svg>
          </button>
        </form>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
          {["Explain our operations", "Find a policy", "What changed recently?"].map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => handleQuickPrompt(prompt)}
              style={{
                padding: "6px 12px",
                borderRadius: "8px",
                background: "rgba(255, 255, 255, 0.04)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-secondary)",
                fontSize: "12.5px",
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* ── Grounded AI Answer & Source Citations ── */}
        {searchResult && (
          <div
            style={{
              marginTop: "4px",
              padding: "14px",
              borderRadius: "10px",
              background: "rgba(10, 10, 10, 0.65)",
              border: "1px solid var(--border-subtle)",
              display: "flex",
              flexDirection: "column",
              gap: "12px",
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px" }}>
              <div style={{ fontSize: "13.5px", color: "var(--text-bright)", lineHeight: 1.55 }}>
                {searchResult.summary}
              </div>
              <button
                type="button"
                onClick={() => setSubmittedQuery("")}
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--text-dim)",
                  cursor: "pointer",
                  fontSize: "12px",
                  flexShrink: 0,
                }}
              >
                Clear
              </button>
            </div>

            {searchResult.citations.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-dim)" }}>
                  Referenced Sources ({searchResult.citations.length})
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "8px" }}>
                  {searchResult.citations.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        if (c.targetHref) router.push(c.targetHref);
                        else if (c.targetTab) onSelectTab(c.targetTab);
                      }}
                      style={{
                        textAlign: "left",
                        padding: "9px 11px",
                        borderRadius: "8px",
                        background: "var(--bg-card-solid)",
                        border: "1px solid var(--border-subtle)",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        gap: "3px",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                        <span style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--text-bright)" }}>
                          {c.title}
                        </span>
                        <span style={{ fontSize: "10px", fontWeight: 600, color: "var(--accent)", textTransform: "uppercase" }}>
                          {c.kind}
                        </span>
                      </div>
                      <span style={{ fontSize: "11.5px", color: "var(--text-secondary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {c.subtitle}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── 3-Column Actionable Summary Strip ── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "12px" }}>
        <button
          type="button"
          onClick={() => onSelectTab("sources")}
          style={metricCardBtnStyle}
        >
          <span style={{ fontSize: "13px", color: "var(--text-secondary)", fontWeight: 500 }}>
            Knowledge sources
          </span>
          <span style={{ fontSize: "28px", fontWeight: 700, color: "var(--text-bright)", lineHeight: 1.15 }}>
            {totalSourcesCount}
          </span>
          <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>
            {syncedSourcesCount} synchronized
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab("review")}
          style={metricCardBtnStyle}
        >
          <span style={{ fontSize: "13px", color: "var(--text-secondary)", fontWeight: 500 }}>
            Needs review
          </span>
          <span style={{ fontSize: "28px", fontWeight: 700, color: "var(--text-bright)", lineHeight: 1.15 }}>
            {needsReviewCount}
          </span>
          <span style={{ fontSize: "12px", color: highPriorityReviewCount > 0 ? "var(--amber)" : "var(--text-dim)" }}>
            {highPriorityReviewCount > 0 ? `${highPriorityReviewCount} high priority` : "No urgent blockers"}
          </span>
        </button>

        <div style={metricCardBtnStyle}>
          <span style={{ fontSize: "13px", color: "var(--text-secondary)", fontWeight: 500 }}>
            Recent changes
          </span>
          <span style={{ fontSize: "28px", fontWeight: 700, color: "var(--text-bright)", lineHeight: 1.15 }}>
            {recentChangesCount}
          </span>
          <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>
            Past 7 days
          </span>
        </div>
      </div>

      {/* ── Important Knowledge Updates ── */}
      <div style={sectionCardStyle}>
        <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-bright)", margin: "0 0 12px 0" }}>
          Important knowledge updates
        </h3>

        {importantUpdates.length === 0 ? (
          <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
            No recent knowledge updates recorded yet.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column" }}>
            {importantUpdates.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.targetTab)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "12px",
                  padding: "12px 4px",
                  background: "transparent",
                  border: "none",
                  borderTop: idx > 0 ? "1px solid var(--border-subtle)" : "none",
                  cursor: "pointer",
                  textAlign: "left",
                  width: "100%",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
                  <span style={{ color: "var(--accent, #2596be)", display: "flex", flexShrink: 0 }}>
                    {item.kind === "policy" ? (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      </svg>
                    ) : item.kind === "memory" ? (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                        <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                      </svg>
                    ) : (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <ellipse cx="12" cy="5" rx="9" ry="3" />
                        <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
                        <path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3" />
                      </svg>
                    )}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: "13.5px", fontWeight: 500, color: "var(--text-bright)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {item.title}
                    </div>
                    <div style={{ fontSize: "12px", color: "var(--text-dim)", marginTop: "2px" }}>
                      {item.meta}
                    </div>
                  </div>
                </div>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--text-dim)" strokeWidth="2" style={{ flexShrink: 0 }}>
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── Requires Attention ── */}
      <div style={sectionCardStyle}>
        <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-bright)", margin: "0 0 12px 0" }}>
          Requires attention
        </h3>

        {attentionItems.length === 0 ? (
          <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "13px", color: "var(--green, #10b981)" }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span>All knowledge sources, policies, and conservation invariants are healthy.</span>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {attentionItems.map((alert) => (
              <button
                key={alert.id}
                type="button"
                onClick={alert.onClick}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "12px",
                  background: "transparent",
                  border: "none",
                  padding: "4px 0",
                  cursor: "pointer",
                  textAlign: "left",
                  width: "100%",
                }}
              >
                <span style={{ color: "var(--amber, #f59e0b)", display: "flex", flexShrink: 0 }}>
                  {alert.severity === "warning" ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                      <line x1="12" y1="9" x2="12" y2="13" />
                      <line x1="12" y1="17" x2="12.01" y2="17" />
                    </svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                  )}
                </span>
                <div>
                  <div style={{ fontSize: "13.5px", fontWeight: 500, color: "var(--text-bright)" }}>
                    {alert.title}
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--text-dim)", marginTop: "2px" }}>
                    {alert.subtitle}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── Explore Knowledge ── */}
      <div style={sectionCardStyle}>
        <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-bright)", margin: "0 0 14px 0" }}>
          Explore knowledge
        </h3>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "10px" }}>
          <button type="button" onClick={() => onSelectTab("business-objects")} style={exploreTileStyle}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--accent, #2596be)" strokeWidth="2">
              <ellipse cx="12" cy="5" rx="9" ry="3" />
              <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
              <path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3" />
            </svg>
            <span>Business Objects</span>
          </button>

          <button type="button" onClick={() => onSelectTab("knowledge-graph")} style={exploreTileStyle}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--accent, #2596be)" strokeWidth="2">
              <circle cx="12" cy="5" r="2" />
              <circle cx="5" cy="19" r="2" />
              <circle cx="19" cy="19" r="2" />
              <path d="M12 7v5m0 0-5.5 5.5M12 12l5.5 5.5" />
            </svg>
            <span>Knowledge Graph</span>
          </button>

          <button type="button" onClick={() => onSelectTab("institutional-memory")} style={exploreTileStyle}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--accent, #2596be)" strokeWidth="2">
              <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
              <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
            </svg>
            <span>Institutional Memory</span>
          </button>

          <button type="button" onClick={() => onSelectTab("processes")} style={exploreTileStyle}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--accent, #2596be)" strokeWidth="2">
              <rect x="3" y="3" width="6" height="6" rx="1.5" />
              <rect x="15" y="15" width="6" height="6" rx="1.5" />
              <path d="M9 6h4a2 2 0 0 1 2 2v7" />
            </svg>
            <span>Workflows</span>
          </button>
        </div>
      </div>
    </div>
  );
}

const metricCardBtnStyle: React.CSSProperties = {
  background: "var(--bg-card-solid)",
  border: "1px solid var(--border-subtle)",
  borderRadius: "12px",
  padding: "16px 18px",
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "8px",
  textAlign: "left",
  cursor: "pointer",
};

const sectionCardStyle: React.CSSProperties = {
  background: "var(--bg-card-solid)",
  border: "1px solid var(--border-subtle)",
  borderRadius: "14px",
  padding: "18px 20px",
};

const exploreTileStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  padding: "12px 14px",
  borderRadius: "10px",
  background: "rgba(255, 255, 255, 0.03)",
  border: "1px solid var(--border-subtle)",
  color: "var(--text-bright)",
  fontSize: "13.5px",
  fontWeight: 500,
  cursor: "pointer",
  textAlign: "left",
};
