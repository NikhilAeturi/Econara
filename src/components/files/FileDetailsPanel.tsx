"use client";

import React, { useMemo, useState } from "react";
import {
  Activity,
  Bot,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  History,
  Link2,
  Network,
  RotateCcw,
  Share2,
  Shield,
  Star,
  Trash2,
  Workflow,
  X,
} from "lucide-react";
import type {
  DeploymentRecord,
  EnterpriseGraphLink,
  FileNode,
  FileOperationAudit,
  FilePermission,
  FileShareGrant,
  FileVersion,
  GraphRelationType,
  GraphTargetType,
} from "@/lib/files/types";
import {
  formatActorLabel,
  formatBytes,
  formatFullDate,
  getFileIcon,
  getHumanFileTypeLabel,
  getSourceLabel,
} from "./file-ui-utils";

export interface AvailableGraphTargets {
  capabilities: Array<{ id: string; label: string }>;
  resources: Array<{ id: string; label: string }>;
  resourceTypes: Array<{ id: string; label: string }>;
  units: Array<{ id: string; label: string }>;
  byocModules: Array<{ id: string; label: string }>;
  deployments: Array<{ id: string; label: string }>;
}

interface FileDetailsPanelProps {
  companyId: string;
  file: FileNode;
  workspaceName?: string;
  projectName?: string;
  isStarred: boolean;
  onToggleStar: (fileId: string) => void;
  onClose: () => void;
  versions: FileVersion[];
  graphLinks: Array<{ link: EnterpriseGraphLink; resolved: any }>;
  deploymentBindings: DeploymentRecord[];
  shares: FileShareGrant[];
  audits: FileOperationAudit[];
  previewText: string | null;
  editingText: string;
  setEditingText: (val: string) => void;
  isEditingContent: boolean;
  setIsEditingContent: (val: boolean) => void;
  isSubmitting: boolean;
  onSaveInlineContent: () => Promise<void>;
  onDeleteFile: (file: FileNode) => Promise<void>;
  onRestoreFile: (file: FileNode) => Promise<void>;
  onShareSubmit: (grantee: string, perm: FilePermission) => Promise<void>;
  onAttachGraphLink: (input: {
    targetType: GraphTargetType;
    targetId: string;
    relation: GraphRelationType;
    verifyTarget: boolean;
  }) => Promise<void>;
  onDetachGraphLink: (linkId: string) => Promise<void>;
  availableGraphTargets: AvailableGraphTargets | null;
}

type RelationshipSection =
  | "actions"
  | "agents"
  | "graph"
  | "deployments"
  | "permissions"
  | "versions"
  | "activity";

const GRAPH_TARGET_TYPES: Array<{ value: GraphTargetType; label: string }> = [
  { value: "capability", label: "Business Action (5W1H)" },
  { value: "ontology_resource", label: "Ontology Resource" },
  { value: "ontology_resource_type", label: "Ontology Resource Type" },
  { value: "ontology_unit", label: "Ontology Unit" },
  { value: "byoc_module", label: "BYOC Module" },
  { value: "deployment", label: "Deployment" },
  { value: "commitment", label: "Commitment / Contract" },
  { value: "operation", label: "Operation" },
  { value: "ledger_entry", label: "Ledger Entry" },
  { value: "knowledge_node", label: "Knowledge Node" },
];

const GRAPH_RELATIONS: GraphRelationType[] = [
  "REFERENCES",
  "GENERATED_BY_CAPABILITY",
  "IMPLEMENTED_BY_BYOC",
  "DEPLOYED_AS",
  "GOVERNED_BY_ONTOLOGY",
  "EVIDENCES_COMMITMENT",
  "RECORDED_IN_LEDGER",
  "BELONGS_TO_WORKFLOW",
];

export default function FileDetailsPanel({
  companyId,
  file,
  workspaceName,
  projectName,
  isStarred,
  onToggleStar,
  onClose,
  versions,
  graphLinks,
  deploymentBindings,
  shares,
  audits,
  previewText,
  editingText,
  setEditingText,
  isEditingContent,
  setIsEditingContent,
  isSubmitting,
  onSaveInlineContent,
  onDeleteFile,
  onRestoreFile,
  onShareSubmit,
  onAttachGraphLink,
  onDetachGraphLink,
  availableGraphTargets,
}: FileDetailsPanelProps) {
  const [expandedSection, setExpandedSection] = useState<RelationshipSection | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  // Share inline form
  const [shareGrantee, setShareGrantee] = useState("");
  const [sharePerm, setSharePerm] = useState<FilePermission>("read");

  // Graph Link inline form
  const [graphTargetType, setGraphTargetType] = useState<GraphTargetType>("capability");
  const [graphTargetId, setGraphTargetId] = useState("");
  const [graphRelation, setGraphRelation] = useState<GraphRelationType>("REFERENCES");
  const [verifyGraphTarget, setVerifyGraphTarget] = useState(true);

  const toggleSection = (sec: RelationshipSection) => {
    setExpandedSection((prev) => (prev === sec ? null : sec));
  };

  // Derive Business Actions (capabilities)
  const businessActions = useMemo(() => {
    const items: Array<{ id: string; label: string; linkId?: string }> = [];
    if (file.generatedByCapability) {
      items.push({ id: file.generatedByCapability, label: file.generatedByCapability });
    }
    for (const { link, resolved } of graphLinks) {
      if (link.targetType === "capability" || link.targetType === "byoc_module") {
        if (!items.some((i) => i.id === link.targetId)) {
          items.push({
            id: link.targetId,
            label: resolved?.label || link.targetId,
            linkId: link.id,
          });
        }
      }
    }
    return items;
  }, [file.generatedByCapability, graphLinks]);

  // Derive Connected Agents from creator, shares, and audits
  const connectedAgents = useMemo(() => {
    const agentMap = new Map<string, { id: string; label: string; role: string }>();
    if (file.createdByActorType === "agent") {
      agentMap.set(file.ownerActorId, {
        id: file.ownerActorId,
        label: formatActorLabel(file.ownerActorId, "agent"),
        role: "Creator",
      });
    }
    for (const s of shares) {
      if (!s.revokedAt && s.granteeActorId && s.granteeActorId.includes("agent")) {
        agentMap.set(s.granteeActorId, {
          id: s.granteeActorId,
          label: formatActorLabel(s.granteeActorId, "agent"),
          role: s.permissions.join(", "),
        });
      }
    }
    for (const a of audits) {
      if (a.actorType === "agent" && !agentMap.has(a.actorId)) {
        agentMap.set(a.actorId, {
          id: a.actorId,
          label: formatActorLabel(a.actorId, "agent"),
          role: a.action,
        });
      }
    }
    return Array.from(agentMap.values());
  }, [file.createdByActorType, file.ownerActorId, shares, audits]);

  // Derive Knowledge Graph summary
  const knowledgeLinks = useMemo(
    () =>
      graphLinks.filter(
        ({ link }) => link.targetType !== "capability" && link.targetType !== "deployment"
      ),
    [graphLinks]
  );

  // Derive Deployments
  const deploymentsSummary = useMemo(() => {
    const active = deploymentBindings.find((d) => d.status === "active") || deploymentBindings[0];
    if (active) {
      return `${active.targetEnv === "production" ? "Production" : "Staging"} v${active.pinnedVersion}`;
    }
    const depLink = graphLinks.find((g) => g.link.targetType === "deployment");
    if (depLink) return depLink.resolved?.label || depLink.link.targetId;
    return "Not deployed";
  }, [deploymentBindings, graphLinks]);

  // Derive Permissions summary
  const activeShares = useMemo(() => shares.filter((s) => !s.revokedAt), [shares]);
  const permissionsSummary = useMemo(() => {
    const ownerLabel = formatActorLabel(file.ownerActorId, file.createdByActorType);
    if (activeShares.length === 0) return ownerLabel;
    return `${ownerLabel} (+${activeShares.length})`;
  }, [file.ownerActorId, file.createdByActorType, activeShares.length]);

  const targetSuggestions = useMemo(() => {
    if (!availableGraphTargets) return [];
    switch (graphTargetType) {
      case "capability":
        return availableGraphTargets.capabilities;
      case "ontology_resource":
        return availableGraphTargets.resources;
      case "ontology_resource_type":
        return availableGraphTargets.resourceTypes;
      case "ontology_unit":
        return availableGraphTargets.units;
      case "byoc_module":
        return availableGraphTargets.byocModules;
      case "deployment":
        return availableGraphTargets.deployments;
      default:
        return [];
    }
  }, [availableGraphTargets, graphTargetType]);

  const latestAuthor =
    versions[0]?.authorActorId || file.ownerActorId;
  const latestAuthorType =
    versions[0]?.authorActorType || file.createdByActorType;

  return (
    <aside
      style={{
        width: "360px",
        flexShrink: 0,
        border: "1px solid var(--border-subtle)",
        borderRadius: "10px",
        background: "var(--bg-card-solid)",
        display: "flex",
        flexDirection: "column",
        maxHeight: "calc(100vh - 130px)",
        overflow: "hidden",
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: "16px",
          borderBottom: "1px solid var(--border-subtle)",
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: "10px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
          {getFileIcon(file, 20)}
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: "14.5px",
                fontWeight: 650,
                color: "var(--text-bright)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {file.name}
            </div>
            <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>
              {getHumanFileTypeLabel(file)} · {formatBytes(file.sizeBytes)}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => onToggleStar(file.id)}
            title={isStarred ? "Remove from Starred" : "Add to Starred"}
            style={{
              background: "none",
              border: "none",
              color: isStarred ? "var(--amber)" : "var(--text-dim)",
              cursor: "pointer",
              padding: "4px",
              display: "flex",
            }}
          >
            <Star size={15} fill={isStarred ? "currentColor" : "none"} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details panel"
            style={{
              background: "none",
              border: "none",
              color: "var(--text-dim)",
              cursor: "pointer",
              padding: "4px",
              display: "flex",
            }}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div
        style={{
          padding: "16px",
          overflowY: "auto",
          flex: 1,
          display: "flex",
          flexDirection: "column",
          gap: "18px",
        }}
      >
        {/* Quick Actions */}
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          <a
            href={`/api/files/${encodeURIComponent(file.id)}/download?companyId=${encodeURIComponent(companyId)}`}
            style={actionPillStyle}
          >
            <Download size={12} /> Download
          </a>
          {(previewText !== null || file.mimeType.startsWith("image/")) && (
            <button
              type="button"
              onClick={() => setShowPreview((p) => !p)}
              style={{
                ...actionPillStyle,
                borderColor: showPreview ? "var(--accent)" : "var(--border-subtle)",
                color: showPreview ? "var(--accent)" : "var(--text-primary)",
              }}
            >
              <Edit3 size={12} /> {showPreview ? "Hide Preview" : "Preview / Edit"}
            </button>
          )}
          <button
            type="button"
            onClick={() => toggleSection("permissions")}
            style={actionPillStyle}
          >
            <Share2 size={12} /> Share
          </button>
          {file.deletedAt === null ? (
            <button
              type="button"
              onClick={() => onDeleteFile(file)}
              style={{ ...actionPillStyle, color: "var(--red)" }}
            >
              <Trash2 size={12} /> Trash
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onRestoreFile(file)}
              style={{ ...actionPillStyle, color: "var(--green)" }}
            >
              <RotateCcw size={12} /> Restore
            </button>
          )}
        </div>

        {/* Inline Preview / Editor */}
        {showPreview && (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {file.mimeType.startsWith("image/") ? (
              <img
                src={`/api/files/${encodeURIComponent(file.id)}/download?companyId=${encodeURIComponent(companyId)}&inline=1`}
                alt={file.name}
                style={{ maxWidth: "100%", borderRadius: "6px", border: "1px solid var(--border-subtle)" }}
              />
            ) : previewText !== null ? (
              isEditingContent ? (
                <>
                  <textarea
                    rows={8}
                    value={editingText}
                    onChange={(e) => setEditingText(e.target.value)}
                    style={{ ...inputStyle, fontFamily: "monospace", fontSize: "11.5px", resize: "vertical" }}
                  />
                  <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end" }}>
                    <button type="button" onClick={() => setIsEditingContent(false)} style={actionPillStyle}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={onSaveInlineContent}
                      style={{
                        ...actionPillStyle,
                        background: "var(--accent)",
                        color: "#fff",
                        borderColor: "var(--accent)",
                      }}
                    >
                      <Check size={12} /> {isSubmitting ? "Saving..." : "Save Version"}
                    </button>
                  </div>
                </>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  <pre
                    style={{
                      background: "var(--bg-primary)",
                      border: "1px solid var(--border-subtle)",
                      borderRadius: "6px",
                      padding: "10px",
                      fontSize: "11.5px",
                      fontFamily: "monospace",
                      color: "var(--text-primary)",
                      maxHeight: "200px",
                      overflow: "auto",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      margin: 0,
                    }}
                  >
                    {previewText}
                  </pre>
                  <button
                    type="button"
                    onClick={() => setIsEditingContent(true)}
                    style={{ ...actionPillStyle, alignSelf: "flex-end" }}
                  >
                    <Edit3 size={12} /> Edit File
                  </button>
                </div>
              )
            ) : null}
          </div>
        )}

        {/* Details Key-Value Section */}
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div style={{ fontSize: "13px", fontWeight: 650, color: "var(--text-bright)" }}>Details</div>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", fontSize: "12.5px" }}>
            <DetailRow label="Owner" value={formatActorLabel(file.ownerActorId, file.createdByActorType)} />
            <DetailRow label="Workspace" value={workspaceName || "Company-wide"} />
            {projectName && <DetailRow label="Project" value={projectName} />}
            <DetailRow label="Version" value={`v${file.version}`} />
            <DetailRow label="Source" value={getSourceLabel(file.provider)} />
            <DetailRow label="Modified by" value={formatActorLabel(latestAuthor, latestAuthorType)} />
          </div>
        </div>

        <div style={{ height: "1px", background: "var(--border-subtle)" }} />

        {/* Company Relationships Section */}
        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          <div style={{ fontSize: "13px", fontWeight: 650, color: "var(--text-bright)", marginBottom: "4px" }}>
            Company Relationships
          </div>

          {/* 1. Business Actions */}
          <RelationshipRow
            icon={<Workflow size={15} style={{ color: "var(--accent)" }} />}
            title="Business Actions"
            subtitle={
              businessActions.length > 0
                ? businessActions.map((a) => a.label).join(", ")
                : "No actions linked"
            }
            expanded={expandedSection === "actions"}
            onClick={() => toggleSection("actions")}
          />
          {expandedSection === "actions" && (
            <div style={expandedBoxStyle}>
              {businessActions.length === 0 ? (
                <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>
                  No business capabilities depend on this file yet.
                </div>
              ) : (
                businessActions.map((act) => (
                  <div key={act.id} style={chipItemStyle}>
                    <span style={{ fontSize: "12px", color: "var(--text-bright)", fontFamily: "monospace" }}>
                      {act.label}
                    </span>
                    {act.linkId && (
                      <button
                        type="button"
                        onClick={() => onDetachGraphLink(act.linkId!)}
                        style={iconRemoveBtnStyle}
                        title="Unlink"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                ))
              )}
              <button
                type="button"
                onClick={() => {
                  setGraphTargetType("capability");
                  setGraphRelation("REFERENCES");
                  setExpandedSection("graph");
                }}
                style={{ ...actionPillStyle, alignSelf: "flex-start", marginTop: "4px" }}
              >
                <Link2 size={11} /> Link Business Action
              </button>
            </div>
          )}

          {/* 2. Connected Agents */}
          <RelationshipRow
            icon={<Bot size={15} style={{ color: "var(--cyan)" }} />}
            title="Connected Agents"
            subtitle={
              connectedAgents.length > 0
                ? connectedAgents.map((a) => a.label).join(", ")
                : "No agent activity"
            }
            expanded={expandedSection === "agents"}
            onClick={() => toggleSection("agents")}
          />
          {expandedSection === "agents" && (
            <div style={expandedBoxStyle}>
              {connectedAgents.length === 0 ? (
                <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>
                  No autonomous agents have interacted with this file yet.
                </div>
              ) : (
                connectedAgents.map((ag) => (
                  <div key={ag.id} style={chipItemStyle}>
                    <span style={{ fontSize: "12px", color: "var(--text-bright)" }}>{ag.label}</span>
                    <span style={{ fontSize: "11px", color: "var(--text-dim)" }}>{ag.role}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 3. Knowledge Graph */}
          <RelationshipRow
            icon={<Network size={15} style={{ color: "var(--accent)" }} />}
            title="Knowledge Graph"
            subtitle={
              knowledgeLinks.length > 0
                ? knowledgeLinks.map((k) => k.resolved?.label || k.link.targetId).join(", ")
                : workspaceName || "Link to ontology & contracts"
            }
            expanded={expandedSection === "graph"}
            onClick={() => toggleSection("graph")}
          />
          {expandedSection === "graph" && (
            <div style={expandedBoxStyle}>
              {graphLinks.map(({ link, resolved }) => (
                <div key={link.id} style={chipItemStyle}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: "10px", fontFamily: "monospace", color: "var(--accent)" }}>
                      {link.relation}
                    </div>
                    <div
                      style={{
                        fontSize: "12px",
                        color: "var(--text-bright)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {resolved?.label || `${link.targetType}:${link.targetId}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDetachGraphLink(link.id)}
                    style={iconRemoveBtnStyle}
                    title="Remove link"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!graphTargetId.trim()) return;
                  await onAttachGraphLink({
                    targetType: graphTargetType,
                    targetId: graphTargetId.trim(),
                    relation: graphRelation,
                    verifyTarget: verifyGraphTarget,
                  });
                  setGraphTargetId("");
                }}
                style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "4px" }}
              >
                <select
                  value={graphTargetType}
                  onChange={(e) => {
                    setGraphTargetType(e.target.value as GraphTargetType);
                    setGraphTargetId("");
                  }}
                  style={inputStyle}
                >
                  {GRAPH_TARGET_TYPES.map((gt) => (
                    <option key={gt.value} value={gt.value}>
                      {gt.label}
                    </option>
                  ))}
                </select>
                <select
                  value={graphRelation}
                  onChange={(e) => setGraphRelation(e.target.value as GraphRelationType)}
                  style={inputStyle}
                >
                  {GRAPH_RELATIONS.map((rel) => (
                    <option key={rel} value={rel}>
                      {rel}
                    </option>
                  ))}
                </select>
                {targetSuggestions.length > 0 ? (
                  <select
                    value={graphTargetId}
                    onChange={(e) => setGraphTargetId(e.target.value)}
                    style={inputStyle}
                    required
                  >
                    <option value="">Select target...</option>
                    {targetSuggestions.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    placeholder="Target ID..."
                    value={graphTargetId}
                    onChange={(e) => setGraphTargetId(e.target.value)}
                    style={inputStyle}
                    required
                  />
                )}
                <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "11px", color: "var(--text-secondary)" }}>
                  <input
                    type="checkbox"
                    checked={verifyGraphTarget}
                    onChange={(e) => setVerifyGraphTarget(e.target.checked)}
                  />
                  Verify target exists in runtime
                </label>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  style={{
                    ...actionPillStyle,
                    justifyContent: "center",
                    background: "var(--accent)",
                    color: "#fff",
                    borderColor: "var(--accent)",
                  }}
                >
                  {isSubmitting ? "Linking..." : "Attach Link"}
                </button>
              </form>
            </div>
          )}

          {/* 4. Deployments */}
          <RelationshipRow
            icon={<Box size={15} style={{ color: "var(--cyan)" }} />}
            title="Deployments"
            subtitle={deploymentsSummary}
            expanded={expandedSection === "deployments"}
            onClick={() => toggleSection("deployments")}
          />
          {expandedSection === "deployments" && (
            <div style={expandedBoxStyle}>
              {deploymentBindings.length === 0 ? (
                <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>
                  This file is not currently pinned to an active deployment.
                </div>
              ) : (
                deploymentBindings.map((dep) => (
                  <div key={dep.id} style={{ ...chipItemStyle, flexDirection: "column", alignItems: "flex-start", gap: "3px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", width: "100%", fontSize: "12px", fontWeight: 600 }}>
                      <span style={{ color: "var(--text-bright)" }}>{dep.name}</span>
                      <span style={{ color: dep.status === "active" ? "var(--green)" : "var(--text-dim)" }}>
                        {dep.targetEnv} · {dep.status}
                      </span>
                    </div>
                    <div style={{ fontSize: "11px", fontFamily: "monospace", color: "var(--text-dim)" }}>
                      v{dep.pinnedVersion} · {dep.pinnedContentSha256.slice(0, 12)}…
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 5. Permissions */}
          <RelationshipRow
            icon={<Shield size={15} style={{ color: "var(--accent)" }} />}
            title="Permissions"
            subtitle={permissionsSummary}
            expanded={expandedSection === "permissions"}
            onClick={() => toggleSection("permissions")}
          />
          {expandedSection === "permissions" && (
            <div style={expandedBoxStyle}>
              {activeShares.length === 0 ? (
                <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>
                  Authorized for {formatActorLabel(file.ownerActorId, file.createdByActorType)} and workspace members.
                </div>
              ) : (
                activeShares.map((g) => (
                  <div key={g.id} style={chipItemStyle}>
                    <span style={{ fontSize: "12px", color: "var(--text-bright)" }}>
                      {formatActorLabel(g.granteeActorId || g.granteeRoleId || g.targetWorkspaceId || "Member")}
                    </span>
                    <span style={{ fontSize: "11px", fontFamily: "monospace", color: "var(--accent)" }}>
                      {g.permissions.join(", ")}
                    </span>
                  </div>
                ))
              )}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!shareGrantee.trim()) return;
                  await onShareSubmit(shareGrantee.trim(), sharePerm);
                  setShareGrantee("");
                }}
                style={{ display: "flex", gap: "6px", marginTop: "4px" }}
              >
                <input
                  type="text"
                  placeholder="Actor ID (e.g. actor:human:alex)"
                  value={shareGrantee}
                  onChange={(e) => setShareGrantee(e.target.value)}
                  style={{ ...inputStyle, flex: 1 }}
                  required
                />
                <select
                  value={sharePerm}
                  onChange={(e) => setSharePerm(e.target.value as FilePermission)}
                  style={{ ...inputStyle, width: "80px" }}
                >
                  <option value="read">read</option>
                  <option value="write">write</option>
                  <option value="share">share</option>
                </select>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  style={{ ...actionPillStyle, background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }}
                >
                  Grant
                </button>
              </form>
            </div>
          )}

          {/* 6. Version History */}
          <RelationshipRow
            icon={<History size={15} style={{ color: "var(--accent)" }} />}
            title="Version History"
            subtitle={`View changes (${versions.length})`}
            expanded={expandedSection === "versions"}
            onClick={() => toggleSection("versions")}
          />
          {expandedSection === "versions" && (
            <div style={expandedBoxStyle}>
              {versions.map((v) => (
                <div key={v.id} style={{ ...chipItemStyle, flexDirection: "column", alignItems: "flex-start", gap: "2px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", width: "100%", fontSize: "12px", fontWeight: 600 }}>
                    <span style={{ color: "var(--text-bright)" }}>v{v.version}</span>
                    <span style={{ fontFamily: "monospace", color: "var(--text-dim)", fontWeight: 400 }}>
                      {formatBytes(v.sizeBytes)}
                    </span>
                  </div>
                  {v.message && <div style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>{v.message}</div>}
                  <div style={{ fontSize: "10.5px", fontFamily: "monospace", color: "var(--text-dim)" }}>
                    {formatActorLabel(v.authorActorId, v.authorActorType)} · {v.contentSha256.slice(0, 12)}…
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 7. Activity */}
          <RelationshipRow
            icon={<Activity size={15} style={{ color: "var(--cyan)" }} />}
            title="Activity"
            subtitle={`View file usage (${audits.length})`}
            expanded={expandedSection === "activity"}
            onClick={() => toggleSection("activity")}
          />
          {expandedSection === "activity" && (
            <div style={expandedBoxStyle}>
              {audits.slice(0, 8).map((a) => (
                <div
                  key={a.id}
                  style={{
                    padding: "5px 0",
                    borderBottom: "1px solid var(--border-subtle)",
                    fontSize: "11.5px",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <strong style={{ color: "var(--text-primary)" }}>{a.action}</strong>
                    <span style={{ color: "var(--text-dim)" }}>{formatFullDate(a.timestamp)}</span>
                  </div>
                  <div style={{ fontSize: "11px", color: "var(--text-dim)" }}>
                    {formatActorLabel(a.actorId, a.actorType)}
                    {a.ledgerSequence !== undefined ? ` · Ledger #${a.ledgerSequence}` : ""}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
      <span style={{ color: "var(--text-dim)" }}>{label}</span>
      <span
        style={{
          color: "var(--text-bright)",
          fontWeight: 500,
          textAlign: "right",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {value}
      </span>
    </div>
  );
}

function RelationshipRow({
  icon,
  title,
  subtitle,
  expanded,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  expanded: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "10px",
        width: "100%",
        padding: "8px 6px",
        borderRadius: "6px",
        border: "none",
        background: expanded ? "var(--bg-hover)" : "transparent",
        cursor: "pointer",
        textAlign: "left",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: "10px", minWidth: 0 }}>
        <span style={{ marginTop: "2px", flexShrink: 0 }}>{icon}</span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: "13px", fontWeight: 500, color: "var(--text-bright)" }}>{title}</div>
          <div
            style={{
              fontSize: "11.5px",
              color: "var(--text-dim)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {subtitle}
          </div>
        </div>
      </div>
      <span style={{ color: "var(--text-dim)", flexShrink: 0 }}>
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </span>
    </button>
  );
}

const actionPillStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "5px",
  padding: "5px 10px",
  borderRadius: "6px",
  border: "1px solid var(--border-subtle)",
  background: "transparent",
  color: "var(--text-primary)",
  fontSize: "11.5px",
  fontWeight: 500,
  cursor: "pointer",
  textDecoration: "none",
};

const expandedBoxStyle: React.CSSProperties = {
  padding: "8px 10px",
  borderRadius: "6px",
  background: "var(--bg-primary)",
  border: "1px solid var(--border-subtle)",
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  marginBottom: "4px",
};

const chipItemStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "8px",
  padding: "5px 8px",
  borderRadius: "5px",
  background: "var(--bg-card-solid)",
  border: "1px solid var(--border-subtle)",
};

const iconRemoveBtnStyle: React.CSSProperties = {
  background: "none",
  border: "none",
  color: "var(--text-dim)",
  cursor: "pointer",
  padding: "2px",
  display: "flex",
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "6px 9px",
  borderRadius: "5px",
  border: "1px solid var(--border-color-light)",
  background: "var(--bg-card-solid)",
  color: "var(--text-primary)",
  fontSize: "12px",
  outline: "none",
};
