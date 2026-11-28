"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useCapBACAuth } from "@/context/CapBACAuthContext";
import { useHierarchy } from "@/context/HierarchyContext";
import type { ResourceTypeDefinition, UnitDefinition } from "@/lib/kernel/ontology-types";
import type { Resource } from "@/lib/kernel/types";
import type {
  DiscoveredSchemaProposal,
  OntologyObjectSchema,
  OntologyRegistryState,
  PropertyDataType,
  SchemaImpactReport,
  SchemaPropertyDef,
  SchemaRelationshipDef,
} from "@/lib/knowledge/ontology-registry";
import type { OverviewCapabilityItem } from "./KnowledgeOverview";

interface OntologyViewProps {
  resources: Resource[];
  resourceTypes: ResourceTypeDefinition[];
  units: UnitDefinition[];
  capabilities: OverviewCapabilityItem[];
  onRefresh: () => Promise<void>;
  onNotify: (type: "success" | "error", message: string) => void;
}

type OntologyTopTab = "object_types" | "relationship_types" | "schema_map" | "versions";
type TypeInspectorTab = "properties" | "relationships" | "actions" | "data_mapping" | "history";
type AuthoringMode = "visual" | "sdk" | "ai_discovery";

const PROPERTY_DATA_TYPES: PropertyDataType[] = [
  "Identifier",
  "Text",
  "Number",
  "Weight",
  "Location",
  "Enum",
  "DateTime",
  "Currency",
  "Boolean",
  "Reference",
];

const CORE_TYPES_LIST = [
  { id: "core.company", name: "Company" },
  { id: "core.workspace", name: "Workspace" },
  { id: "core.actor", name: "Actor" },
  { id: "core.capability", name: "Capability" },
  { id: "core.commitment", name: "Commitment" },
  { id: "core.event", name: "Event" },
  { id: "core.resource", name: "Resource" },
];

export default function OntologyView({
  resources,
  units,
  capabilities,
  onRefresh,
  onNotify,
}: OntologyViewProps) {
  const { activeActor } = useCapBACAuth();
  const { activeCompanyId } = useHierarchy();
  const companyId = activeCompanyId || "company-atlas";

  const [topTab, setTopTab] = useState<OntologyTopTab>("object_types");
  const [registry, setRegistry] = useState<OntologyRegistryState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Selected object type inspector
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<TypeInspectorTab>("properties");
  const [showSdkCode, setShowSdkCode] = useState(false);
  const [sdkEditText, setSdkEditText] = useState("");

  // Draft editing state for selected schema
  const [draftProps, setDraftProps] = useState<SchemaPropertyDef[] | null>(null);
  const [draftRels, setDraftRels] = useState<SchemaRelationshipDef[] | null>(null);
  const [impactReport, setImpactReport] = useState<SchemaImpactReport | null>(null);

  // Add Property inline form
  const [showAddProp, setShowAddProp] = useState(false);
  const [newPropName, setNewPropName] = useState("");
  const [newPropType, setNewPropType] = useState<PropertyDataType>("Text");
  const [newPropReq, setNewPropReq] = useState(false);

  // Add Relationship inline form
  const [showAddRel, setShowAddRel] = useState(false);
  const [newRelVerb, setNewRelVerb] = useState("");
  const [newRelTarget, setNewRelTarget] = useState("");

  // Create New Object Type Drawer (3 modes: Visual, SDK, AI Discovery)
  const [showCreatePanel, setShowCreatePanel] = useState(false);
  const [authoringMode, setAuthoringMode] = useState<AuthoringMode>("visual");

  // Visual create fields
  const [createName, setCreateName] = useState("");
  const [createTypeId, setCreateTypeId] = useState("");
  const [createNamespace, setCreateNamespace] = useState("");
  const [createDesc, setCreateDesc] = useState("");
  const [createUnit, setCreateUnit] = useState(units[0]?.symbol || "units");

  // SDK create manifest
  const [sdkCreateJson, setSdkCreateJson] = useState(
    JSON.stringify(
      {
        type: "shipment",
        namespace: "fleet.shipment",
        name: "Shipment",
        description: "Tracked freight shipment unit",
        defaultUnit: "units",
        allowedUnits: ["units", "kg", "TEU"],
        properties: [
          { name: "shipment_id", dataType: "Identifier", required: true },
          { name: "destination", dataType: "Location", required: true },
          { name: "weight", dataType: "Weight", required: true },
          { name: "status", dataType: "Enum", required: true },
          { name: "delivery_deadline", dataType: "DateTime", required: false },
        ],
        relationships: [],
      },
      null,
      2
    )
  );

  // AI Discovery proposals
  const [proposals, setProposals] = useState<DiscoveredSchemaProposal[]>([]);
  const [isDiscovering, setIsDiscovering] = useState(false);

  const loadRegistry = useCallback(async () => {
    try {
      const res = await fetch(`/api/knowledge/ontology?companyId=${encodeURIComponent(companyId)}`);
      if (res.ok) {
        const data = await res.json();
        setRegistry(data.registry || null);
      }
    } catch {}
    finally {
      setIsLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    loadRegistry();
  }, [loadRegistry]);

  const schemas = useMemo(() => registry?.schemas || [], [registry]);

  const selectedSchema: OntologyObjectSchema | null = useMemo(
    () => schemas.find((s) => s.type === selectedTypeId) || null,
    [schemas, selectedTypeId]
  );

  const activeProperties = draftProps ?? selectedSchema?.properties ?? [];
  const activeRelationships = draftRels ?? selectedSchema?.relationships ?? [];
  const hasUnpublishedChanges = draftProps !== null || draftRels !== null;

  useEffect(() => {
    if (selectedSchema) {
      setSdkEditText(
        JSON.stringify(
          {
            type: selectedSchema.type,
            namespace: selectedSchema.namespace,
            name: selectedSchema.name,
            version: selectedSchema.version,
            defaultUnit: selectedSchema.defaultUnit,
            allowedUnits: selectedSchema.allowedUnits,
            properties: activeProperties,
            relationships: activeRelationships,
          },
          null,
          2
        )
      );
    }
  }, [selectedSchema, activeProperties, activeRelationships]);

  async function runImpactCheck(type: string, props: SchemaPropertyDef[]) {
    try {
      const res = await fetch("/api/knowledge/ontology", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "analyze_impact",
          companyId,
          type,
          properties: props,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setImpactReport(data.impact || null);
      }
    } catch {}
  }

  async function handleStageAddProperty(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSchema || !newPropName.trim()) return;
    const nextProps: SchemaPropertyDef[] = [
      ...activeProperties,
      {
        name: newPropName.trim().toLowerCase().replace(/\s+/g, "_"),
        dataType: newPropType,
        required: newPropReq,
      },
    ];
    setDraftProps(nextProps);
    setNewPropName("");
    setNewPropReq(false);
    setShowAddProp(false);
    await runImpactCheck(selectedSchema.type, nextProps);
  }

  async function handleStageAddRelationship(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSchema || !newRelVerb.trim() || !newRelTarget) return;
    const nextRels: SchemaRelationshipDef[] = [
      ...activeRelationships,
      {
        id: `rel-${Date.now()}`,
        sourceType: selectedSchema.type,
        relation: newRelVerb.trim().toLowerCase().replace(/\s+/g, "_"),
        targetType: newRelTarget,
        cardinality: "one_to_many",
      },
    ];
    setDraftRels(nextRels);
    setNewRelVerb("");
    setNewRelTarget("");
    setShowAddRel(false);
    await runImpactCheck(selectedSchema.type, activeProperties);
  }

  async function handlePublishDraft() {
    if (!selectedSchema) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/knowledge/ontology", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish",
          companyId,
          type: selectedSchema.type,
          properties: activeProperties,
          relationships: activeRelationships,
          method: showSdkCode ? "sdk" : "visual",
          author: activeActor?.name || "Developer",
          summary: `Updated ${selectedSchema.name} schema`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Publish failed");
      setRegistry(data.registry);
      setDraftProps(null);
      setDraftRels(null);
      setImpactReport(null);
      onNotify("success", `Published new version for ${selectedSchema.name}.`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to publish schema");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handlePublishSdkEdit() {
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/knowledge/ontology", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish_sdk",
          companyId,
          sdkJson: sdkEditText,
          author: activeActor?.name || "Developer (SDK)",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "SDK publish failed");
      setRegistry(data.registry);
      setDraftProps(null);
      setDraftRels(null);
      setImpactReport(null);
      setShowSdkCode(false);
      onNotify("success", "Published schema update from SDK manifest.");
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Invalid SDK JSON or publish error");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateVisualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!createName.trim()) return;
    const typeSlug =
      createTypeId.trim() ||
      createName
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "_");
    const ns = createNamespace.trim() || `domain.${typeSlug}`;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/knowledge/ontology", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish",
          companyId,
          type: typeSlug,
          name: createName.trim(),
          namespace: ns,
          description: createDesc.trim(),
          defaultUnit: createUnit,
          allowedUnits: [createUnit],
          method: "visual",
          author: activeActor?.name || "Knowledge Administrator",
          summary: `Created ${createName.trim()} via Visual Builder`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create type");
      setRegistry(data.registry);
      setShowCreatePanel(false);
      setCreateName("");
      setCreateTypeId("");
      setCreateNamespace("");
      setCreateDesc("");
      onNotify("success", `Object type "${createName.trim()}" created.`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to create type");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateSdkSubmit(e: React.FormEvent) {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/knowledge/ontology", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish_sdk",
          companyId,
          sdkJson: sdkCreateJson,
          author: activeActor?.name || "Developer (SDK)",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "SDK registration failed");
      setRegistry(data.registry);
      setShowCreatePanel(false);
      onNotify("success", "Object type published from Econara SDK.");
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "SDK publish failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRunDiscovery() {
    setIsDiscovering(true);
    try {
      const res = await fetch("/api/knowledge/ontology", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "discover", companyId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Discovery failed");
      setProposals(data.proposals || []);
    } catch (err: any) {
      onNotify("error", err?.message || "Discovery failed");
    } finally {
      setIsDiscovering(false);
    }
  }

  async function handleAcceptDiscoveryProposal(prop: DiscoveredSchemaProposal) {
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/knowledge/ontology", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish",
          companyId,
          type: prop.type,
          name: prop.name,
          namespace: prop.namespace,
          description: prop.description,
          defaultUnit: prop.defaultUnit,
          allowedUnits: [prop.defaultUnit],
          properties: prop.properties,
          relationships: prop.relationships.map((r, i) => ({ ...r, id: `rel-${Date.now()}-${i}` })),
          method: "ai_discovery",
          author: "AI Discovery Assistant",
          summary: `Adopted ${prop.name} (${prop.sourceEvidence})`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to adopt proposal");
      setRegistry(data.registry);
      setProposals((prev) => prev.filter((p) => p.id !== prop.id));
      onNotify("success", `Published "${prop.name}" into Ontology Registry.`);
      await onRefresh();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to adopt proposal");
    } finally {
      setIsSubmitting(false);
    }
  }

  // All relationship edges across all schemas
  const allRelationships = useMemo(
    () => schemas.flatMap((s) => s.relationships),
    [schemas]
  );

  // ── Type Schema Detail Inspector (Screenshot 2) ──
  if (selectedSchema) {
    const typeActions = capabilities.filter((c) => {
      const tokens = [selectedSchema.type.toLowerCase(), ...selectedSchema.name.toLowerCase().split(/\s+/)].filter(
        (t) => t.length > 3
      );
      return tokens.some((tok) => `${c.rawName} ${c.description}`.toLowerCase().includes(tok));
    });
    const typeHistory = (registry?.versions || []).filter((v) => v.type === selectedSchema.type);

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "960px" }}>
        <button
          type="button"
          onClick={() => {
            setSelectedTypeId(null);
            setDraftProps(null);
            setDraftRels(null);
            setImpactReport(null);
            setShowSdkCode(false);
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
          ← Back to Ontology
        </button>

        <div
          style={{
            background: "var(--bg-card-solid)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "14px",
            padding: "22px",
            display: "flex",
            flexDirection: "column",
            gap: "18px",
          }}
        >
          {/* Header: Name, namespace · Version, and </> SDK button */}
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px" }}>
            <div>
              <h2 style={{ fontSize: "20px", fontWeight: 700, color: "var(--text-bright)", margin: 0 }}>
                {selectedSchema.name}
              </h2>
              <div style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "3px" }}>
                <span style={{ fontFamily: "monospace" }}>{selectedSchema.namespace}</span> · Version {selectedSchema.version}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowSdkCode((v) => !v)}
              title="Toggle Econara SDK Schema Code"
              style={{
                background: showSdkCode ? "rgba(37, 150, 190, 0.16)" : "transparent",
                border: "1px solid var(--border-subtle)",
                borderRadius: "8px",
                padding: "6px 10px",
                color: "var(--accent, #2596be)",
                fontFamily: "monospace",
                fontSize: "13px",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {"</>"}
            </button>
          </div>

          {/* SDK Code Editor Overlay */}
          {showSdkCode && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", padding: "14px", borderRadius: "10px", background: "rgba(10,10,10,0.65)", border: "1px solid var(--border-subtle)" }}>
              <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-bright)" }}>
                Econara SDK Schema Manifest (Versioned Registry)
              </div>
              <textarea
                rows={12}
                value={sdkEditText}
                onChange={(e) => setSdkEditText(e.target.value)}
                style={{
                  ...inputFieldStyle,
                  fontFamily: "monospace",
                  fontSize: "12px",
                  lineHeight: 1.5,
                  resize: "vertical",
                }}
              />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                <button
                  type="button"
                  onClick={() => setShowSdkCode(false)}
                  style={secondaryBtnStyle}
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handlePublishSdkEdit}
                  style={primaryBtnStyle}
                >
                  {isSubmitting ? "Publishing..." : "Publish via SDK"}
                </button>
              </div>
            </div>
          )}

          {/* Inspector Sub-tabs */}
          <div style={{ display: "flex", gap: "20px", borderBottom: "1px solid var(--border-subtle)", paddingBottom: "10px", flexWrap: "wrap" }}>
            {(
              [
                { id: "properties", label: "Properties" },
                { id: "relationships", label: "Relationships" },
                { id: "actions", label: "Actions" },
                { id: "data_mapping", label: "Data Mapping" },
                { id: "history", label: "History" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setInspectorTab(t.id)}
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  fontSize: "13.5px",
                  fontWeight: inspectorTab === t.id ? 600 : 450,
                  color: inspectorTab === t.id ? "var(--accent, #2596be)" : "var(--text-secondary)",
                  cursor: "pointer",
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Properties & Relationships (matching Screenshot 2 layout) */}
          {inspectorTab === "properties" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
              <div>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13.5px" }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--border-subtle)", color: "var(--text-dim)", textAlign: "left", fontSize: "12px" }}>
                      <th style={{ padding: "8px 4px", fontWeight: 500 }}>Property</th>
                      <th style={{ padding: "8px 4px", fontWeight: 500 }}>Data type</th>
                      <th style={{ padding: "8px 4px", fontWeight: 500, textAlign: "right" }}>Required</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeProperties.map((p) => (
                      <tr key={p.name} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                        <td style={{ padding: "10px 4px", color: "var(--text-bright)", fontFamily: "monospace", fontSize: "13px" }}>
                          {p.name}
                        </td>
                        <td style={{ padding: "10px 4px", color: "var(--accent, #2596be)", fontWeight: 500 }}>
                          {p.dataType}
                        </td>
                        <td style={{ padding: "10px 4px", color: "var(--text-primary)", textAlign: "right" }}>
                          {p.required ? "Yes" : "No"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {showAddProp ? (
                  <form onSubmit={handleStageAddProperty} style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "12px", alignItems: "center" }}>
                    <input
                      type="text"
                      required
                      placeholder="property_name"
                      value={newPropName}
                      onChange={(e) => setNewPropName(e.target.value)}
                      style={{ ...inputFieldStyle, flex: 1, minWidth: "150px", fontFamily: "monospace" }}
                    />
                    <select value={newPropType} onChange={(e) => setNewPropType(e.target.value as PropertyDataType)} style={inputFieldStyle}>
                      {PROPERTY_DATA_TYPES.map((dt) => (
                        <option key={dt} value={dt}>
                          {dt}
                        </option>
                      ))}
                    </select>
                    <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12.5px", color: "var(--text-secondary)" }}>
                      <input type="checkbox" checked={newPropReq} onChange={(e) => setNewPropReq(e.target.checked)} />
                      Required
                    </label>
                    <button type="submit" style={primaryBtnStyle}>Add</button>
                    <button type="button" onClick={() => setShowAddProp(false)} style={secondaryBtnStyle}>Cancel</button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowAddProp(true)}
                    style={{
                      marginTop: "12px",
                      background: "transparent",
                      border: "none",
                      color: "var(--accent, #2596be)",
                      fontSize: "13px",
                      fontWeight: 600,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    + Add property
                  </button>
                )}
              </div>

              {/* Relationships Block directly underneath (matching Screenshot 2) */}
              <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "16px", display: "flex", flexDirection: "column", gap: "10px" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-bright)", margin: 0 }}>
                    Relationships
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowAddRel((v) => !v)}
                    style={{ background: "none", border: "none", color: "var(--accent)", fontSize: "12.5px", fontWeight: 600, cursor: "pointer" }}
                  >
                    {showAddRel ? "Cancel" : "+ Add relationship"}
                  </button>
                </div>

                {showAddRel && (
                  <form onSubmit={handleStageAddRelationship} style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <input
                      type="text"
                      required
                      placeholder="relation (e.g. assigned_to)"
                      value={newRelVerb}
                      onChange={(e) => setNewRelVerb(e.target.value)}
                      style={{ ...inputFieldStyle, flex: 1, minWidth: "150px", fontFamily: "monospace" }}
                    />
                    <select value={newRelTarget} onChange={(e) => setNewRelTarget(e.target.value)} required style={inputFieldStyle}>
                      <option value="">Target object type...</option>
                      {schemas
                        .filter((s) => s.type !== selectedSchema.type)
                        .map((s) => (
                          <option key={s.type} value={s.type}>
                            {s.name} ({s.type})
                          </option>
                        ))}
                    </select>
                    <button type="submit" style={primaryBtnStyle}>Stage Link</button>
                  </form>
                )}

                {activeRelationships.length === 0 ? (
                  <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                    No outgoing relationships declared yet for {selectedSchema.name}.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {activeRelationships.map((rel) => {
                      const targetLabel = schemas.find((s) => s.type === rel.targetType)?.name || rel.targetType;
                      return (
                        <div
                          key={rel.id}
                          style={{
                            display: "grid",
                            gridTemplateColumns: "1fr auto 1fr",
                            alignItems: "center",
                            padding: "8px 0",
                            borderBottom: "1px solid var(--border-subtle)",
                            fontSize: "13.5px",
                          }}
                        >
                          <span style={{ color: "var(--text-bright)" }}>{selectedSchema.name}</span>
                          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", color: "var(--text-secondary)", fontSize: "12px" }}>
                            <span>{rel.relation}</span>
                            <span style={{ color: "var(--accent)" }}>→</span>
                          </div>
                          <span style={{ color: "var(--text-bright)", textAlign: "right" }}>{targetLabel}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {inspectorTab === "relationships" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {activeRelationships.length === 0 ? (
                <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                  No declared relationships for {selectedSchema.name}. Use the Properties tab or SDK to add links.
                </div>
              ) : (
                activeRelationships.map((rel) => (
                  <div key={rel.id} style={{ padding: "10px 12px", borderRadius: "8px", background: "rgba(255,255,255,0.03)", border: "1px solid var(--border-subtle)", display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "var(--text-bright)", fontSize: "13px" }}>
                      {selectedSchema.name} <strong>{rel.relation}</strong> {rel.targetType}
                    </span>
                    <span style={{ fontSize: "11.5px", color: "var(--text-dim)" }}>{rel.cardinality}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {inspectorTab === "actions" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {typeActions.length === 0 ? (
                <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                  No 5W1H+Which capabilities directly reference {selectedSchema.name}.
                </div>
              ) : (
                typeActions.map((cap) => (
                  <div key={cap.id} style={{ padding: "10px 12px", borderRadius: "8px", background: "rgba(255,255,255,0.03)", border: "1px solid var(--border-subtle)" }}>
                    <div style={{ fontSize: "13.5px", fontWeight: 600, color: "var(--text-bright)" }}>{cap.name}</div>
                    <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>{cap.description}</div>
                  </div>
                ))
              )}
            </div>
          )}

          {inspectorTab === "data_mapping" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", fontSize: "13.5px" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-dim)" }}>Source System</span>
                <span style={{ color: "var(--text-bright)" }}>{selectedSchema.dataMapping.sourceSystem}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-dim)" }}>Primary Key</span>
                <span style={{ color: "var(--text-bright)", fontFamily: "monospace" }}>{selectedSchema.dataMapping.primaryKey}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-dim)" }}>Allowed Units</span>
                <span style={{ color: "var(--text-bright)", fontFamily: "monospace" }}>{selectedSchema.allowedUnits.join(", ")}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-dim)" }}>Default Unit</span>
                <span style={{ color: "var(--green)", fontFamily: "monospace" }}>{selectedSchema.defaultUnit}</span>
              </div>
            </div>
          )}

          {inspectorTab === "history" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {typeHistory.length === 0 ? (
                <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                  Initial version {selectedSchema.version} active.
                </div>
              ) : (
                typeHistory.map((v) => (
                  <div key={v.id} style={{ padding: "10px 12px", borderRadius: "8px", background: "rgba(255,255,255,0.03)", border: "1px solid var(--border-subtle)", display: "flex", justifyContent: "space-between", gap: "10px" }}>
                    <div>
                      <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-bright)" }}>
                        v{v.version} · {v.summary}
                      </div>
                      <div style={{ fontSize: "11.5px", color: "var(--text-dim)" }}>
                        {v.author} ({v.method}) · {v.affectedRecords} records · {v.affectedWorkflows} workflows
                      </div>
                    </div>
                    <span style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>{new Date(v.timestamp).toLocaleDateString()}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Schema Validation & Pre-Publish Impact Check Footer (matches Screenshot 2) */}
          <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "16px", display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-bright)" }}>
              Schema validation
            </div>

            {!hasUnpublishedChanges ? (
              <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", color: "var(--green, #10b981)" }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="9 12 11.5 14.5 15.5 9.5" />
                </svg>
                <span>Current published schema is valid</span>
              </div>
            ) : (
              <div style={{ padding: "12px 14px", borderRadius: "10px", background: "rgba(245, 158, 11, 0.08)", border: "1px solid rgba(245, 158, 11, 0.3)", display: "flex", flexDirection: "column", gap: "8px" }}>
                <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--amber, #f59e0b)" }}>
                  Pre-Publish Impact Assessment
                </div>
                {impactReport && (
                  <div style={{ fontSize: "12.5px", color: "var(--text-primary)", display: "flex", flexDirection: "column", gap: "4px" }}>
                    <div>• Affected live records: <strong>{impactReport.affectedRecords}</strong></div>
                    <div>• Affected workflows: <strong>{impactReport.affectedCapabilities.length}</strong> {impactReport.affectedCapabilities.length > 0 ? `(${impactReport.affectedCapabilities.join(", ")})` : ""}</div>
                    <div>• Dependent schemas: <strong>{impactReport.dependentSchemas.length}</strong></div>
                    {impactReport.breakingChanges.map((bc, idx) => (
                      <div key={idx} style={{ color: "var(--amber)" }}>⚠ {bc}</div>
                    ))}
                  </div>
                )}
                <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "4px" }}>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftProps(null);
                      setDraftRels(null);
                      setImpactReport(null);
                    }}
                    style={secondaryBtnStyle}
                  >
                    Discard Draft
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handlePublishDraft}
                    style={primaryBtnStyle}
                  >
                    {isSubmitting ? "Publishing..." : "Publish New Version"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── Main Ontology Registry View (Screenshot 1) ──
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "1080px" }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
        <h2 style={{ fontSize: "20px", fontWeight: 700, color: "var(--text-bright)", margin: 0 }}>
          Ontology
        </h2>
        <button
          type="button"
          onClick={() => setShowCreatePanel((v) => !v)}
          style={{
            background: "transparent",
            border: "none",
            color: "var(--accent, #2596be)",
            fontSize: "14px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {showCreatePanel ? "Cancel" : "+ New object type"}
        </button>
      </div>

      {/* 3 Authoring Methods Panel: Visual Builder | Econara SDK | AI-Assisted Discovery */}
      {showCreatePanel && (
        <div
          style={{
            background: "var(--bg-card-solid)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "14px",
            padding: "18px",
            display: "flex",
            flexDirection: "column",
            gap: "14px",
          }}
        >
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {(
              [
                { id: "visual", label: "Visual Builder" },
                { id: "sdk", label: "Econara SDK" },
                { id: "ai_discovery", label: "AI-Assisted Discovery" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setAuthoringMode(m.id);
                  if (m.id === "ai_discovery" && proposals.length === 0) {
                    handleRunDiscovery();
                  }
                }}
                style={{
                  padding: "6px 13px",
                  borderRadius: "8px",
                  fontSize: "12.5px",
                  fontWeight: 600,
                  cursor: "pointer",
                  background: authoringMode === m.id ? "var(--accent)" : "transparent",
                  color: authoringMode === m.id ? "#fff" : "var(--text-secondary)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                {m.label}
              </button>
            ))}
          </div>

          {authoringMode === "visual" && (
            <form onSubmit={handleCreateVisualSubmit} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }}>
                <input
                  type="text"
                  required
                  placeholder="Display Name (e.g. Shipment)"
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
                  style={inputFieldStyle}
                />
                <input
                  type="text"
                  placeholder="Namespace (e.g. fleet.shipment)"
                  value={createNamespace}
                  onChange={(e) => setCreateNamespace(e.target.value)}
                  style={{ ...inputFieldStyle, fontFamily: "monospace" }}
                />
                <select value={createUnit} onChange={(e) => setCreateUnit(e.target.value)} style={inputFieldStyle}>
                  {units.map((u) => (
                    <option key={u.symbol} value={u.symbol}>
                      {u.symbol} ({u.name})
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                placeholder="Description of what this type represents"
                value={createDesc}
                onChange={(e) => setCreateDesc(e.target.value)}
                style={inputFieldStyle}
              />
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="submit" disabled={isSubmitting} style={primaryBtnStyle}>
                  {isSubmitting ? "Publishing..." : "Create Object Type"}
                </button>
              </div>
            </form>
          )}

          {authoringMode === "sdk" && (
            <form onSubmit={handleCreateSdkSubmit} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                Define and version schema manifests programmatically alongside your company code.
              </div>
              <textarea
                rows={10}
                value={sdkCreateJson}
                onChange={(e) => setSdkCreateJson(e.target.value)}
                style={{ ...inputFieldStyle, fontFamily: "monospace", fontSize: "12px", lineHeight: 1.45 }}
              />
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="submit" disabled={isSubmitting} style={primaryBtnStyle}>
                  {isSubmitting ? "Publishing..." : "Publish SDK Schema"}
                </button>
              </div>
            </form>
          )}

          {authoringMode === "ai_discovery" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
                <span style={{ fontSize: "12.5px", color: "var(--text-secondary)" }}>
                  Analyze connected ingress streams, workflows, and units to propose missing schemas.
                </span>
                <button type="button" disabled={isDiscovering} onClick={handleRunDiscovery} style={secondaryBtnStyle}>
                  {isDiscovering ? "Scanning..." : "Re-scan Sources"}
                </button>
              </div>

              {proposals.length === 0 ? (
                <div style={{ fontSize: "13px", color: "var(--text-dim)" }}>
                  {isDiscovering ? "Analyzing enterprise sources..." : "All discovered source entities are already registered in your ontology."}
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {proposals.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        padding: "12px",
                        borderRadius: "10px",
                        background: "rgba(255,255,255,0.03)",
                        border: "1px solid var(--border-subtle)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "12px",
                        flexWrap: "wrap",
                      }}
                    >
                      <div>
                        <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>
                          {p.name} <span style={{ fontSize: "12px", fontFamily: "monospace", color: "var(--text-dim)" }}>({p.namespace})</span>
                        </div>
                        <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
                          {p.sourceEvidence} · {p.properties.length} properties
                        </div>
                      </div>
                      <button type="button" disabled={isSubmitting} onClick={() => handleAcceptDiscoveryProposal(p)} style={primaryBtnStyle}>
                        Adopt & Publish
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Sub-tabs: Object Types | Relationship Types | Schema Map | Versions (matches Screenshot 1) */}
      <div style={{ display: "flex", gap: "20px", borderBottom: "1px solid var(--border-subtle)", paddingBottom: "10px", flexWrap: "wrap" }}>
        {(
          [
            { id: "object_types", label: "Object Types" },
            { id: "relationship_types", label: "Relationship Types" },
            { id: "schema_map", label: "Schema Map" },
            { id: "versions", label: "Versions" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTopTab(t.id)}
            style={{
              background: "transparent",
              border: "none",
              padding: 0,
              fontSize: "13.5px",
              fontWeight: topTab === t.id ? 600 : 450,
              color: topTab === t.id ? "var(--accent, #2596be)" : "var(--text-secondary)",
              cursor: "pointer",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Loading ontology registry...</div>
      ) : topTab === "object_types" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "22px" }}>
          {/* ECONARA CORE TYPES (Locked primitives, matches Screenshot 1) */}
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "11.5px", fontWeight: 700, letterSpacing: "0.06em", color: "var(--text-dim)", textTransform: "uppercase" }}>
              <span>ECONARA CORE TYPES</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              {CORE_TYPES_LIST.map((ct) => (
                <div
                  key={ct.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "10px 4px",
                    borderBottom: "1px solid var(--border-subtle)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-dim)" strokeWidth="2">
                      <rect x="3" y="3" width="18" height="18" rx="3" />
                      <path d="M9 9h6v6H9z" />
                    </svg>
                    <span style={{ fontSize: "14.5px", fontWeight: 500, color: "var(--text-bright)" }}>{ct.name}</span>
                  </div>
                  <span style={{ fontSize: "12.5px", color: "var(--text-dim)" }}>Core</span>
                </div>
              ))}
            </div>
          </div>

          {/* COMPANY-DEFINED TYPES (matches Screenshot 1) */}
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ fontSize: "11.5px", fontWeight: 700, letterSpacing: "0.06em", color: "var(--text-dim)", textTransform: "uppercase" }}>
              COMPANY-DEFINED TYPES
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              {schemas.map((s) => (
                <button
                  key={s.type}
                  type="button"
                  onClick={() => {
                    setSelectedTypeId(s.type);
                    setInspectorTab("properties");
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "12px 4px",
                    background: "transparent",
                    border: "none",
                    borderBottom: "1px solid var(--border-subtle)",
                    cursor: "pointer",
                    textAlign: "left",
                    width: "100%",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--accent, #2596be)" strokeWidth="2">
                      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                    </svg>
                    <div>
                      <div style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-bright)" }}>{s.name}</div>
                      <div style={{ fontSize: "12px", fontFamily: "monospace", color: "var(--text-dim)", marginTop: "2px" }}>
                        {s.namespace}
                      </div>
                    </div>
                  </div>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--text-dim)" strokeWidth="2">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : topTab === "relationship_types" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {allRelationships.length === 0 ? (
            <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
              No relationship types declared across company object schemas yet. Select an object type to add relationships.
            </div>
          ) : (
            allRelationships.map((rel) => (
              <div
                key={rel.id}
                style={{
                  padding: "12px 14px",
                  borderRadius: "10px",
                  background: "var(--bg-card-solid)",
                  border: "1px solid var(--border-subtle)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span style={{ fontSize: "13.5px", color: "var(--text-bright)" }}>
                  <span style={{ fontFamily: "monospace" }}>{rel.sourceType}</span> →{" "}
                  <strong style={{ color: "var(--accent)" }}>{rel.relation}</strong> →{" "}
                  <span style={{ fontFamily: "monospace" }}>{rel.targetType}</span>
                </span>
                <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>{rel.cardinality}</span>
              </div>
            ))
          )}
        </div>
      ) : topTab === "schema_map" ? (
        <div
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
          <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>
            Registered Schema Map ({schemas.length} Object Types · {units.length} Units)
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "10px" }}>
            {schemas.map((s) => (
              <button
                key={s.type}
                type="button"
                onClick={() => setSelectedTypeId(s.type)}
                style={{
                  textAlign: "left",
                  padding: "12px",
                  borderRadius: "10px",
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid var(--border-subtle)",
                  cursor: "pointer",
                }}
              >
                <div style={{ fontSize: "13.5px", fontWeight: 600, color: "var(--text-bright)" }}>{s.name}</div>
                <div style={{ fontSize: "11.5px", fontFamily: "monospace", color: "var(--accent)", marginTop: "2px" }}>
                  v{s.version} · {s.defaultUnit}
                </div>
                <div style={{ fontSize: "11.5px", color: "var(--text-dim)", marginTop: "6px" }}>
                  {s.properties.length} properties · {s.relationships.length} links
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {(registry?.versions || []).length === 0 ? (
            <div style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
              Schema Registry v{registry?.currentVersion || "1.0"} active. Subsequent edits via Visual Builder, SDK, or AI Discovery will be versioned here.
            </div>
          ) : (
            (registry?.versions || []).map((v) => (
              <div
                key={v.id}
                style={{
                  padding: "12px 16px",
                  borderRadius: "10px",
                  background: "var(--bg-card-solid)",
                  border: "1px solid var(--border-subtle)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <div style={{ fontSize: "13.5px", fontWeight: 600, color: "var(--text-bright)" }}>
                    {v.type} · v{v.version} — {v.summary}
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--text-dim)", marginTop: "2px" }}>
                    Method: {v.method} · Author: {v.author} · Impact: {v.affectedRecords} records, {v.affectedWorkflows} workflows
                  </div>
                </div>
                <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  {new Date(v.timestamp).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

const inputFieldStyle: React.CSSProperties = {
  padding: "8px 10px",
  borderRadius: "8px",
  background: "var(--bg-main, #0a0a0a)",
  border: "1px solid var(--border-color-light)",
  color: "var(--text-primary)",
  fontSize: "13px",
  outline: "none",
};

const primaryBtnStyle: React.CSSProperties = {
  padding: "7px 14px",
  borderRadius: "8px",
  background: "var(--accent)",
  border: "none",
  color: "#fff",
  fontSize: "13px",
  fontWeight: 600,
  cursor: "pointer",
};

const secondaryBtnStyle: React.CSSProperties = {
  padding: "7px 12px",
  borderRadius: "8px",
  background: "transparent",
  border: "1px solid var(--border-subtle)",
  color: "var(--text-secondary)",
  fontSize: "12.5px",
  cursor: "pointer",
};
