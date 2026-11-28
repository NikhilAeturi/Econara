"use client";

import React, { useMemo, useState } from "react";
import { useCapBACAuth } from "@/context/CapBACAuthContext";
import { useHierarchy } from "@/context/HierarchyContext";
import type {
  EpistemicKind,
  InstitutionalMemoryEntry,
  MemoryCategory,
  MemoryReviewStatus,
} from "@/lib/knowledge/institutional-memory";
import type { Resource } from "@/lib/kernel/types";
import type { OverviewCapabilityItem, KnowledgeTabId } from "./KnowledgeOverview";

interface InstitutionalMemoryViewProps {
  memories: InstitutionalMemoryEntry[];
  resources: Resource[];
  capabilities: OverviewCapabilityItem[];
  onRefresh: () => Promise<void>;
  onSelectTab: (tab: KnowledgeTabId) => void;
  onNotify: (type: "success" | "error", message: string) => void;
}

const CATEGORY_LABELS: Record<MemoryCategory, { filterLabel: string; cardHeading: string }> = {
  decision: { filterLabel: "Decisions", cardHeading: "Decision record" },
  lesson: { filterLabel: "Lessons", cardHeading: "Lesson learned" },
  practice: { filterLabel: "Practices", cardHeading: "Standard practice" },
  preference: { filterLabel: "Preferences", cardHeading: "Operating preference" },
  hypothesis: { filterLabel: "Hypotheses", cardHeading: "Proposed insight" },
};

function getStatusDisplay(entry: InstitutionalMemoryEntry): { label: string; color: string } {
  const isStale =
    (entry.validity.expiresAt && new Date(entry.validity.expiresAt).getTime() < Date.now()) ||
    (entry.validity.reviewBy && new Date(entry.validity.reviewBy).getTime() < Date.now());

  if (isStale && entry.reviewStatus === "accepted") {
    return { label: "Review overdue", color: "var(--amber, #f59e0b)" };
  }
  switch (entry.reviewStatus) {
    case "accepted":
      return {
        label: entry.category === "preference" ? "Approved guidance" : entry.category === "decision" ? "Published" : "Evidence reviewed",
        color: "var(--green, #10b981)",
      };
    case "proposed":
      return { label: "Pending review", color: "var(--amber, #f59e0b)" };
    case "disputed":
      return { label: "Disputed", color: "var(--red, #ef4444)" };
    case "superseded":
      return { label: "Superseded", color: "var(--text-dim, #71717a)" };
  }
}

export default function InstitutionalMemoryView({
  memories,
  resources,
  capabilities,
  onRefresh,
  onSelectTab,
  onNotify,
}: InstitutionalMemoryViewProps) {
  const { activeActor } = useCapBACAuth();
  const { activeCompanyId } = useHierarchy();
  const companyId = activeCompanyId || "company-atlas";

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<MemoryCategory | "all">("all");
  const [epistemicFilter, setEpistemicFilter] = useState<EpistemicKind | "all">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form state
  const [statement, setStatement] = useState("");
  const [summary, setSummary] = useState("");
  const [category, setCategory] = useState<MemoryCategory>("lesson");
  const [epistemicKind, setEpistemicKind] = useState<EpistemicKind>("observation");
  const [evidenceText, setEvidenceText] = useState("");
  const [context, setContext] = useState("");
  const [reviewBy, setReviewBy] = useState("");
  const [selectedRelatedId, setSelectedRelatedId] = useState("");

  const filteredMemories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter((m) => {
      if (categoryFilter !== "all" && m.category !== categoryFilter) return false;
      if (epistemicFilter !== "all" && m.epistemicKind !== epistemicFilter) return false;
      if (!q) return true;
      return (
        m.statement.toLowerCase().includes(q) ||
        m.summary.toLowerCase().includes(q) ||
        m.context.toLowerCase().includes(q) ||
        m.contributor.name.toLowerCase().includes(q) ||
        m.relatedObjects.some((ro) => ro.label.toLowerCase().includes(q))
      );
    });
  }, [memories, categoryFilter, epistemicFilter, search]);

  const selectedMemory = useMemo(
    () => memories.find((m) => m.id === selectedId) || null,
    [memories, selectedId]
  );

  async function handleCreateMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!statement.trim()) return;
    setIsSubmitting(true);
    try {
      const relatedObjects = [];
      if (selectedRelatedId) {
        const resMatch = resources.find((r) => r.id === selectedRelatedId);
        const capMatch = capabilities.find((c) => c.rawName === selectedRelatedId);
        if (resMatch) relatedObjects.push({ id: resMatch.id, label: resMatch.name, kind: "Resource" });
        else if (capMatch) relatedObjects.push({ id: capMatch.rawName, label: capMatch.name, kind: "Workflow" });
      }

      const contributorKind = activeActor?.id.includes(":agent:")
        ? "agent"
        : activeActor?.id.includes(":system:")
        ? "system"
        : "human";

      const res = await fetch("/api/knowledge/memory", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-company-id": companyId,
          "x-actor-id": activeActor?.id || "actor:root:admin",
        },
        body: JSON.stringify({
          action: "create",
          companyId,
          statement: statement.trim(),
          summary: summary.trim(),
          category,
          epistemicKind,
          evidence: evidenceText.trim()
            ? [
                {
                  id: `ev-${Date.now()}`,
                  label: evidenceText.trim(),
                  sourceType: "manual",
                  ref: evidenceText.trim(),
                },
              ]
            : [],
          context: context.trim() || "Company-wide",
          contributor: {
            id: activeActor?.id || "actor:root:admin",
            name: activeActor?.name || "Executive Operator",
            kind: contributorKind,
          },
          validity: {
            validFrom: new Date().toISOString(),
            reviewBy: reviewBy ? new Date(reviewBy).toISOString() : undefined,
          },
          relatedObjects,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save memory");
      onNotify("success", "Memory submitted as Proposed (pending governance review).");
      setStatement("");
      setSummary("");
      setEvidenceText("");
      setContext("");
      setReviewBy("");
      setSelectedRelatedId("");
      setShowAddForm(false);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to create memory");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleStatusChange(id: string, reviewStatus: MemoryReviewStatus) {
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/knowledge/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-company-id": companyId },
        body: JSON.stringify({ action: "update_status", companyId, id, reviewStatus }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update status");
      onNotify("success", `Memory marked as ${reviewStatus}.`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to update memory status");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleProposeFromEvents() {
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/knowledge/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-company-id": companyId },
        body: JSON.stringify({ action: "propose_from_events", companyId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Proposal scan failed");
      if (data.proposedCount > 0) {
        onNotify("success", `Proposed ${data.proposedCount} candidate memor${data.proposedCount === 1 ? "y" : "ies"} from live business events.`);
      } else {
        onNotify("success", "No new uncaptured anomalies or observations found in recent events.");
      }
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to scan events");
    } finally {
      setIsSubmitting(false);
    }
  }

  // ── Memory Detail Inspector ──
  if (selectedMemory) {
    const statusInfo = getStatusDisplay(selectedMemory);
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "960px" }}>
        <button
          type="button"
          onClick={() => setSelectedId(null)}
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
          ← Back to Institutional Memory
        </button>

        <div
          style={{
            background: "var(--bg-card-solid)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "14px",
            padding: "22px",
            display: "flex",
            flexDirection: "column",
            gap: "16px",
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12px", color: "var(--text-dim)" }}>
                <span>{CATEGORY_LABELS[selectedMemory.category].cardHeading}</span>
                <span>·</span>
                <span style={{ color: selectedMemory.epistemicKind === "observation" ? "var(--accent)" : "#a78bfa", fontWeight: 600 }}>
                  {selectedMemory.epistemicKind === "observation" ? "Observation (Measured outcome)" : "Conclusion (Requires evidence)"}
                </span>
              </div>
              <h3 style={{ fontSize: "19px", fontWeight: 700, color: "var(--text-bright)", margin: "6px 0 0 0" }}>
                {selectedMemory.statement}
              </h3>
            </div>
            <span style={{ fontSize: "13px", fontWeight: 600, color: statusInfo.color }}>
              {statusInfo.label}
            </span>
          </div>

          {selectedMemory.summary && (
            <p style={{ fontSize: "14px", color: "var(--text-primary)", lineHeight: 1.55, margin: 0 }}>
              {selectedMemory.summary}
            </p>
          )}

          {/* Structured 8-Field Governance Table */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px", borderTop: "1px solid var(--border-subtle)", paddingTop: "14px" }}>
            <div>
              <div style={fieldLabelStyle}>Context & Conditions</div>
              <div style={fieldValueStyle}>{selectedMemory.context}</div>
            </div>
            <div>
              <div style={fieldLabelStyle}>Contributor</div>
              <div style={fieldValueStyle}>
                {selectedMemory.contributor.name} ({selectedMemory.contributor.kind})
              </div>
            </div>
            <div>
              <div style={fieldLabelStyle}>Review Status</div>
              <div style={{ ...fieldValueStyle, textTransform: "capitalize" }}>{selectedMemory.reviewStatus}</div>
            </div>
            <div>
              <div style={fieldLabelStyle}>Validity Period</div>
              <div style={fieldValueStyle}>
                From {new Date(selectedMemory.validity.validFrom).toLocaleDateString()}
                {selectedMemory.validity.reviewBy ? ` · Review by ${new Date(selectedMemory.validity.reviewBy).toLocaleDateString()}` : ""}
              </div>
            </div>
          </div>

          {/* Evidence (Reverse Provenance) */}
          <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "14px", display: "flex", flexDirection: "column", gap: "8px" }}>
            <div style={fieldLabelStyle}>Supporting Evidence ({selectedMemory.evidence.length})</div>
            {selectedMemory.evidence.length === 0 ? (
              <div style={{ fontSize: "12.5px", color: "var(--amber)" }}>
                No supporting evidence attached yet. Conclusions should reference operational records or documents before acceptance.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {selectedMemory.evidence.map((ev) => (
                  <div
                    key={ev.id}
                    style={{
                      padding: "8px 10px",
                      borderRadius: "8px",
                      background: "rgba(255,255,255,0.03)",
                      border: "1px solid var(--border-subtle)",
                      fontSize: "12.5px",
                      display: "flex",
                      justifyContent: "space-between",
                      gap: "10px",
                    }}
                  >
                    <span style={{ color: "var(--text-bright)" }}>{ev.label}</span>
                    <span style={{ color: "var(--text-dim)", fontFamily: "monospace" }}>{ev.sourceType}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Related Objects */}
          {selectedMemory.relatedObjects.length > 0 && (
            <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "14px", display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={fieldLabelStyle}>Related Objects</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                {selectedMemory.relatedObjects.map((ro) => (
                  <button
                    key={ro.id}
                    type="button"
                    onClick={() => onSelectTab(ro.kind === "Workflow" ? "processes" : "business-objects")}
                    style={{
                      padding: "5px 11px",
                      borderRadius: "999px",
                      background: "rgba(37,150,190,0.12)",
                      border: "1px solid rgba(37,150,190,0.28)",
                      color: "var(--accent)",
                      fontSize: "12px",
                      cursor: "pointer",
                    }}
                  >
                    {ro.label} · {ro.kind}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Review Governance Actions */}
          <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "14px", display: "flex", flexWrap: "wrap", gap: "10px" }}>
            {selectedMemory.reviewStatus !== "accepted" && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleStatusChange(selectedMemory.id, "accepted")}
                style={{
                  padding: "7px 14px",
                  borderRadius: "8px",
                  background: "rgba(16, 185, 129, 0.16)",
                  border: "1px solid var(--green)",
                  color: "var(--green)",
                  fontSize: "12.5px",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Accept into Authoritative Memory
              </button>
            )}
            {selectedMemory.reviewStatus !== "disputed" && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleStatusChange(selectedMemory.id, "disputed")}
                style={{
                  padding: "7px 14px",
                  borderRadius: "8px",
                  background: "rgba(239, 68, 68, 0.12)",
                  border: "1px solid var(--red)",
                  color: "var(--red)",
                  fontSize: "12.5px",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Mark Disputed
              </button>
            )}
            {selectedMemory.reviewStatus !== "superseded" && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handleStatusChange(selectedMemory.id, "superseded")}
                style={{
                  padding: "7px 14px",
                  borderRadius: "8px",
                  background: "transparent",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-secondary)",
                  fontSize: "12.5px",
                  cursor: "pointer",
                }}
              >
                Mark Superseded
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "1080px" }}>
      {/* Header (matches Screenshot 1: Institutional Memory + "+ Add memory") */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
        <h2 style={{ fontSize: "20px", fontWeight: 700, color: "var(--text-bright)", margin: 0 }}>
          Institutional Memory
        </h2>
        <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleProposeFromEvents}
            style={{
              background: "transparent",
              border: "1px solid var(--border-subtle)",
              borderRadius: "8px",
              padding: "6px 11px",
              color: "var(--text-secondary)",
              fontSize: "12.5px",
              cursor: "pointer",
            }}
          >
            Propose from events
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--accent, #2596be)",
              fontSize: "14px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {showAddForm ? "Cancel" : "+ Add memory"}
          </button>
        </div>
      </div>

      {/* Add Memory Structured Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreateMemory}
          style={{
            background: "var(--bg-card-solid)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "14px",
            padding: "18px",
            display: "flex",
            flexDirection: "column",
            gap: "12px",
          }}
        >
          <div style={{ fontSize: "14.5px", fontWeight: 600, color: "var(--text-bright)" }}>
            Propose Institutional Memory
          </div>
          <input
            type="text"
            required
            placeholder="Statement: What did the company learn or decide?"
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            style={inputFieldStyle}
          />
          <textarea
            rows={2}
            placeholder="Rationale / Summary: Explain the interpretation or operational guidance..."
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            style={{ ...inputFieldStyle, resize: "vertical" }}
          />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }}>
            <select value={category} onChange={(e) => setCategory(e.target.value as MemoryCategory)} style={inputFieldStyle}>
              <option value="decision">Decision</option>
              <option value="lesson">Lesson</option>
              <option value="practice">Practice</option>
              <option value="preference">Preference</option>
              <option value="hypothesis">Hypothesis</option>
            </select>
            <select value={epistemicKind} onChange={(e) => setEpistemicKind(e.target.value as EpistemicKind)} style={inputFieldStyle}>
              <option value="observation">Observation (Measured outcome)</option>
              <option value="conclusion">Conclusion (Requires evidence)</option>
            </select>
            <input
              type="text"
              placeholder="Context (e.g. Peak hours / EU-North)"
              value={context}
              onChange={(e) => setContext(e.target.value)}
              style={inputFieldStyle}
            />
            <input
              type="date"
              title="Validity review-by date"
              value={reviewBy}
              onChange={(e) => setReviewBy(e.target.value)}
              style={inputFieldStyle}
            />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px" }}>
            <input
              type="text"
              placeholder="Evidence pointer (ledger block, operation ID, or document)"
              value={evidenceText}
              onChange={(e) => setEvidenceText(e.target.value)}
              style={inputFieldStyle}
            />
            <select value={selectedRelatedId} onChange={(e) => setSelectedRelatedId(e.target.value)} style={inputFieldStyle}>
              <option value="">Link related object or workflow (optional)</option>
              {resources.map((r) => (
                <option key={r.id} value={r.id}>
                  Resource: {r.name}
                </option>
              ))}
              {capabilities.map((c) => (
                <option key={c.rawName} value={c.rawName}>
                  Workflow: {c.name}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "11.5px", color: "var(--text-dim)" }}>
              New memories enter as Pending Review until explicitly accepted (governed consolidation).
            </span>
            <button
              type="submit"
              disabled={isSubmitting}
              style={{
                padding: "8px 16px",
                borderRadius: "8px",
                background: "var(--accent)",
                border: "none",
                color: "#fff",
                fontSize: "13px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {isSubmitting ? "Submitting..." : "Submit Proposal"}
            </button>
          </div>
        </form>
      )}

      {/* Search Bar (matches Screenshot 1) */}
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
          placeholder="Search decisions, lessons and practices..."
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

      {/* Category & Epistemic Pills (matches Screenshot 1) */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
        {(
          [
            { id: "all", label: "All" },
            { id: "decision", label: "Decisions" },
            { id: "lesson", label: "Lessons" },
            { id: "practice", label: "Practices" },
            { id: "preference", label: "Preferences" },
            { id: "hypothesis", label: "Hypotheses" },
          ] as const
        ).map((pill) => {
          const active = categoryFilter === pill.id;
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => setCategoryFilter(pill.id)}
              style={{
                padding: "6px 13px",
                borderRadius: "999px",
                fontSize: "12.5px",
                fontWeight: active ? 600 : 450,
                background: active ? "rgba(255,255,255,0.12)" : "transparent",
                border: `1px solid ${active ? "rgba(255,255,255,0.28)" : "var(--border-subtle)"}`,
                color: active ? "var(--text-bright)" : "var(--text-secondary)",
                cursor: "pointer",
              }}
            >
              {pill.label}
            </button>
          );
        })}

        <select
          value={epistemicFilter}
          onChange={(e) => setEpistemicFilter(e.target.value as any)}
          aria-label="Filter by epistemic kind"
          style={{
            marginLeft: "auto",
            background: "var(--bg-card-solid)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "999px",
            padding: "5px 12px",
            color: "var(--text-secondary)",
            fontSize: "12px",
          }}
        >
          <option value="all">Observations & Conclusions</option>
          <option value="observation">Observations Only</option>
          <option value="conclusion">Conclusions Only</option>
        </select>
      </div>

      {/* Memory Cards List (matches Screenshots 1 & 2) */}
      {filteredMemories.length === 0 ? (
        <div
          style={{
            background: "var(--bg-card-solid)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "14px",
            padding: "24px",
            color: "var(--text-secondary)",
            fontSize: "13.5px",
          }}
        >
          No institutional memories match this filter yet. Click <strong style={{ color: "var(--accent)" }}>+ Add memory</strong> or{" "}
          <strong>Propose from events</strong> to capture company decisions, lessons, and operating practices.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {filteredMemories.map((mem) => {
            const st = getStatusDisplay(mem);
            const heading = CATEGORY_LABELS[mem.category].cardHeading;
            return (
              <button
                key={mem.id}
                type="button"
                onClick={() => setSelectedId(mem.id)}
                style={{
                  background: "var(--bg-card-solid)",
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "14px",
                  padding: "18px 20px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                  textAlign: "left",
                  cursor: "pointer",
                  width: "100%",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", gap: "8px" }}>
                  <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>{heading}</span>
                  <span style={{ fontSize: "11px", color: mem.epistemicKind === "observation" ? "var(--accent)" : "#a78bfa" }}>
                    {mem.epistemicKind === "observation" ? "Observation" : "Conclusion"}
                  </span>
                </div>

                <div style={{ fontSize: "17px", fontWeight: 700, color: "var(--text-bright)", lineHeight: 1.3 }}>
                  {mem.statement}
                </div>

                {(mem.summary || mem.context) && (
                  <div style={{ fontSize: "13.5px", color: "var(--text-secondary)", lineHeight: 1.45 }}>
                    {mem.summary || mem.context}
                  </div>
                )}

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", marginTop: "4px", fontSize: "12.5px" }}>
                  <span style={{ color: "var(--text-dim)" }}>{mem.contributor.name}</span>
                  <span style={{ color: st.color, fontWeight: 500 }}>{st.label}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const fieldLabelStyle: React.CSSProperties = {
  fontSize: "11px",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: "var(--text-dim)",
  marginBottom: "4px",
};

const fieldValueStyle: React.CSSProperties = {
  fontSize: "13px",
  color: "var(--text-bright)",
};

const inputFieldStyle: React.CSSProperties = {
  padding: "9px 12px",
  borderRadius: "8px",
  background: "var(--bg-main, #0a0a0a)",
  border: "1px solid var(--border-color-light)",
  color: "var(--text-primary)",
  fontSize: "13px",
  outline: "none",
};
