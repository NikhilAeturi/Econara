import fs from "node:fs";
import path from "node:path";
import type { ResourceTypeDefinition, UnitDefinition } from "@/lib/kernel/ontology-types";
import type { Resource } from "@/lib/kernel/types";

export type PropertyDataType =
  | "Identifier"
  | "Text"
  | "Number"
  | "Weight"
  | "Location"
  | "Enum"
  | "DateTime"
  | "Currency"
  | "Boolean"
  | "Reference";

export interface SchemaPropertyDef {
  name: string;
  dataType: PropertyDataType;
  required: boolean;
  description?: string;
}

export interface SchemaRelationshipDef {
  id: string;
  sourceType: string;
  relation: string;
  targetType: string;
  cardinality: "one_to_one" | "one_to_many" | "many_to_many";
}

export interface OntologyObjectSchema {
  type: string;
  namespace: string;
  name: string;
  description: string;
  version: string;
  allowedUnits: string[];
  defaultUnit: string;
  properties: SchemaPropertyDef[];
  relationships: SchemaRelationshipDef[];
  dataMapping: {
    sourceSystem: string;
    primaryKey: string;
  };
  updatedAt: string;
}

export interface OntologyVersionRecord {
  id: string;
  version: string;
  type: string;
  method: "visual" | "sdk" | "ai_discovery";
  author: string;
  summary: string;
  affectedRecords: number;
  affectedWorkflows: number;
  timestamp: string;
}

export interface OntologyRegistryState {
  companyId: string;
  currentVersion: string;
  schemas: OntologyObjectSchema[];
  versions: OntologyVersionRecord[];
}

export interface SchemaImpactReport {
  targetType: string;
  affectedRecords: number;
  affectedRecordNames: string[];
  affectedCapabilities: string[];
  affectedPolicies: string[];
  dependentSchemas: string[];
  breakingChanges: string[];
  isSafe: boolean;
}

export interface DiscoveredSchemaProposal {
  id: string;
  type: string;
  namespace: string;
  name: string;
  description: string;
  defaultUnit: string;
  sourceEvidence: string;
  properties: SchemaPropertyDef[];
  relationships: Omit<SchemaRelationshipDef, "id">[];
}

export const ECONARA_CORE_TYPES = [
  { id: "core.company", name: "Company", description: "Sovereign enterprise tenant boundary" },
  { id: "core.workspace", name: "Workspace", description: "Operational domain or business unit" },
  { id: "core.actor", name: "Actor", description: "Human operator, AI agent, or system principal" },
  { id: "core.capability", name: "Capability", description: "5W1H+Which standardized action contract" },
  { id: "core.commitment", name: "Commitment", description: "Bilateral Valueflows obligation or SLA" },
  { id: "core.event", name: "Event", description: "Immutable hash-chained ledger observation" },
  { id: "core.resource", name: "Resource", description: "Conserved stock or capacity unit (C_tot = C_avail + C_res)" },
] as const;

function getRegistryPath(companyId: string): string {
  const safeId = companyId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const dir = path.resolve(process.cwd(), ".econara-data");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `ontology-registry-${safeId}.json`);
}

function defaultPropertiesForType(rt: ResourceTypeDefinition): SchemaPropertyDef[] {
  return [
    { name: `${rt.type}_id`, dataType: "Identifier", required: true },
    { name: "name", dataType: "Text", required: true },
    { name: "total_capacity", dataType: rt.type === "currency" ? "Currency" : "Number", required: true },
    { name: "unit", dataType: "Enum", required: true },
    { name: "updated_at", dataType: "DateTime", required: false },
  ];
}

function bumpMinorVersion(ver: string): string {
  const parts = ver.replace(/^v/i, "").split(".").map((n) => Number(n) || 0);
  const major = parts[0] || 1;
  const minor = (parts[1] ?? 0) + 1;
  return `${major}.${minor}`;
}

export function loadOntologyRegistry(
  companyId: string,
  runtimeTypes: ResourceTypeDefinition[]
): OntologyRegistryState {
  const file = getRegistryPath(companyId);
  let state: OntologyRegistryState = {
    companyId,
    currentVersion: "1.0",
    schemas: [],
    versions: [],
  };

  if (fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
      if (parsed && Array.isArray(parsed.schemas)) {
        state = parsed;
      }
    } catch {}
  }

  // Synchronize with any ResourceTypeDefinitions present in DynamicOntologyEngine
  const existingMap = new Map(state.schemas.map((s) => [s.type, s]));
  let dirty = false;

  for (const rt of runtimeTypes) {
    if (!existingMap.has(rt.type)) {
      const schema: OntologyObjectSchema = {
        type: rt.type,
        namespace: `domain.${rt.type}`,
        name: rt.name,
        description: rt.description || "",
        version: "1.0",
        allowedUnits: rt.allowedUnits,
        defaultUnit: rt.defaultUnit,
        properties: defaultPropertiesForType(rt),
        relationships: [],
        dataMapping: {
          sourceSystem: "Econara World Model",
          primaryKey: `${rt.type}_id`,
        },
        updatedAt: new Date().toISOString(),
      };
      state.schemas.push(schema);
      existingMap.set(rt.type, schema);
      dirty = true;
    }
  }

  if (dirty && !fs.existsSync(file)) {
    saveOntologyRegistry(companyId, state);
  }

  return state;
}

export function saveOntologyRegistry(companyId: string, state: OntologyRegistryState): void {
  const file = getRegistryPath(companyId);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf-8");
  fs.renameSync(tmp, file);
}

export function analyzeSchemaImpact(params: {
  registry: OntologyRegistryState;
  targetType: string;
  proposedProperties?: SchemaPropertyDef[];
  resources: Resource[];
  capabilities: Array<{ rawName: string; name: string; description: string }>;
  byocModules: Array<{ id: string; name: string; actionName: string; description: string }>;
}): SchemaImpactReport {
  const { registry, targetType, proposedProperties, resources, capabilities, byocModules } = params;
  const existing = registry.schemas.find((s) => s.type === targetType);

  const affectedResources = resources.filter((r) => r.type === targetType);
  const tokens = [targetType.toLowerCase(), ...(existing?.name.toLowerCase().split(/\s+/) || [])].filter(
    (t) => t.length > 3
  );

  const affectedCapabilities = capabilities
    .filter((c) => tokens.some((tok) => `${c.rawName} ${c.description}`.toLowerCase().includes(tok)))
    .map((c) => c.name);

  const affectedPolicies = byocModules
    .filter((m) => tokens.some((tok) => `${m.name} ${m.actionName} ${m.description}`.toLowerCase().includes(tok)))
    .map((m) => m.name);

  const dependentSchemas = registry.schemas
    .filter(
      (s) =>
        s.type !== targetType &&
        s.relationships.some((rel) => rel.targetType === targetType || rel.sourceType === targetType)
    )
    .map((s) => s.name);

  const breakingChanges: string[] = [];
  if (existing && proposedProperties) {
    for (const prevProp of existing.properties) {
      const nextProp = proposedProperties.find((p) => p.name === prevProp.name);
      if (!nextProp) {
        breakingChanges.push(`Removed property "${prevProp.name}" (${affectedResources.length} records impacted)`);
      } else if (nextProp.dataType !== prevProp.dataType) {
        breakingChanges.push(`Changed "${prevProp.name}" type from ${prevProp.dataType} to ${nextProp.dataType}`);
      } else if (!prevProp.required && nextProp.required && affectedResources.length > 0) {
        breakingChanges.push(`Made "${prevProp.name}" required across ${affectedResources.length} existing records`);
      }
    }
    for (const np of proposedProperties) {
      if (!existing.properties.some((p) => p.name === np.name) && np.required && affectedResources.length > 0) {
        breakingChanges.push(`Added new required property "${np.name}" on ${affectedResources.length} live records`);
      }
    }
  }

  return {
    targetType,
    affectedRecords: affectedResources.length,
    affectedRecordNames: affectedResources.slice(0, 5).map((r) => r.name),
    affectedCapabilities,
    affectedPolicies,
    dependentSchemas,
    breakingChanges,
    isSafe: breakingChanges.length === 0,
  };
}

export function publishSchemaUpdate(params: {
  companyId: string;
  runtimeTypes: ResourceTypeDefinition[];
  type: string;
  name?: string;
  namespace?: string;
  description?: string;
  allowedUnits?: string[];
  defaultUnit?: string;
  properties?: SchemaPropertyDef[];
  relationships?: SchemaRelationshipDef[];
  method: "visual" | "sdk" | "ai_discovery";
  author: string;
  summary: string;
  impactReport: SchemaImpactReport;
}): OntologyRegistryState {
  const registry = loadOntologyRegistry(params.companyId, params.runtimeTypes);
  const idx = registry.schemas.findIndex((s) => s.type === params.type);
  const now = new Date().toISOString();

  let nextVer = "1.0";
  if (idx >= 0) {
    const curr = registry.schemas[idx];
    nextVer = bumpMinorVersion(curr.version);
    registry.schemas[idx] = {
      ...curr,
      name: params.name ?? curr.name,
      namespace: params.namespace ?? curr.namespace,
      description: params.description ?? curr.description,
      allowedUnits: params.allowedUnits ?? curr.allowedUnits,
      defaultUnit: params.defaultUnit ?? curr.defaultUnit,
      properties: params.properties ?? curr.properties,
      relationships: params.relationships ?? curr.relationships,
      version: nextVer,
      updatedAt: now,
    };
  } else {
    const newSchema: OntologyObjectSchema = {
      type: params.type,
      namespace: params.namespace || `domain.${params.type}`,
      name: params.name || params.type,
      description: params.description || "",
      version: "1.0",
      allowedUnits: params.allowedUnits || ["units"],
      defaultUnit: params.defaultUnit || "units",
      properties: params.properties || [
        { name: `${params.type}_id`, dataType: "Identifier", required: true },
        { name: "name", dataType: "Text", required: true },
      ],
      relationships: params.relationships || [],
      dataMapping: {
        sourceSystem: params.method === "sdk" ? "Econara SDK" : "Visual Builder",
        primaryKey: `${params.type}_id`,
      },
      updatedAt: now,
    };
    registry.schemas.push(newSchema);
  }

  registry.currentVersion = bumpMinorVersion(registry.currentVersion);
  registry.versions.unshift({
    id: `ver-${Date.now()}`,
    version: nextVer,
    type: params.type,
    method: params.method,
    author: params.author,
    summary: params.summary,
    affectedRecords: params.impactReport.affectedRecords,
    affectedWorkflows: params.impactReport.affectedCapabilities.length,
    timestamp: now,
  });

  saveOntologyRegistry(params.companyId, registry);
  return registry;
}

/**
 * AI-Assisted Discovery: scans live ingress connectors, capabilities, BYOC modules,
 * and existing units to propose missing domain object types & relationships.
 */
export function discoverOntologyFromRuntime(params: {
  registry: OntologyRegistryState;
  connectors: Array<{ id: string; name: string; description: string; actionMapped?: string | null }>;
  capabilities: Array<{ rawName: string; name: string; description: string }>;
  units: UnitDefinition[];
}): DiscoveredSchemaProposal[] {
  const existingTypes = new Set(params.registry.schemas.map((s) => s.type.toLowerCase()));
  const proposals: DiscoveredSchemaProposal[] = [];

  for (const conn of params.connectors) {
    const text = `${conn.id} ${conn.name} ${conn.description}`.toLowerCase();
    if ((text.includes("vessel") || text.includes("maritime") || text.includes("freight")) && !existingTypes.has("vessel")) {
      proposals.push({
        id: `disc-vessel-${conn.id}`,
        type: "vessel",
        namespace: "fleet.vessel",
        name: "Vessel",
        description: `Discovered from ingress connector "${conn.name}".`,
        defaultUnit: params.units.some((u) => u.symbol === "TEU") ? "TEU" : "units",
        sourceEvidence: `Ingress Connector: ${conn.name}`,
        properties: [
          { name: "vessel_id", dataType: "Identifier", required: true },
          { name: "coordinates", dataType: "Location", required: true },
          { name: "fuel_burn_kg", dataType: "Weight", required: false },
          { name: "speed_knots", dataType: "Number", required: false },
        ],
        relationships: [
          { sourceType: "vessel", relation: "carries", targetType: "inventory", cardinality: "one_to_many" },
        ],
      });
      existingTypes.add("vessel");
    }

    if ((text.includes("gpu") || text.includes("cluster") || text.includes("h100")) && !existingTypes.has("gpu_node")) {
      proposals.push({
        id: `disc-gpu-${conn.id}`,
        type: "gpu_node",
        namespace: "infra.gpu_node",
        name: "GPU Compute Node",
        description: `Discovered from telemetry connector "${conn.name}".`,
        defaultUnit: params.units.some((u) => u.symbol === "GPU_HR") ? "GPU_HR" : "hours",
        sourceEvidence: `Ingress Connector: ${conn.name}`,
        properties: [
          { name: "node_id", dataType: "Identifier", required: true },
          { name: "cluster_id", dataType: "Text", required: true },
          { name: "temperature_c", dataType: "Number", required: false },
          { name: "allocated_hours", dataType: "Number", required: true },
        ],
        relationships: [
          { sourceType: "gpu_node", relation: "provides", targetType: "compute", cardinality: "many_to_many" },
        ],
      });
      existingTypes.add("gpu_node");
    }

    if ((text.includes("bank") || text.includes("escrow") || text.includes("settlement")) && !existingTypes.has("escrow_settlement")) {
      proposals.push({
        id: `disc-escrow-${conn.id}`,
        type: "escrow_settlement",
        namespace: "finance.escrow_settlement",
        name: "Escrow Settlement",
        description: `Discovered from financial connector "${conn.name}".`,
        defaultUnit: params.units.some((u) => u.symbol === "USD") ? "USD" : "credits",
        sourceEvidence: `Ingress Connector: ${conn.name}`,
        properties: [
          { name: "settlement_id", dataType: "Identifier", required: true },
          { name: "amount", dataType: "Currency", required: true },
          { name: "settled_at", dataType: "DateTime", required: true },
          { name: "status", dataType: "Enum", required: true },
        ],
        relationships: [
          { sourceType: "escrow_settlement", relation: "settles", targetType: "currency", cardinality: "many_to_many" },
        ],
      });
      existingTypes.add("escrow_settlement");
    }
  }

  return proposals;
}
