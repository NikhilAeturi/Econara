"use client";

import { useState, useEffect, useCallback } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Modal from "@/components/Modal";
import KnowledgeOverview, { type OverviewMemoryItem } from "@/components/knowledge/KnowledgeOverview";
import BusinessObjectsView from "@/components/knowledge/BusinessObjectsView";
import KnowledgeGraphExplorer from "@/components/knowledge/KnowledgeGraphExplorer";
import InstitutionalMemoryView from "@/components/knowledge/InstitutionalMemoryView";
import OntologyView from "@/components/knowledge/OntologyView";
import type { InstitutionalMemoryEntry, MemoryReviewStatus } from "@/lib/knowledge/institutional-memory";
import type {
  UnitDefinition,
  ResourceTypeDefinition,
} from "@/lib/kernel/ontology-types";
import type { Resource } from "@/lib/kernel/types";
import type { BYOCModuleDefinition } from "@/lib/byoc/types";
import { useCapBACAuth } from "@/context/CapBACAuthContext";

import { useHierarchy } from "@/context/HierarchyContext";
import { WorkflowPanel } from "@/components/console/WorkflowPanel";
import Link from "next/link";

const knowledgeSections = [
  ["overview", "Overview"], ["business-objects", "Business objects"], ["knowledge-graph", "Graph"],
  ["institutional-memory", "Memory"], ["ontology", "Ontology"], ["processes", "Processes"],
  ["rules", "Policies"], ["sources", "Sources"], ["review", "Review"], ["grounding", "Evidence"],
] as const;
type TopTab = typeof knowledgeSections[number][0];

interface CapabilityItem {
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

export default function KnowledgePage() {
  const { activeCompanyId, activeCompanyName, loading, error } = useHierarchy();
  const { operator, pending } = useCapBACAuth();
  const tab = useSearchParams().get("tab");
  if (pending || loading) return <p role="status">Loading company knowledge…</p>;
  if (error) return <p role="alert">{error}</p>;
  if (!activeCompanyId) return <p className="console-panel">Select a company.</p>;
  if (!operator) return <main className="console-page console-stack">
    <h1>Company knowledge</h1>
    {tab === "processes" ? <WorkflowPanel scope={{ level: "company", companyId: activeCompanyId }} rollup /> :
      <p className="console-panel">An instance operator can access the company-wide knowledge registry.</p>}
    <div className="console-actions"><Link href="/capabilities">Built-in actions</Link><Link href="/automations">Workflows</Link></div>
  </main>;
  return <OperatorKnowledge key={activeCompanyId} activeCompanyId={activeCompanyId} companyName={activeCompanyName} />;
}

function OperatorKnowledge({ activeCompanyId, companyName }: { activeCompanyId: string; companyName: string }) {
  const companyQuery = `companyId=${encodeURIComponent(activeCompanyId)}`;
  const searchParams = useSearchParams();
  const router = useRouter();
  const topTab = knowledgeSections.find(([tab]) => tab === searchParams.get("tab"))?.[0] ?? "overview";
  const setTopTab = useCallback((tab: TopTab) => router.push(`/knowledge?${companyQuery}&tab=${tab}`), [companyQuery, router]);

  const [operationsCount, setOperationsCount] = useState<number>(0);
  const [ledgerLength, setLedgerLength] = useState<number>(0);

  const [units, setUnits] = useState<UnitDefinition[]>([]);
  const [resourceTypes, setResourceTypes] = useState<ResourceTypeDefinition[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [byocModules, setByocModules] = useState<BYOCModuleDefinition[]>([]);
  const [capabilities, setCapabilities] = useState<CapabilityItem[]>([]);

  const [memories, setMemories] = useState<InstitutionalMemoryEntry[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [inspectingModule, setInspectingModule] = useState<BYOCModuleDefinition | null>(null);
  const loadAll = useCallback(async () => {
    setLoadError("");
    try {
      const [overviewRes, knowledgeRes, capRes, byocRes, memRes] = await Promise.all([
        fetch(`/api/runtime?${companyQuery}&section=operations`),
        fetch(`/api/runtime?${companyQuery}&section=knowledge`),
        fetch(`/api/runtime?${companyQuery}&section=capabilities`),
        fetch(`/api/byoc?${companyQuery}`),
        fetch(`/api/knowledge/memory?${companyQuery}`),
      ]);
      const endpoints = [
        [overviewRes, "operations"], [knowledgeRes, "ontology"], [capRes, "capabilities"],
        [byocRes, "execution policies"], [memRes, "institutional memory"],
      ] as const;
      const unavailable = endpoints.find(([response]) => !response.ok);
      if (unavailable) throw new Error(`Unable to load ${unavailable[1]} (HTTP ${unavailable[0].status}).`);
      const [overview, knowledge, registry, rules, memory] = await Promise.all(endpoints.map(([response]) => response.json()));
      setOperationsCount(overview.operations.length);
      setLedgerLength(overview.integrity.totalEntries);
      setUnits(knowledge.units);
      setResourceTypes(knowledge.resourceTypes);
      setResources(knowledge.resources);
      setCapabilities(registry.capabilities);
      setByocModules(rules.modules);
      setMemories(memory.memories);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load company knowledge.");
    } finally {
      setIsLoading(false);
    }
  }, [companyQuery]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  function notify(type: "success" | "error", message: string) {
    setFeedback({ type, message });
    if (type === "success") {
      setTimeout(() => setFeedback(null), 4000);
    }
  }

  async function handleUpdateMemoryStatus(id: string, reviewStatus: MemoryReviewStatus) {
    try {
      const res = await fetch("/api/knowledge/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_status", companyId: activeCompanyId, id, reviewStatus }),
      });
      if (!res.ok) {
        const result = await res.json();
        throw new Error(result.error ?? "Unable to review this memory.");
      }
      await loadAll();
    } catch (failure) {
      notify("error", failure instanceof Error ? failure.message : "Unable to review this memory.");
    }
  }

  const overviewMemories: OverviewMemoryItem[] = memories.map((m) => ({
    id: m.id,
    title: m.statement,
    kind:
      m.category === "preference"
        ? "Governance Preference"
        : m.category === "practice"
        ? "Episodic Playbook"
        : "Domain Convention",
    content: m.summary || m.context,
    status:
      m.reviewStatus === "accepted"
        ? "active"
        : m.reviewStatus === "proposed"
        ? "pending_review"
        : "archived",
    updatedAt: m.updatedAt,
  }));

  const q = search.toLowerCase();
  const filteredBYOC = byocModules.filter(
    (m) =>
      (selectedCategory === "all" || m.category === selectedCategory) &&
      (m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.actionName.toLowerCase().includes(q))
  );
  const filteredCapabilities = capabilities.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.rawName.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q)
  );

  const activeMemoriesCount = memories.filter((m) => m.reviewStatus === "accepted").length;
  const pendingMemoriesCount = memories.filter((m) => m.reviewStatus === "proposed").length;

  if (isLoading) return <p role="status">Loading company knowledge…</p>;
  if (loadError) return <section className="console-panel console-stack">
    <p role="alert">{loadError}</p>
    <div><button type="button" className="console-button" onClick={() => void loadAll()}>Retry</button></div>
  </section>;

  return (
    <div
      style={{
        maxWidth: "1280px",
        margin: "0 auto",
        width: "100%",
        display: "flex",
        flexDirection: "column",
        gap: "20px",
      }}
    >
        <header className="console-page"><h1>Company knowledge</h1></header>
        <nav className="console-tabs" aria-label="Knowledge sections">
          {knowledgeSections.map(([tab, label]) => <Link key={tab} href={`/knowledge?${companyQuery}&tab=${tab}`}
            aria-current={topTab === tab ? "page" : undefined}>{label}</Link>)}
        </nav>
        {/* ── Feedback Banner ── */}
        {feedback && (
          <div
            style={{
              padding: "10px 14px",
              borderRadius: "8px",
              fontSize: "13px",
              fontWeight: 500,
              background: feedback.type === "success" ? "var(--green-dim)" : "var(--red-dim)",
              border: `1px solid ${feedback.type === "success" ? "var(--green-border)" : "var(--red-border)"}`,
              color: feedback.type === "success" ? "var(--green)" : "var(--red)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span>{feedback.message}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", fontWeight: 700 }}
            >
              ✕
            </button>
          </div>
        )}

        {/* ── Top Action & Filter Toolbar ── */}
        {(topTab === "processes" || topTab === "rules") && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
            <input
              type="text"
              placeholder={`Filter ${topTab}...`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{
                width: "260px",
                padding: "8px 12px",
                borderRadius: "8px",
                background: "var(--bg-card-solid)",
                border: "1px solid var(--border-color-light)",
                color: "var(--text-primary)",
                fontSize: "13px",
                outline: "none",
              }}
            />

          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════
          TAB: OVERVIEW — Grounded knowledge search, updates & attention
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "overview" && (
          <KnowledgeOverview
            companyName={companyName}
            resources={resources}
            resourceTypes={resourceTypes}
            capabilities={capabilities}
            byocModules={byocModules}
            memories={overviewMemories}
            onSelectTab={setTopTab}
          />
        )}

        {/* ═══════════════════════════════════════════════════════════════
          TAB: BUSINESS OBJECTS — Resource Types & Live Instances
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "business-objects" && (
          <BusinessObjectsView
            companyName={companyName}
            resources={resources}
            resourceTypes={resourceTypes}
            units={units}
            capabilities={capabilities}
            byocModules={byocModules}
            isLoading={isLoading}
            onRefresh={loadAll}
            onSelectTab={setTopTab}
            onNotify={notify}
          />
        )}

        {/* ═══════════════════════════════════════════════════════════════
          TAB: KNOWLEDGE GRAPH — Interactive relationship explorer
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "knowledge-graph" && (
          <KnowledgeGraphExplorer
            resources={resources}
            resourceTypes={resourceTypes}
            capabilities={capabilities}
            byocModules={byocModules}
            onSelectTab={setTopTab}
          />
        )}

        {/* ═══════════════════════════════════════════════════════════════
          TAB: INSTITUTIONAL MEMORY — Evolving company knowledge library
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "institutional-memory" && (
          <InstitutionalMemoryView
            memories={memories}
            resources={resources}
            capabilities={capabilities}
            onRefresh={loadAll}
            onSelectTab={setTopTab}
            onNotify={notify}
          />
        )}

        {/* ═══════════════════════════════════════════════════════════════
          TAB: ONTOLOGY — Versioned Schema Registry (Visual, SDK, AI Discovery)
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "ontology" && (
          <OntologyView
            resources={resources}
            resourceTypes={resourceTypes}
            units={units}
            capabilities={capabilities}
            onRefresh={loadAll}
            onNotify={notify}
          />
        )}

        {/* ═══════════════════════════════════════════════════════════════
          TAB: PROCESSES & WORKFLOWS (5W1H+Which Action Contracts)
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "processes" && <WorkflowPanel key={activeCompanyId} scope={{ level: "company", companyId: activeCompanyId }} rollup />}
        {topTab === "processes" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))", gap: "16px" }}>
            {filteredCapabilities.map((cap) => (
              <div key={cap.id} style={cardStyle}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                    <span style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-bright)" }}>{cap.name}</span>
                    <span style={{ ...badgeStyle, background: "var(--green-dim)", color: "var(--green)" }}>{cap.type}</span>
                  </div>
                  <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "8px", lineHeight: 1.45 }}>
                    {cap.description}
                  </p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "12px" }}>
                    <span style={{ fontSize: "11px", fontFamily: "monospace", padding: "2px 8px", borderRadius: "4px", background: "var(--bg-hover)", color: "var(--text-secondary)" }}>
                      {cap.rawName}
                    </span>
                    {cap.hasReservation && <span style={badgeStyle}>Stock Lock (OCC)</span>}
                    {cap.hasCompensate && (
                      <span style={{ ...badgeStyle, background: "var(--amber-dim)", color: "var(--amber)" }}>Saga Rollback</span>
                    )}
                  </div>
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--text-dim)" }}>
                    Roles: {cap.requiredRoles?.join(", ") || "No explicit role requirement"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════
          TAB: RULES & POLICIES (BYOC Business Logic, Guardrails)
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "rules" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              {[
                { id: "all", label: "All Categories" },
                { id: "pricing", label: "Pricing" },
                { id: "dispatch", label: "Dispatch" },
                { id: "compliance", label: "Compliance" },
                { id: "agent", label: "Agent" },
              ].map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  style={chipStyle(selectedCategory === cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))", gap: "16px" }}>
              {filteredBYOC.map((mod) => (
                <div key={mod.id} style={cardStyle}>
                  <div>
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px" }}>
                      <div>
                        <div style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-bright)" }}>{mod.name}</div>
                        <div style={{ fontSize: "11px", color: "var(--text-dim)", textTransform: "uppercase", marginTop: "2px" }}>
                          {mod.category} • v{mod.version}
                        </div>
                      </div>
                      <span style={badgeStyle}>{mod.status}</span>
                    </div>
                    <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "8px", lineHeight: 1.45 }}>
                      {mod.description}
                    </p>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "10px" }}>
                      <span style={{ fontSize: "11px", fontFamily: "monospace", padding: "2px 8px", borderRadius: "4px", background: "var(--bg-hover)", color: "var(--text-secondary)" }}>
                        {mod.actionName}
                      </span>
                      {mod.requiredRoles.map((role) => (
                        <span key={role} style={{ fontSize: "11px", padding: "2px 8px", borderRadius: "4px", background: "var(--bg-hover)", color: "var(--text-dim)" }}>
                          {role}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div style={cardFooterStyle}>
                    <button type="button" onClick={() => setInspectingModule(mod)} style={{ ...linkBtnStyle, color: "var(--text-secondary)" }}>
                      Inspect Code & 5W1H
                    </button>

                  </div>
                </div>
              ))}
            </div>

          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════
          TAB: KNOWLEDGE SOURCES — Where knowledge enters the system
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "sources" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            <div style={cardStyle}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <div style={{ color: "var(--accent)", flexShrink: 0 }}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <ellipse cx="12" cy="5" rx="9" ry="3" />
                    <path d="M3 5v14a9 3 0 0 0 18 0V5" />
                    <path d="M3 12a9 3 0 0 0 18 0" />
                  </svg>
                </div>
                <div>
                  <div style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-bright)" }}>Knowledge Sources</div>
                  <div style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px", lineHeight: 1.5 }}>
                    Data feeds, document repositories, telemetry streams, and external integrations that contribute knowledge to the World Model.
                  </div>
                </div>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "14px" }}>
              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Ontology Registry</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Object types, units, and resource schemas registered through the kernel API.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--text-dim)" }}>{resourceTypes.length} types · {units.length} units</span>
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Cryptographic Ledger</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Append-only hash-chained ledger of all state transitions and bilateral commitments.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--text-dim)" }}>{ledgerLength} blocks</span>
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Operational Telemetry</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Capability execution logs, OCC contention events, and performance trajectories.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--text-dim)" }}>{operationsCount} operations tracked</span>
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>External Integrations</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Webhooks, API connectors, and third-party data feeds ingesting external knowledge.
                </div>
                <div style={cardFooterStyle}>
                  <Link href="/integrations" style={linkBtnStyle}>View integrations →</Link>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════
          TAB: KNOWLEDGE REVIEW — Curation queue for pending items
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "review" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "14px" }}>
              <div style={cardStyle}>
                <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-dim)", fontWeight: 600 }}>Pending Review</div>
                <div style={{ fontSize: "22px", fontWeight: 700, color: pendingMemoriesCount > 0 ? "var(--amber)" : "var(--text-bright)" }}>{pendingMemoriesCount}</div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Memories awaiting curation</div>
              </div>
              <div style={cardStyle}>
                <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-dim)", fontWeight: 600 }}>Active Memories</div>
                <div style={{ fontSize: "22px", fontWeight: 700, color: "var(--green)" }}>{activeMemoriesCount}</div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Accepted company memories</div>
              </div>
              <div style={cardStyle}>
                <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-dim)", fontWeight: 600 }}>Archived</div>
                <div style={{ fontSize: "22px", fontWeight: 700, color: "var(--text-bright)" }}>{memories.filter((m) => m.reviewStatus === "disputed" || m.reviewStatus === "superseded").length}</div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Disputed or superseded</div>
              </div>
            </div>

            {/* Pending Review Queue */}
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Curation Queue</div>
              {memories.filter((m) => m.reviewStatus === "proposed").length === 0 ? (
                <div style={{ ...cardStyle, alignItems: "flex-start", color: "var(--text-secondary)", fontSize: "13px" }}>
                  No items pending review. All submitted memories have been curated.
                </div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", gap: "14px" }}>
                  {memories.filter((m) => m.reviewStatus === "proposed").map((mem) => (
                    <div key={mem.id} style={cardStyle}>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                          <span style={{ fontSize: "14.5px", fontWeight: 600, color: "var(--text-bright)" }}>{mem.statement}</span>
                          <span style={{ ...badgeStyle, background: "var(--amber-dim)", color: "var(--amber)" }}>PROPOSED</span>
                        </div>
                        <div style={{ fontSize: "11px", color: "var(--text-dim)", marginTop: "3px" }}>
                          {mem.category} · {mem.epistemicKind}
                        </div>
                        <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "8px", lineHeight: 1.45 }}>
                          {mem.summary || mem.context}
                        </p>
                      </div>
                      <div style={cardFooterStyle}>
                        <span style={{ color: "var(--text-dim)", fontSize: "11.5px" }}>
                          Submitted {new Date(mem.updatedAt).toLocaleDateString()}
                        </span>
                        <div style={{ display: "flex", gap: "10px" }}>
                          <button type="button" onClick={() => handleUpdateMemoryStatus(mem.id, "accepted")} style={{ ...linkBtnStyle, color: "var(--green)" }}>
                            Accept
                          </button>
                          <button type="button" onClick={() => handleUpdateMemoryStatus(mem.id, "disputed")} style={{ ...linkBtnStyle, color: "var(--text-dim)" }}>
                            Dispute
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════
          TAB: OPERATIONAL EVIDENCE
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "grounding" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            {/* Grounding Architecture Strip */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "14px" }}>
              <div style={cardStyle}>
                <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-dim)", fontWeight: 600 }}>
                  Company ontology
                </div>
                <div style={{ fontSize: "18px", fontWeight: 700, color: "var(--text-bright)" }}>
                  {companyName}
                </div>
                <div style={{ fontSize: "12px", color: "var(--green)" }}>
                  {resourceTypes.length} object types · {units.length} units
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-dim)", fontWeight: 600 }}>
                  Recorded Operations
                </div>
                <div style={{ fontSize: "18px", fontWeight: 700, color: "var(--text-bright)" }}>
                  {operationsCount} Operations · {ledgerLength} Blocks
                </div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  Available for review
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-dim)", fontWeight: 600 }}>
                  Curated Memory Layer
                </div>
                <div style={{ fontSize: "18px", fontWeight: 700, color: "var(--text-bright)" }}>
                  {activeMemoriesCount} Active
                </div>
                <div style={{ fontSize: "12px", color: pendingMemoriesCount > 0 ? "var(--amber)" : "var(--text-secondary)" }}>
                  {pendingMemoriesCount} pending curation review
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-dim)", fontWeight: 600 }}>
                  Execution policies
                </div>
                <div style={{ fontSize: "18px", fontWeight: 700, color: "var(--text-bright)" }}>
                  Runtime policies
                </div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  {byocModules.filter((m) => m.status === "active").length} active rules · {capabilities.length} capabilities
                </div>
              </div>
            </div>

            {/* Grounding Architecture Explanation */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: "14px" }}>
              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Ontology Grounding</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Registered object types, measurement units, and resources describe the company world model.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--text-dim)" }}>{resourceTypes.length} types · {resources.length} instances</span>
                  <button type="button" onClick={() => setTopTab("ontology")} style={linkBtnStyle}>
                    View Ontology →
                  </button>
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Operational evidence</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Recorded operations provide evidence that authorized reviewers can use to curate company knowledge.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--text-dim)" }}>{operationsCount} trajectories</span>
                  <button type="button" onClick={() => setTopTab("review")} style={linkBtnStyle}>Review knowledge →</button>
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Institutional Memory</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Human-curated operating preferences, domain conventions, and governance playbooks available for review.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--text-dim)" }}>{activeMemoriesCount} active directives</span>
                  <button type="button" onClick={() => setTopTab("institutional-memory")} style={linkBtnStyle}>
                    Manage Memory →
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── BYOC Code & 5W1H Inspector Modal ── */}
        {inspectingModule && (
          <Modal
            isOpen={Boolean(inspectingModule)}
            onClose={() => setInspectingModule(null)}
            title={`Inspector: ${inspectingModule.name}`}
            subtitle={`SHA-256: ${inspectingModule.codeHash?.slice(0, 16) || "anchored"}...`}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "14px", maxHeight: "70vh", overflowY: "auto" }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                <div style={{ padding: "10px", borderRadius: "6px", border: "1px solid var(--border-color-light)" }}>
                  <div style={{ fontSize: "11px", fontWeight: 700, color: "var(--accent)", textTransform: "uppercase" }}>WHO (CapBAC)</div>
                  <div style={{ fontSize: "12px", color: "var(--text-primary)", marginTop: "4px" }}>
                    Roles: {inspectingModule.requiredRoles.join(", ") || "None"}
                  </div>
                  <div style={{ fontSize: "11px", color: "var(--text-dim)" }}>Trust: {inspectingModule.minTrustLevel}</div>
                </div>
                <div style={{ padding: "10px", borderRadius: "6px", border: "1px solid var(--border-color-light)" }}>
                  <div style={{ fontSize: "11px", fontWeight: 700, color: "var(--accent)", textTransform: "uppercase" }}>WHICH (State Footprint)</div>
                  <div style={{ fontSize: "12px", color: "var(--text-primary)", marginTop: "4px" }}>
                    Read: {inspectingModule.footprintKeys?.readKeys?.join(", ") || "None"}
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--text-primary)" }}>
                    Write: {inspectingModule.footprintKeys?.writeKeys?.join(", ") || "None"}
                  </div>
                </div>
              </div>
              <pre
                style={{
                  background: "var(--bg-primary)",
                  border: "1px solid var(--border-color-light)",
                  borderRadius: "6px",
                  padding: "12px",
                  fontSize: "12px",
                  fontFamily: "monospace",
                  color: "var(--text-primary)",
                  overflowX: "auto",
                }}
              >
                {inspectingModule.sourceCode}
              </pre>
            </div>
          </Modal>
        )}
    </div>
  );
}

const cardStyle: React.CSSProperties = {
  background: "var(--bg-card-solid)",
  border: "1px solid var(--border-color-light)",
  borderRadius: "10px",
  padding: "18px",
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  gap: "14px",
};

const cardFooterStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  borderTop: "1px solid var(--border-subtle)",
  paddingTop: "10px",
  fontSize: "12px",
};

const badgeStyle: React.CSSProperties = {
  fontSize: "11px",
  fontFamily: "monospace",
  padding: "2px 8px",
  borderRadius: "4px",
  background: "var(--accent-dim)",
  color: "var(--accent)",
};

const linkBtnStyle: React.CSSProperties = {
  background: "none",
  border: "none",
  color: "var(--accent)",
  fontSize: "12px",
  fontWeight: 600,
  cursor: "pointer",
};

function chipStyle(active: boolean): React.CSSProperties {
  return {
    padding: "4px 10px",
    borderRadius: "6px",
    fontSize: "11.5px",
    fontFamily: "monospace",
    cursor: "pointer",
    background: active ? "var(--accent-dim)" : "transparent",
    border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
    color: active ? "var(--accent)" : "var(--text-secondary)",
    fontWeight: active ? 600 : 400,
  };
}
