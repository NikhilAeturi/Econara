"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useCapBACAuth } from "@/context/CapBACAuthContext";
import { useHierarchy } from "@/context/HierarchyContext";
import type { Resource } from "@/lib/kernel/types";
import type { ResourceTypeDefinition, UnitDefinition } from "@/lib/kernel/ontology-types";
import type { BYOCModuleDefinition } from "@/lib/byoc/types";
import type { OverviewCapabilityItem, OverviewMemoryItem, KnowledgeTabId } from "./KnowledgeOverview";

type GraphNodeKind =
  | "Resource"
  | "Object Type"
  | "Workflow"
  | "Policy"
  | "Workspace"
  | "Project"
  | "Operation"
  | "Actor"
  | "Document"
  | "Peer";

interface GraphNode {
  id: string;
  label: string;
  kind: GraphNodeKind;
  summary: string;
  meta?: Record<string, string>;
  targetTab?: KnowledgeTabId;
}

interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  evidence: string;
  isHistorical?: boolean;
  timestamp?: string;
}

interface OperationRecord {
  id: string;
  action?: string;
  capability?: string;
  status?: string;
  actorId?: string;
  resourceId?: string;
  createdAt?: string;
  timestamp?: string;
  payload?: Record<string, any>;
}

interface PeerRecord {
  id?: string;
  companyId?: string;
  name?: string;
  endpoint?: string;
  status?: string;
}

interface FileRecord {
  id: string;
  name: string;
  category?: string;
  workspaceId?: string;
  projectId?: string;
  updatedAt?: string;
}

interface KnowledgeGraphExplorerProps {
  resources: Resource[];
  resourceTypes: ResourceTypeDefinition[];
  units: UnitDefinition[];
  capabilities: OverviewCapabilityItem[];
  byocModules: BYOCModuleDefinition[];
  memories: OverviewMemoryItem[];
  onSelectTab: (tab: KnowledgeTabId) => void;
}

const NODE_COLORS: Record<GraphNodeKind, { border: string; bg: string; text: string }> = {
  Resource: { border: "#10b981", bg: "rgba(16, 185, 129, 0.10)", text: "#34d399" },
  "Object Type": { border: "#2596be", bg: "rgba(37, 150, 190, 0.12)", text: "#38bdf8" },
  Workflow: { border: "#8b5cf6", bg: "rgba(139, 92, 246, 0.12)", text: "#a78bfa" },
  Policy: { border: "#f59e0b", bg: "rgba(245, 158, 11, 0.10)", text: "#fbbf24" },
  Workspace: { border: "#60a5fa", bg: "rgba(96, 165, 250, 0.10)", text: "#93c5fd" },
  Project: { border: "#38bdf8", bg: "rgba(56, 189, 248, 0.10)", text: "#7dd3fc" },
  Operation: { border: "#f97316", bg: "rgba(249, 115, 22, 0.10)", text: "#fb923c" },
  Actor: { border: "#a855f7", bg: "rgba(168, 85, 247, 0.10)", text: "#c084fc" },
  Document: { border: "#94a3b8", bg: "rgba(148, 163, 184, 0.10)", text: "#cbd5e1" },
  Peer: { border: "#14b8a6", bg: "rgba(20, 184, 166, 0.10)", text: "#2dd4bf" },
};

export default function KnowledgeGraphExplorer({
  resources,
  resourceTypes,
  units,
  capabilities,
  byocModules,
  onSelectTab,
}: KnowledgeGraphExplorerProps) {
  const { activeActor, activeToken, presetActors } = useCapBACAuth();
  const { activeCompanyId, workspaces, projects } = useHierarchy();

  const [operations, setOperations] = useState<OperationRecord[]>([]);
  const [peers, setPeers] = useState<PeerRecord[]>([]);
  const [files, setFiles] = useState<FileRecord[]>([]);

  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<GraphNodeKind | "All">("All");
  const [depth, setDepth] = useState<1 | 2>(1);
  const [includeHistorical, setIncludeHistorical] = useState<boolean>(true);
  const [showFilterBar, setShowFilterBar] = useState<boolean>(false);

  const [focalNodeId, setFocalNodeId] = useState<string>("");
  const [inspectedNodeId, setInspectedNodeId] = useState<string>("");
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  // Impact / Dependency Question state
  const [impactQuery, setImpactQuery] = useState("");
  const [impactSubmitted, setImpactSubmitted] = useState("");

  useEffect(() => {
    const actorId = activeActor?.id || "actor:root:admin";
    const companyId = activeCompanyId || "company-atlas";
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
      fetch("/api/runtime?section=network").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/files", { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([opsData, netData, filesData]) => {
      if (cancelled) return;
      if (opsData && Array.isArray(opsData.operations)) setOperations(opsData.operations);
      if (netData && Array.isArray(netData.peers)) setPeers(netData.peers);
      if (filesData && Array.isArray(filesData.files)) setFiles(filesData.files);
    });
    return () => {
      cancelled = true;
    };
  }, [activeActor, activeToken, activeCompanyId]);

  // Build real, live Knowledge Graph from kernel + hierarchy + BYOC + files + network
  const { nodesMap, allNodes, allEdges } = useMemo(() => {
    const nMap = new Map<string, GraphNode>();
    const edges: GraphEdge[] = [];
    const edgeKeys = new Set<string>();

    const addNode = (node: GraphNode) => {
      if (!nMap.has(node.id)) nMap.set(node.id, node);
    };
    const addEdge = (edge: GraphEdge) => {
      const k = `${edge.source}->${edge.target}:${edge.label}`;
      if (!edgeKeys.has(k) && nMap.has(edge.source) && nMap.has(edge.target) && edge.source !== edge.target) {
        edgeKeys.add(k);
        edges.push(edge);
      }
    };

    // 1. Object Types
    for (const rt of resourceTypes) {
      addNode({
        id: `type:${rt.type}`,
        label: rt.name,
        kind: "Object Type",
        summary: rt.description || `Object schema with default unit ${rt.defaultUnit}.`,
        meta: { Type: rt.type, "Default Unit": rt.defaultUnit, "Allowed Units": rt.allowedUnits.join(", ") },
        targetTab: "ontology",
      });
    }

    // 2. Resources (Business Objects)
    for (const r of resources) {
      addNode({
        id: `res:${r.id}`,
        label: r.name,
        kind: "Resource",
        summary: `${r.availableCapacity.toLocaleString()} / ${r.totalCapacity.toLocaleString()} ${r.unit} available (${r.reservedCapacity.toLocaleString()} reserved).`,
        meta: { ID: r.id, Type: r.type, Unit: r.unit, Updated: new Date(r.updatedAt).toLocaleDateString() },
        targetTab: "business-objects",
      });
      if (nMap.has(`type:${r.type}`)) {
        addEdge({
          id: `e-res-type-${r.id}`,
          source: `res:${r.id}`,
          target: `type:${r.type}`,
          label: "instance of",
          evidence: `Ontology type binding (${r.type})`,
        });
      }
    }

    // 3. Capabilities (Workflows)
    for (const cap of capabilities) {
      addNode({
        id: `cap:${cap.rawName}`,
        label: cap.name,
        kind: "Workflow",
        summary: cap.description || `5W1H+Which ${cap.type} capability.`,
        meta: {
          Contract: cap.rawName,
          Mode: cap.type,
          OCC: cap.hasReservation ? "Reservation Lock" : "None",
          Saga: cap.hasCompensate ? "Rollback Supported" : "Forward-only",
        },
        targetTab: "processes",
      });
    }

    // 4. BYOC Policies / Rules
    for (const mod of byocModules) {
      addNode({
        id: `rule:${mod.id}`,
        label: mod.name,
        kind: "Policy",
        summary: `${mod.category} policy (${mod.status}): ${mod.description}`,
        meta: { Category: mod.category, Status: mod.status, Action: mod.actionName },
        targetTab: "rules",
      });
      if (nMap.has(`cap:${mod.actionName}`)) {
        addEdge({
          id: `e-rule-cap-${mod.id}`,
          source: `cap:${mod.actionName}`,
          target: `rule:${mod.id}`,
          label: "governed by",
          evidence: `BYOC module "${mod.name}" bound to action "${mod.actionName}"`,
        });
      }
    }

    // 5. Workspaces & Projects
    for (const ws of workspaces) {
      addNode({
        id: `ws:${ws.id}`,
        label: ws.name,
        kind: "Workspace",
        summary: ws.description || `Operational workspace (${ws.status}).`,
        meta: { Status: ws.status, Apps: (ws.installedApps || []).join(", ") || "None" },
      });
    }
    for (const proj of projects) {
      addNode({
        id: `proj:${proj.id}`,
        label: proj.name,
        kind: "Project",
        summary: proj.description || `Project space (${proj.health} health).`,
        meta: { Status: proj.status, Health: proj.health, Slug: proj.slug },
      });
      if (nMap.has(`ws:${proj.workspaceId}`)) {
        addEdge({
          id: `e-proj-ws-${proj.id}`,
          source: `proj:${proj.id}`,
          target: `ws:${proj.workspaceId}`,
          label: "belongs to",
          evidence: `Hierarchy workspace membership (${proj.workspaceId})`,
        });
      }
    }

    // 6. Actors
    for (const actor of presetActors) {
      addNode({
        id: `actor:${actor.id}`,
        label: actor.name,
        kind: "Actor",
        summary: `CapBAC principal with roles: ${actor.roles.join(", ")}.`,
        meta: { ActorID: actor.id, Roles: actor.roles.join(", ") },
      });
    }

    // 7. Peers (Bilateral Commitments)
    for (const p of peers) {
      const pid = p.id || p.companyId || p.name || "";
      if (!pid) continue;
      addNode({
        id: `peer:${pid}`,
        label: p.name || pid,
        kind: "Peer",
        summary: `Network counterparty (${p.status || "connected"}).`,
        meta: { ID: pid, Endpoint: p.endpoint || "Internal" },
      });
    }

    // 8. Files / Documents
    for (const f of files.slice(0, 40)) {
      addNode({
        id: `file:${f.id}`,
        label: f.name,
        kind: "Document",
        summary: `${f.category || "Document"} stored in company repository.`,
        meta: { Category: f.category || "general" },
      });
      if (f.projectId && nMap.has(`proj:${f.projectId}`)) {
        addEdge({
          id: `e-file-proj-${f.id}`,
          source: `file:${f.id}`,
          target: `proj:${f.projectId}`,
          label: "attached to",
          evidence: `Project file link (${f.projectId})`,
        });
      } else if (f.workspaceId && nMap.has(`ws:${f.workspaceId}`)) {
        addEdge({
          id: `e-file-ws-${f.id}`,
          source: `file:${f.id}`,
          target: `ws:${f.workspaceId}`,
          label: "stored in",
          evidence: `Workspace file link (${f.workspaceId})`,
        });
      }
    }

    // 9. Operations (live & historical links across Actors, Workflows, Resources)
    for (const op of operations.slice(-30)) {
      const opNodeId = `op:${op.id}`;
      const isHist = op.status === "verified" || op.status === "compensated" || op.status === "rejected" || op.status === "failed";
      const capName = op.capability || op.action || "operation";
      addNode({
        id: opNodeId,
        label: `${capName} (${op.id.slice(0, 8)})`,
        kind: "Operation",
        summary: `Execution status: ${op.status || "recorded"}.`,
        meta: {
          OperationID: op.id,
          Status: op.status || "recorded",
          Timestamp: op.timestamp || op.createdAt || "Live",
        },
      });

      if (op.actorId && nMap.has(`actor:${op.actorId}`)) {
        addEdge({
          id: `e-op-actor-${op.id}`,
          source: opNodeId,
          target: `actor:${op.actorId}`,
          label: "requested by",
          evidence: `Operation ${op.id} actor attribution`,
          isHistorical: isHist,
          timestamp: op.timestamp || op.createdAt,
        });
      }
      if (nMap.has(`cap:${capName}`)) {
        addEdge({
          id: `e-op-cap-${op.id}`,
          source: opNodeId,
          target: `cap:${capName}`,
          label: "executes",
          evidence: `5W1H contract ${capName}`,
          isHistorical: isHist,
          timestamp: op.timestamp || op.createdAt,
        });
      }
      const resId = op.resourceId || op.payload?.resourceId;
      if (resId && nMap.has(`res:${resId}`)) {
        addEdge({
          id: `e-op-res-${op.id}`,
          source: opNodeId,
          target: `res:${resId}`,
          label: "locks / mutates",
          evidence: `State Footprint OCC lock on ${resId}`,
          isHistorical: isHist,
          timestamp: op.timestamp || op.createdAt,
        });
      }
    }

    // 10. Semantic cross-links between Capabilities <-> Resource Types (from capability text/contracts)
    for (const cap of capabilities) {
      const capText = `${cap.rawName} ${cap.description}`.toLowerCase();
      for (const rt of resourceTypes) {
        const rtTokens = [rt.type.toLowerCase(), ...rt.name.toLowerCase().split(/\s+/)].filter((t) => t.length > 3);
        if (rtTokens.some((tok) => capText.includes(tok))) {
          addEdge({
            id: `e-cap-rt-${cap.rawName}-${rt.type}`,
            source: `cap:${cap.rawName}`,
            target: `type:${rt.type}`,
            label: "operates on",
            evidence: `5W1H footprint schema references ${rt.name}`,
          });
        }
      }
      // Link capabilities to units mentioned
      for (const u of units) {
        if (u.symbol.length >= 2 && capText.includes(u.symbol.toLowerCase())) {
          for (const r of resources.filter((res) => res.unit === u.symbol)) {
            addEdge({
              id: `e-cap-res-${cap.rawName}-${r.id}`,
              source: `cap:${cap.rawName}`,
              target: `res:${r.id}`,
              label: "consumes / settles",
              evidence: `Shared unit ${u.symbol} (${r.name})`,
            });
          }
        }
      }
    }

    return {
      nodesMap: nMap,
      allNodes: Array.from(nMap.values()),
      allEdges: edges,
    };
  }, [resources, resourceTypes, units, capabilities, byocModules, workspaces, projects, presetActors, peers, files, operations]);

  // Filter edges by historical setting
  const activeEdges = useMemo(
    () => (includeHistorical ? allEdges : allEdges.filter((e) => !e.isHistorical)),
    [allEdges, includeHistorical]
  );

  // Pick a smart default focal node (most connected node, preferring Resource or Workflow)
  useEffect(() => {
    if (focalNodeId && nodesMap.has(focalNodeId)) return;
    if (allNodes.length === 0) return;

    const degree = new Map<string, number>();
    for (const e of activeEdges) {
      degree.set(e.source, (degree.get(e.source) || 0) + 1);
      degree.set(e.target, (degree.get(e.target) || 0) + 1);
    }

    const sorted = [...allNodes].sort((a, b) => {
      const da = degree.get(a.id) || 0;
      const db = degree.get(b.id) || 0;
      if (db !== da) return db - da;
      if (a.kind === "Resource" && b.kind !== "Resource") return -1;
      return 0;
    });

    if (sorted[0]) {
      setFocalNodeId(sorted[0].id);
      setInspectedNodeId(sorted[0].id);
    }
  }, [allNodes, activeEdges, focalNodeId, nodesMap]);

  // Search suggestions for jumping to any node
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return allNodes
      .filter(
        (n) =>
          (typeFilter === "All" || n.kind === typeFilter) &&
          (n.label.toLowerCase().includes(q) ||
            n.kind.toLowerCase().includes(q) ||
            n.summary.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [allNodes, searchQuery, typeFilter]);

  // Compute local neighborhood (1-hop or 2-hop) around focalNodeId
  const { visibleNodes, visibleEdges } = useMemo(() => {
    const center = nodesMap.get(focalNodeId);
    if (!center) return { visibleNodes: [] as GraphNode[], visibleEdges: [] as GraphEdge[] };

    const visited = new Set<string>([center.id]);
    let frontier = [center.id];

    for (let hop = 0; hop < depth; hop++) {
      const nextFrontier: string[] = [];
      for (const nodeId of frontier) {
        for (const e of activeEdges) {
          const neighborId = e.source === nodeId ? e.target : e.target === nodeId ? e.source : null;
          if (!neighborId || visited.has(neighborId)) continue;
          const neighbor = nodesMap.get(neighborId);
          if (!neighbor) continue;
          if (typeFilter !== "All" && neighbor.kind !== typeFilter) continue;
          visited.add(neighborId);
          nextFrontier.push(neighborId);
          if (visited.size >= 10) break;
        }
        if (visited.size >= 10) break;
      }
      frontier = nextFrontier;
    }

    const vNodes = Array.from(visited)
      .map((id) => nodesMap.get(id)!)
      .filter(Boolean);
    const vEdges = activeEdges.filter((e) => visited.has(e.source) && visited.has(e.target));

    return { visibleNodes: vNodes, visibleEdges: vEdges };
  }, [focalNodeId, nodesMap, activeEdges, depth, typeFilter]);

  // Compute SVG radial coordinates around center node (680 x 380 canvas)
  const layoutPositions = useMemo(() => {
    const pos = new Map<string, { x: number; y: number }>();
    const cx = 340;
    const cy = 190;
    if (visibleNodes.length === 0) return pos;

    pos.set(focalNodeId, { x: cx, y: cy });
    const neighbors = visibleNodes.filter((n) => n.id !== focalNodeId);
    const count = neighbors.length;

    neighbors.forEach((n, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(count, 1) - Math.PI / 2;
      const rx = count <= 4 ? 195 : 225;
      const ry = count <= 4 ? 120 : 138;
      pos.set(n.id, {
        x: Math.round(cx + rx * Math.cos(angle)),
        y: Math.round(cy + ry * Math.sin(angle)),
      });
    });

    return pos;
  }, [visibleNodes, focalNodeId]);

  const inspectedNode = nodesMap.get(inspectedNodeId) || nodesMap.get(focalNodeId) || null;
  const inspectedEdges = useMemo(() => {
    if (!inspectedNode) return [];
    return activeEdges.filter((e) => e.source === inspectedNode.id || e.target === inspectedNode.id);
  }, [inspectedNode, activeEdges]);

  // Downstream Impact Traversal ("What if X becomes unavailable?")
  const impactAnalysis = useMemo(() => {
    const q = impactSubmitted.trim();
    if (!q) return null;

    // Find target node mentioned in query, or fall back to focalNodeId
    const lower = q.toLowerCase();
    const matchedNode =
      allNodes.find((n) => lower.includes(n.label.toLowerCase())) ||
      allNodes.find((n) => n.id.toLowerCase().split(":")[1] && lower.includes(n.id.toLowerCase().split(":")[1])) ||
      nodesMap.get(focalNodeId);

    if (!matchedNode) {
      return {
        root: null,
        affected: [] as Array<{ node: GraphNode; hop: number; pathLabel: string }>,
        summary: `No matching entity found for "${q}". Try selecting an object first.`,
      };
    }

    // BFS up to 3 hops to trace downstream impact
    const visited = new Set<string>([matchedNode.id]);
    const queue: Array<{ id: string; hop: number; pathLabel: string }> = [
      { id: matchedNode.id, hop: 0, pathLabel: matchedNode.label },
    ];
    const affected: Array<{ node: GraphNode; hop: number; pathLabel: string }> = [];

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr.hop >= 3) continue;
      for (const e of activeEdges) {
        const nextId = e.source === curr.id ? e.target : e.target === curr.id ? e.source : null;
        if (!nextId || visited.has(nextId)) continue;
        visited.add(nextId);
        const node = nodesMap.get(nextId);
        if (!node) continue;
        const pathLabel = `${curr.pathLabel} → (${e.label}) → ${node.label}`;
        affected.push({ node, hop: curr.hop + 1, pathLabel });
        queue.push({ id: nextId, hop: curr.hop + 1, pathLabel });
      }
    }

    const summary =
      affected.length > 0
        ? `Traversing ${affected.length} connected dependencies from "${matchedNode.label}" (${matchedNode.kind}) across up to 3 relationship hops.`
        : `No downstream dependencies are currently linked to "${matchedNode.label}" in live records.`;

    return { root: matchedNode, affected, summary };
  }, [impactSubmitted, allNodes, nodesMap, focalNodeId, activeEdges]);

  const handleFocusNode = (nodeId: string) => {
    setFocalNodeId(nodeId);
    setInspectedNodeId(nodeId);
    setSelectedEdgeId(null);
  };

  const centerNode = nodesMap.get(focalNodeId);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px", maxWidth: "1080px" }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
        <div>
          <h2 style={{ fontSize: "20px", fontWeight: 700, color: "var(--text-bright)", margin: 0 }}>
            Knowledge Graph
          </h2>
          <div style={{ fontSize: "12.5px", color: "var(--text-secondary)", marginTop: "2px" }}>
            Interactive relationship explorer — trace dependencies, evidence, and downstream impact without clutter.
          </div>
        </div>
      </div>

      {/* Search & Filter Input (matches Screenshot 2) */}
      <div style={{ position: "relative" }}>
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
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={centerNode ? `${centerNode.label} (search any object, workflow, or policy...)` : "Search any object to explore relationships..."}
            style={{
              flex: 1,
              background: "transparent",
              border: "none",
              outline: "none",
              color: "var(--text-primary)",
              fontSize: "13.5px",
            }}
          />
          <button
            type="button"
            onClick={() => setShowFilterBar((v) => !v)}
            title="Filter object types & history"
            style={{
              background: showFilterBar ? "rgba(37,150,190,0.16)" : "transparent",
              border: "none",
              borderRadius: "6px",
              padding: "4px",
              color: showFilterBar ? "var(--accent)" : "var(--text-secondary)",
              cursor: "pointer",
              display: "flex",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
            </svg>
          </button>
        </div>

        {/* Autocomplete Jump Dropdown */}
        {searchMatches.length > 0 && (
          <div
            style={{
              position: "absolute",
              top: "100%",
              left: 0,
              right: 0,
              marginTop: "6px",
              background: "var(--bg-card-solid)",
              border: "1px solid var(--border-color-light)",
              borderRadius: "10px",
              padding: "6px",
              zIndex: 20,
              boxShadow: "0 12px 28px rgba(0,0,0,0.45)",
              display: "flex",
              flexDirection: "column",
              gap: "2px",
            }}
          >
            {searchMatches.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  handleFocusNode(m.id);
                  setSearchQuery("");
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 10px",
                  borderRadius: "6px",
                  background: "transparent",
                  border: "none",
                  color: "var(--text-bright)",
                  fontSize: "13px",
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <span>{m.label}</span>
                <span style={{ fontSize: "11px", color: NODE_COLORS[m.kind].text }}>{m.kind}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Controls Metadata Strip (matches Screenshot 2: Object types: All | Relationship depth: 1) */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px", fontSize: "12.5px", color: "var(--text-secondary)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <span>Object types: <strong style={{ color: "var(--text-bright)" }}>{typeFilter}</strong></span>
          {showFilterBar && (
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as any)}
              style={{
                background: "var(--bg-card-solid)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "6px",
                color: "var(--text-primary)",
                fontSize: "12px",
                padding: "3px 8px",
              }}
            >
              <option value="All">All</option>
              {(Object.keys(NODE_COLORS) as GraphNodeKind[]).map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setIncludeHistorical((v) => !v)}
            style={{
              background: includeHistorical ? "rgba(37,150,190,0.12)" : "transparent",
              border: "1px solid var(--border-subtle)",
              borderRadius: "6px",
              color: includeHistorical ? "var(--accent)" : "var(--text-dim)",
              fontSize: "11.5px",
              padding: "3px 8px",
              cursor: "pointer",
            }}
          >
            {includeHistorical ? "History: Included" : "History: Live only"}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setDepth((d) => (d === 1 ? 2 : 1))}
          style={{
            background: "transparent",
            border: "1px solid var(--border-subtle)",
            borderRadius: "6px",
            color: "var(--text-secondary)",
            fontSize: "12.5px",
            padding: "3px 10px",
            cursor: "pointer",
          }}
        >
          Relationship depth: <strong style={{ color: "var(--text-bright)" }}>{depth}</strong>
        </button>
      </div>

      {/* Interactive Radial Graph Canvas */}
      <div
        style={{
          background: "var(--bg-card-solid)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "14px",
          padding: "12px",
          overflowX: "auto",
        }}
      >
        {visibleNodes.length === 0 ? (
          <div style={{ padding: "48px 20px", textAlign: "center", fontSize: "13px", color: "var(--text-secondary)" }}>
            No entities available to visualize yet. Register Business Objects or Workflows to populate the Knowledge Graph.
          </div>
        ) : (
          <svg viewBox="0 0 680 380" style={{ width: "100%", height: "auto", minWidth: "560px", display: "block" }}>
            {/* Edges + Labels */}
            {visibleEdges.map((edge) => {
              const p1 = layoutPositions.get(edge.source);
              const p2 = layoutPositions.get(edge.target);
              if (!p1 || !p2) return null;
              const mx = (p1.x + p2.x) / 2;
              const my = (p1.y + p2.y) / 2;
              const isSelected = selectedEdgeId === edge.id;
              return (
                <g key={edge.id} onClick={() => setSelectedEdgeId(edge.id)} style={{ cursor: "pointer" }}>
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke={isSelected ? "#38bdf8" : edge.isHistorical ? "rgba(148,163,184,0.3)" : "rgba(148,163,184,0.45)"}
                    strokeWidth={isSelected ? 2 : 1.3}
                    strokeDasharray={edge.isHistorical ? "4 3" : undefined}
                  />
                  <rect
                    x={mx - 44}
                    y={my - 9}
                    width={88}
                    height={16}
                    rx={4}
                    fill="#0d1117"
                    opacity={0.85}
                  />
                  <text
                    x={mx}
                    y={my + 3}
                    textAnchor="middle"
                    fill={isSelected ? "#38bdf8" : "#9ca3af"}
                    fontSize="10"
                    fontFamily="inherit"
                  >
                    {edge.label}
                  </text>
                </g>
              );
            })}

            {/* Nodes */}
            {visibleNodes.map((node) => {
              const p = layoutPositions.get(node.id);
              if (!p) return null;
              const isFocal = node.id === focalNodeId;
              const isInspected = node.id === inspectedNodeId;
              const palette = NODE_COLORS[node.kind];
              const w = isFocal ? 156 : 136;
              const h = 48;
              const shortLabel = node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label;

              return (
                <g
                  key={node.id}
                  onClick={() => setInspectedNodeId(node.id)}
                  onDoubleClick={() => handleFocusNode(node.id)}
                  style={{ cursor: "pointer" }}
                >
                  <rect
                    x={p.x - w / 2}
                    y={p.y - h / 2}
                    width={w}
                    height={h}
                    rx={9}
                    fill={isFocal ? "rgba(37, 150, 190, 0.20)" : palette.bg}
                    stroke={isFocal ? "#38bdf8" : isInspected ? "#ffffff" : palette.border}
                    strokeWidth={isFocal ? 2 : 1.3}
                  />
                  <text
                    x={p.x}
                    y={p.y - 3}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize="12"
                    fontWeight="600"
                    fontFamily="inherit"
                  >
                    {shortLabel}
                  </text>
                  <text
                    x={p.x}
                    y={p.y + 13}
                    textAnchor="middle"
                    fill={palette.text}
                    fontSize="10"
                    fontFamily="inherit"
                  >
                    {node.kind}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>

      {/* Inspect an Object Pills + Detail Card (matches Screenshot 2) */}
      {visibleNodes.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div style={{ fontSize: "13px", color: "var(--text-secondary)", fontWeight: 500 }}>
            Inspect an object
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
            {visibleNodes.map((n) => {
              const active = inspectedNode?.id === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setInspectedNodeId(n.id)}
                  style={{
                    padding: "6px 13px",
                    borderRadius: "999px",
                    fontSize: "12.5px",
                    fontWeight: active ? 600 : 450,
                    background: active ? "rgba(255,255,255,0.12)" : "var(--bg-card-solid)",
                    border: `1px solid ${active ? "rgba(255,255,255,0.28)" : "var(--border-subtle)"}`,
                    color: active ? "var(--text-bright)" : "var(--text-secondary)",
                    cursor: "pointer",
                  }}
                >
                  {n.label}
                </button>
              );
            })}
          </div>

          {inspectedNode && (
            <div
              style={{
                background: "var(--bg-card-solid)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "12px",
                padding: "16px 18px",
                display: "flex",
                flexDirection: "column",
                gap: "10px",
              }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)" }}>
                    {inspectedNode.label}
                  </div>
                  <div style={{ fontSize: "12.5px", color: NODE_COLORS[inspectedNode.kind].text, marginTop: "2px" }}>
                    {inspectedNode.kind}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  {inspectedNode.id !== focalNodeId && (
                    <button
                      type="button"
                      onClick={() => handleFocusNode(inspectedNode.id)}
                      style={{
                        padding: "5px 11px",
                        borderRadius: "7px",
                        background: "rgba(37, 150, 190, 0.14)",
                        border: "1px solid var(--accent)",
                        color: "var(--accent)",
                        fontSize: "12px",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Focus Graph Here
                    </button>
                  )}
                  {inspectedNode.targetTab && (
                    <button
                      type="button"
                      onClick={() => onSelectTab(inspectedNode.targetTab!)}
                      style={{
                        padding: "5px 11px",
                        borderRadius: "7px",
                        background: "transparent",
                        border: "1px solid var(--border-subtle)",
                        color: "var(--text-secondary)",
                        fontSize: "12px",
                        cursor: "pointer",
                      }}
                    >
                      Open Tab →
                    </button>
                  )}
                </div>
              </div>

              <div style={{ fontSize: "13.5px", color: "var(--text-primary)", lineHeight: 1.5 }}>
                {inspectedNode.summary}
              </div>

              {/* Relationship Evidence */}
              {inspectedEdges.length > 0 && (
                <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "10px", display: "flex", flexDirection: "column", gap: "6px" }}>
                  <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-dim)" }}>
                    Relationship Evidence ({inspectedEdges.length})
                  </div>
                  {inspectedEdges.slice(0, 5).map((e) => {
                    const otherId = e.source === inspectedNode.id ? e.target : e.source;
                    const other = nodesMap.get(otherId);
                    return (
                      <div key={e.id} style={{ fontSize: "12px", color: "var(--text-secondary)", display: "flex", justifyContent: "space-between", gap: "8px" }}>
                        <span>
                          <strong style={{ color: "var(--text-bright)" }}>{e.label}</strong> → {other?.label || otherId}
                        </span>
                        <span style={{ color: "var(--text-dim)" }}>{e.evidence}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Ask Across Relationships / Downstream Impact Analysis */}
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
        <div>
          <div style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-bright)" }}>
            Impact & Dependency Analysis
          </div>
          <div style={{ fontSize: "12.5px", color: "var(--text-secondary)", marginTop: "2px" }}>
            Ask what happens across connected workflows, policies, resources, and commitments before taking an action.
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (impactQuery.trim()) setImpactSubmitted(impactQuery.trim());
          }}
          style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}
        >
          <input
            type="text"
            value={impactQuery}
            onChange={(e) => setImpactQuery(e.target.value)}
            placeholder={
              centerNode
                ? `e.g. If ${centerNode.label} becomes unavailable, what is affected?`
                : "e.g. If an entity becomes unavailable, what is affected?"
            }
            style={{
              flex: 1,
              minWidth: "240px",
              padding: "9px 12px",
              borderRadius: "8px",
              background: "var(--bg-main, #0a0a0a)",
              border: "1px solid var(--border-color-light)",
              color: "var(--text-primary)",
              fontSize: "13px",
              outline: "none",
            }}
          />
          <button
            type="submit"
            style={{
              padding: "9px 14px",
              borderRadius: "8px",
              background: "var(--accent)",
              border: "none",
              color: "#fff",
              fontSize: "13px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Trace Impact
          </button>
          {centerNode && (
            <button
              type="button"
              onClick={() => {
                const prompt = `If ${centerNode.label} becomes unavailable, what is affected?`;
                setImpactQuery(prompt);
                setImpactSubmitted(prompt);
              }}
              style={{
                padding: "9px 12px",
                borderRadius: "8px",
                background: "rgba(255,255,255,0.04)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-secondary)",
                fontSize: "12.5px",
                cursor: "pointer",
              }}
            >
              Simulate {centerNode.label} outage
            </button>
          )}
        </form>

        {impactAnalysis && (
          <div
            style={{
              padding: "12px 14px",
              borderRadius: "10px",
              background: "rgba(10,10,10,0.55)",
              border: "1px solid var(--border-subtle)",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
            }}
          >
            <div style={{ fontSize: "13px", color: "var(--text-bright)", fontWeight: 500 }}>
              {impactAnalysis.summary}
            </div>
            {impactAnalysis.affected.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {impactAnalysis.affected.slice(0, 8).map((item) => (
                  <button
                    key={item.node.id}
                    type="button"
                    onClick={() => handleFocusNode(item.node.id)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "10px",
                      padding: "8px 10px",
                      borderRadius: "7px",
                      background: "var(--bg-card-solid)",
                      border: "1px solid var(--border-subtle)",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--text-bright)" }}>
                        {item.node.label}{" "}
                        <span style={{ fontSize: "11px", color: NODE_COLORS[item.node.kind].text, fontWeight: 500 }}>
                          · {item.node.kind} (Hop {item.hop})
                        </span>
                      </div>
                      <div style={{ fontSize: "11.5px", color: "var(--text-dim)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {item.pathLabel}
                      </div>
                    </div>
                    <span style={{ fontSize: "11.5px", color: "var(--accent)", flexShrink: 0 }}>Focus →</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
