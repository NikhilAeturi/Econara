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
  Dimension,
  UnitDefinition,
  ResourceTypeDefinition,
} from "@/lib/kernel/ontology-types";
import type { Resource } from "@/lib/kernel/types";
import type { BYOCModuleDefinition, BYOCModuleCategory } from "@/lib/byoc/types";
import { BYOC_DOMAIN_TEMPLATES } from "@/lib/byoc/templates";

type TopTab =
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
type OntologySubTab = "types" | "units" | "instances";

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

interface CompanyMemoryItem {
  id: string;
  title: string;
  kind: "Episodic Playbook" | "Domain Convention" | "Governance Preference";
  content: string;
  status: "active" | "pending_review" | "archived";
  updatedAt: string;
}

const DIMENSIONS: Dimension[] = [
  "currency",
  "time",
  "compute",
  "volume",
  "mass",
  "count",
  "energy",
  "custom",
];

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const MEMORY_STORAGE_KEY = "econara_company_memory_v1";

export default function KnowledgePage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [topTab, setTopTabState] = useState<TopTab>("overview");
  const [ontologySubTab, setOntologySubTab] = useState<OntologySubTab>("types");

  const setTopTab = useCallback(
    (tab: TopTab) => {
      setTopTabState(tab);
      setShowCreateForm(false);
      router.push(`/knowledge?tab=${tab}`);
    },
    [router]
  );

  const [companyName, setCompanyName] = useState<string>("Enterprise Kernel");
  const [operationsCount, setOperationsCount] = useState<number>(0);
  const [ledgerLength, setLedgerLength] = useState<number>(0);

  const [units, setUnits] = useState<UnitDefinition[]>([]);
  const [resourceTypes, setResourceTypes] = useState<ResourceTypeDefinition[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [byocModules, setByocModules] = useState<BYOCModuleDefinition[]>([]);
  const [capabilities, setCapabilities] = useState<CapabilityItem[]>([]);

  const [memories, setMemories] = useState<InstitutionalMemoryEntry[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // ── Create Object / Resource Type state ──
  const [typeName, setTypeName] = useState("");
  const [typeId, setTypeId] = useState("");
  const [typeIdEdited, setTypeIdEdited] = useState(false);
  const [typeDesc, setTypeDesc] = useState("");
  const [typeAllowedUnits, setTypeAllowedUnits] = useState<string[]>(["USD"]);
  const [typeDefaultUnit, setTypeDefaultUnit] = useState("USD");

  // ── Create Unit state ──
  const [unitSymbol, setUnitSymbol] = useState("");
  const [unitName, setUnitName] = useState("");
  const [unitDimension, setUnitDimension] = useState<Dimension>("custom");
  const [unitIsFractional, setUnitIsFractional] = useState(true);
  const [unitPrecision, setUnitPrecision] = useState(2);

  // ── Instantiate Resource state ──
  const [resId, setResId] = useState("");
  const [resIdEdited, setResIdEdited] = useState(false);
  const [resName, setResName] = useState("");
  const [resType, setResType] = useState("compute");
  const [resUnit, setResUnit] = useState("GPU_HR");
  const [resTotal, setResTotal] = useState("1000");

  // ── Quick Fund state ──
  const [fundingId, setFundingId] = useState<string | null>(null);
  const [fundAmount, setFundAmount] = useState("");

  // ── BYOC Rules state ──
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [inspectingModule, setInspectingModule] = useState<BYOCModuleDefinition | null>(null);
  const [runningModuleId, setRunningModuleId] = useState<string | null>(null);
  const [executionResult, setExecutionResult] = useState<any>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");
  const [regName, setRegName] = useState("");
  const [regCategory, setRegCategory] = useState<BYOCModuleCategory>("pricing");
  const [regDescription, setRegDescription] = useState("");
  const [regActionName, setRegActionName] = useState("");
  const [regRoles, setRegRoles] = useState("");
  const [regSourceCode, setRegSourceCode] = useState("");

  const loadAll = useCallback(async () => {
    try {
      const [overviewRes, knowledgeRes, capRes, byocRes, memRes] = await Promise.all([
        fetch("/api/runtime"),
        fetch("/api/runtime?section=knowledge"),
        fetch("/api/runtime?section=capabilities"),
        fetch("/api/byoc"),
        fetch("/api/knowledge/memory"),
      ]);

      if (overviewRes.ok) {
        const oData = await overviewRes.json();
        if (oData.companyName) setCompanyName(oData.companyName);
        if (Array.isArray(oData.operations)) setOperationsCount(oData.operations.length);
        if (typeof oData.ledgerLength === "number") setLedgerLength(oData.ledgerLength);
      }

      if (knowledgeRes.ok) {
        const kData = await knowledgeRes.json();
        setUnits(kData.units || []);
        setResourceTypes(kData.resourceTypes || []);
        setResources(kData.resources || []);
      }

      if (capRes.ok) {
        const cData = await capRes.json();
        setCapabilities(cData.capabilities || []);
      }

      if (byocRes.ok) {
        const bData = await byocRes.json();
        setByocModules(bData.modules || []);
      }

      if (memRes.ok) {
        const mData = await memRes.json();
        setMemories(mData.memories || []);
      }
    } catch (err: any) {
      setFeedback({ type: "error", message: err?.message || "Failed to load company knowledge" });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const tabParam = searchParams?.get("tab") as TopTab | null;
    if (
      tabParam &&
      [
        "overview",
        "business-objects",
        "knowledge-graph",
        "institutional-memory",
        "ontology",
        "processes",
        "rules",
        "sources",
        "review",
        "grounding",
      ].includes(tabParam)
    ) {
      setTopTabState(tabParam);
      setShowCreateForm(false);
    } else if (!tabParam) {
      setTopTabState("overview");
    }
  }, [searchParams]);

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
        body: JSON.stringify({ action: "update_status", id, reviewStatus }),
      });
      if (res.ok) {
        await loadAll();
      }
    } catch {}
  }

  function toggleAllowedUnit(symbol: string) {
    setTypeAllowedUnits((prev) => {
      if (symbol === "*") {
        return prev.includes("*") ? ["units"] : ["*"];
      }
      const withoutWildcard = prev.filter((u) => u !== "*");
      const next = withoutWildcard.includes(symbol)
        ? withoutWildcard.filter((u) => u !== symbol)
        : [...withoutWildcard, symbol];
      if (next.length === 0) return prev;
      if (!next.includes(typeDefaultUnit)) {
        setTypeDefaultUnit(next[0]);
      }
      return next;
    });
  }

  async function handleCreateType(e: React.FormEvent) {
    e.preventDefault();
    const finalId = (typeId || slugify(typeName)).trim();
    if (!finalId || !typeName.trim()) {
      notify("error", "Name and Type ID are required.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "register_ontology",
          resourceTypes: [
            {
              type: finalId,
              name: typeName.trim(),
              description: typeDesc.trim() || undefined,
              allowedUnits: typeAllowedUnits,
              defaultUnit,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to register object type");

      notify("success", `Object type "${typeName.trim()}" registered.`);
      setTypeName("");
      setTypeId("");
      setTypeIdEdited(false);
      setTypeDesc("");
      setShowCreateForm(false);
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "Failed to register object type");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateUnit(e: React.FormEvent) {
    e.preventDefault();
    if (!unitSymbol.trim() || !unitName.trim()) {
      notify("error", "Unit symbol and name are required.");
      return;
    }

    setIsSubmitting(true);
    try {
      const unitPayload: UnitDefinition = {
        symbol: unitSymbol.trim(),
        name: unitName.trim(),
        dimension: unitDimension,
        isFractional: unitIsFractional,
        ...(unitIsFractional ? { precision: unitPrecision } : {}),
      };

      const res = await fetch("/api/runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "register_ontology",
          units: [unitPayload],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to register unit");

      notify("success", `Unit "${unitSymbol.trim()}" registered.`);
      setUnitSymbol("");
      setUnitName("");
      setShowCreateForm(false);
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "Failed to register unit");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateInstance(e: React.FormEvent) {
    e.preventDefault();
    const finalId = (resId || slugify(resName)).trim();
    const totalNum = Number(resTotal);
    if (!finalId || !resName.trim() || isNaN(totalNum) || totalNum < 0) {
      notify("error", "Valid name, ID, and non-negative capacity are required.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "register_ontology",
          resources: [
            {
              id: finalId,
              name: resName.trim(),
              type: resType,
              unit: resUnit,
              totalCapacity: totalNum,
              availableCapacity: totalNum,
              reservedCapacity: 0,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to instantiate resource");

      notify("success", `Instance "${resName.trim()}" created.`);
      setResId("");
      setResIdEdited(false);
      setResName("");
      setResTotal("1000");
      setShowCreateForm(false);
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "Failed to instantiate resource");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleFundResource(resourceId: string) {
    const amountNum = Number(fundAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      notify("error", "Enter a positive amount to add.");
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "fund_resource",
          resourceId,
          amount: amountNum,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to fund resource");
      notify("success", `Added ${amountNum.toLocaleString()} capacity to ${resourceId}.`);
      setFundingId(null);
      setFundAmount("");
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "Failed to fund resource");
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleSelectTemplate(templateId: string) {
    setSelectedTemplateId(templateId);
    const tpl = BYOC_DOMAIN_TEMPLATES.find((t) => t.id === templateId);
    if (tpl) {
      setRegName(tpl.name);
      setRegCategory(tpl.category);
      setRegDescription(tpl.description);
      setRegActionName(tpl.actionName || "");
      setRegRoles(tpl.requiredRoles?.join(", ") || "");
      setRegSourceCode(tpl.sourceCode);
    }
  }

  async function handleRegisterBYOC(e: React.FormEvent) {
    e.preventDefault();
    if (!regName.trim() || !regSourceCode.trim()) {
      notify("error", "Module name and source code are required.");
      return;
    }
    setIsSubmitting(true);
    try {
      const rolesArray = regRoles
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean);

      const res = await fetch("/api/byoc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: regName.trim(),
          category: regCategory,
          description: regDescription.trim(),
          author: "interactive:company-knowledge",
          sourceCode: regSourceCode.trim(),
          actionName: regActionName.trim() || undefined,
          requiredRoles: rolesArray,
          minTrustLevel: "medium" as const,
          timeoutMs: 3000,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Module registration failed");

      notify("success", `BYOC rule "${regName.trim()}" registered.`);
      setRegName("");
      setRegDescription("");
      setRegActionName("");
      setRegSourceCode("");
      setRegRoles("");
      setSelectedTemplateId("");
      setShowCreateForm(false);
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "Module registration failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleExecuteModule(mod: BYOCModuleDefinition) {
    setRunningModuleId(mod.id);
    setExecutionResult(null);

    const input =
      mod.category === "pricing"
        ? { baseRateUsd: 1800, teuCount: 2, congestionFactor: 1.2 }
        : mod.category === "dispatch"
          ? { gpuHours: 12, clusterRegion: "eu-north-nordic" }
          : mod.category === "compliance"
            ? { mwhConsumed: 120, renewableRatio: 0.96, carbonOffsetKg: 3000 }
            : { testParam: 42 };

    try {
      const res = await fetch(`/api/byoc/${mod.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionName: mod.actionName, input }),
      });
      const data = await res.json();
      setExecutionResult(data.operation || data);
    } catch (err: any) {
      setExecutionResult({ error: err?.message || String(err) });
    } finally {
      setRunningModuleId(null);
    }
  }

  async function handleToggleBYOCStatus(modId: string, currentStatus: string) {
    const nextStatus = currentStatus === "active" ? "disabled" : "active";
    try {
      const res = await fetch(`/api/byoc/${modId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (data.success && data.module) {
        setByocModules((prev) => prev.map((m) => (m.id === modId ? data.module : m)));
        if (inspectingModule?.id === modId) setInspectingModule(data.module);
      }
    } catch (err) {
      console.error("Failed to toggle BYOC status:", err);
    }
  }

  function handleSelectTypeForInstance(rt: ResourceTypeDefinition) {
    setResType(rt.type);
    setResUnit(rt.defaultUnit);
    setOntologySubTab("instances");
    setShowCreateForm(true);
  }

  const defaultUnit = typeAllowedUnits.includes("*")
    ? typeDefaultUnit
    : typeAllowedUnits.includes(typeDefaultUnit)
      ? typeDefaultUnit
      : typeAllowedUnits[0] || "units";

  const selectedTypeObj = resourceTypes.find((rt) => rt.type === resType);
  const availableUnitsForSelectedType =
    !selectedTypeObj || selectedTypeObj.allowedUnits.includes("*")
      ? units.map((u) => u.symbol)
      : selectedTypeObj.allowedUnits;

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
  const filteredMemories = memories.filter(
    (m) =>
      m.statement.toLowerCase().includes(q) ||
      m.summary.toLowerCase().includes(q) ||
      m.category.toLowerCase().includes(q)
  );
  const filteredTypes = resourceTypes.filter(
    (rt) =>
      rt.name.toLowerCase().includes(q) ||
      rt.type.toLowerCase().includes(q) ||
      (rt.description || "").toLowerCase().includes(q)
  );
  const filteredUnits = units.filter(
    (u) =>
      u.symbol.toLowerCase().includes(q) ||
      u.name.toLowerCase().includes(q) ||
      u.dimension.toLowerCase().includes(q)
  );
  const filteredResources = resources.filter(
    (r) =>
      r.name.toLowerCase().includes(q) ||
      r.id.toLowerCase().includes(q) ||
      r.type.toLowerCase().includes(q)
  );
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

  const createLabel =
    topTab === "institutional-memory"
      ? "+ Add Company Memory"
      : topTab === "ontology"
        ? ontologySubTab === "types"
          ? "+ New Object Type"
          : ontologySubTab === "units"
            ? "+ New Unit"
            : "+ New Instance"
        : topTab === "business-objects"
          ? "+ New Object Type"
          : topTab === "rules"
            ? "+ New BYOC Rule"
            : null;

  const activeMemoriesCount = memories.filter((m) => m.reviewStatus === "accepted").length;
  const pendingMemoriesCount = memories.filter((m) => m.reviewStatus === "proposed").length;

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
        {topTab !== "overview" && topTab !== "business-objects" && topTab !== "knowledge-graph" && topTab !== "institutional-memory" && topTab !== "ontology" && (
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

            {createLabel && (
              <button
                type="button"
                onClick={() => setShowCreateForm((v) => !v)}
                style={{
                  padding: "8px 14px",
                  borderRadius: "8px",
                  background: showCreateForm ? "var(--bg-card-solid)" : "var(--accent)",
                  border: `1px solid ${showCreateForm ? "var(--border-color-light)" : "var(--accent)"}`,
                  color: showCreateForm ? "var(--text-primary)" : "#ffffff",
                  fontSize: "13px",
                  fontWeight: 600,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {showCreateForm ? "Cancel" : createLabel}
              </button>
            )}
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
            units={units}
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
            units={units}
            capabilities={capabilities}
            byocModules={byocModules}
            memories={overviewMemories}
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
        {topTab === "processes" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: "16px" }}>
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
                    Roles: {cap.requiredRoles?.join(", ") || "Public"}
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
            {showCreateForm && (
              <form onSubmit={handleRegisterBYOC} style={panelStyle}>
                <div style={panelTitleStyle}>Register BYOC Rule / Logic Module</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
                  <label style={labelStyle}>
                    Start from Template
                    <select value={selectedTemplateId} onChange={(e) => handleSelectTemplate(e.target.value)} style={inputStyle}>
                      <option value="">Custom Module...</option>
                      {BYOC_DOMAIN_TEMPLATES.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.category})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={labelStyle}>
                    Module Name *
                    <input
                      type="text"
                      required
                      placeholder="e.g. Dynamic Surge Pricing"
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    Category *
                    <select value={regCategory} onChange={(e) => setRegCategory(e.target.value as BYOCModuleCategory)} style={inputStyle}>
                      <option value="pricing">Pricing</option>
                      <option value="dispatch">Dispatch</option>
                      <option value="compliance">Compliance</option>
                      <option value="agent">Agent</option>
                    </select>
                  </label>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
                  <label style={labelStyle}>
                    Action Name
                    <input
                      type="text"
                      placeholder="e.g. calculate_spot_price"
                      value={regActionName}
                      onChange={(e) => setRegActionName(e.target.value)}
                      style={{ ...inputStyle, fontFamily: "monospace" }}
                    />
                  </label>
                  <label style={labelStyle}>
                    Required CapBAC Roles (comma-separated)
                    <input
                      type="text"
                      placeholder="e.g. pricing_agent, finance_director"
                      value={regRoles}
                      onChange={(e) => setRegRoles(e.target.value)}
                      style={inputStyle}
                    />
                  </label>
                </div>
                <label style={labelStyle}>
                  Description
                  <input
                    type="text"
                    placeholder="What business rule or guardrail does this enforce?"
                    value={regDescription}
                    onChange={(e) => setRegDescription(e.target.value)}
                    style={inputStyle}
                  />
                </label>
                <label style={labelStyle}>
                  Sandbox Source Code *
                  <textarea
                    required
                    rows={6}
                    placeholder="async function execute(input, ctx) { return { ok: true }; }"
                    value={regSourceCode}
                    onChange={(e) => setRegSourceCode(e.target.value)}
                    style={{ ...inputStyle, fontFamily: "monospace", resize: "vertical" }}
                  />
                </label>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button type="submit" disabled={isSubmitting} style={submitBtnStyle}>
                    {isSubmitting ? "Registering..." : "Register BYOC Rule"}
                  </button>
                </div>
              </form>
            )}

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

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: "16px" }}>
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
                      <button
                        type="button"
                        onClick={() => handleToggleBYOCStatus(mod.id, mod.status)}
                        style={{
                          fontSize: "11px",
                          fontWeight: 600,
                          padding: "3px 8px",
                          borderRadius: "4px",
                          border: "none",
                          background: mod.status === "active" ? "var(--green-dim)" : "var(--red-dim)",
                          color: mod.status === "active" ? "var(--green)" : "var(--red)",
                          cursor: "pointer",
                        }}
                      >
                        {mod.status.toUpperCase()}
                      </button>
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
                    <button
                      type="button"
                      disabled={runningModuleId === mod.id || mod.status === "disabled"}
                      onClick={() => handleExecuteModule(mod)}
                      style={{
                        ...submitBtnStyle,
                        padding: "6px 12px",
                        fontSize: "12px",
                        opacity: mod.status === "disabled" ? 0.5 : 1,
                      }}
                    >
                      {runningModuleId === mod.id ? "Running..." : "Execute →"}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {executionResult && (
              <div style={panelStyle}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontSize: "13.5px", fontWeight: 600, color: "var(--accent)" }}>Execution Result</span>
                  <button
                    type="button"
                    onClick={() => setExecutionResult(null)}
                    style={{ background: "none", border: "none", color: "var(--text-secondary)", cursor: "pointer" }}
                  >
                    ✕
                  </button>
                </div>
                <pre
                  style={{
                    background: "var(--bg-primary)",
                    padding: "12px",
                    borderRadius: "6px",
                    fontSize: "12px",
                    fontFamily: "monospace",
                    color: "var(--green)",
                    overflowX: "auto",
                  }}
                >
                  {JSON.stringify(executionResult, null, 2)}
                </pre>
              </div>
            )}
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
                  <span style={{ color: "var(--green)", fontWeight: 600 }}>✓ Connected</span>
                  <span style={{ color: "var(--text-dim)" }}>{resourceTypes.length} types · {units.length} units</span>
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Cryptographic Ledger</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Append-only hash-chained ledger of all state transitions and bilateral commitments.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--green)", fontWeight: 600 }}>✓ Connected</span>
                  <span style={{ color: "var(--text-dim)" }}>{ledgerLength} blocks</span>
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Operational Telemetry</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Capability execution logs, OCC contention events, and performance trajectories.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--green)", fontWeight: 600 }}>✓ Connected</span>
                  <span style={{ color: "var(--text-dim)" }}>{operationsCount} operations tracked</span>
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>External Integrations</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Webhooks, API connectors, and third-party data feeds ingesting external knowledge.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--text-dim)", fontWeight: 600 }}>— Not Configured</span>
                  <button type="button" style={linkBtnStyle}>Configure →</button>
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
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Promoted to active grounding</div>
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
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "14px" }}>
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
          TAB: AI GROUNDING — How the base model is specialized
          ═══════════════════════════════════════════════════════════════ */}
        {topTab === "grounding" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            {/* Grounding Architecture Strip */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "14px" }}>
              <div style={cardStyle}>
                <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-dim)", fontWeight: 600 }}>
                  Base Model Grounding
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
                  Episodic Trajectories
                </div>
                <div style={{ fontSize: "18px", fontWeight: 700, color: "var(--text-bright)" }}>
                  {operationsCount} Operations · {ledgerLength} Blocks
                </div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  Available for skill consolidation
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
                  Context-to-Weights (LoRA)
                </div>
                <div style={{ fontSize: "18px", fontWeight: 700, color: "var(--text-bright)" }}>
                  Base + Live Context
                </div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  {byocModules.filter((m) => m.status === "active").length} active rules · {capabilities.length} workflows
                </div>
              </div>
            </div>

            {/* Grounding Architecture Explanation */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "14px" }}>
              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Ontology Grounding</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  The AI understands your business through its registered object types, measurement units, and resource instances — a dynamic World Model ontology that grounds every inference in your enterprise reality.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--text-dim)" }}>{resourceTypes.length} types · {resources.length} instances</span>
                  <button type="button" onClick={() => setTopTab("ontology")} style={linkBtnStyle}>
                    View Ontology →
                  </button>
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Episodic Learning</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Every operation, Saga execution, and OCC conflict resolution becomes a trajectory the AI can consolidate into operational skills and predictive patterns.
                </div>
                <div style={cardFooterStyle}>
                  <span style={{ color: "var(--text-dim)" }}>{operationsCount} trajectories</span>
                  <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>Auto-consolidated</span>
                </div>
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>Institutional Memory</div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                  Human-curated operating preferences, domain conventions, and governance playbooks that override or supplement base model behavior for your enterprise.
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

const panelStyle: React.CSSProperties = {
  background: "var(--bg-card-solid)",
  border: "1px solid var(--border-active)",
  borderRadius: "10px",
  padding: "20px",
  display: "flex",
  flexDirection: "column",
  gap: "14px",
};

const panelTitleStyle: React.CSSProperties = {
  fontSize: "15px",
  fontWeight: 600,
  color: "var(--text-bright)",
};

const labelStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  fontSize: "12px",
  color: "var(--text-secondary)",
};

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

const inputStyle: React.CSSProperties = {
  padding: "8px 10px",
  borderRadius: "6px",
  background: "var(--bg-primary)",
  border: "1px solid var(--border-color-light)",
  color: "var(--text-primary)",
  fontSize: "13px",
  outline: "none",
};

const submitBtnStyle: React.CSSProperties = {
  padding: "8px 16px",
  borderRadius: "6px",
  background: "var(--accent)",
  border: "none",
  color: "#ffffff",
  fontSize: "13px",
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
