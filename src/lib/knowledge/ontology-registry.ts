import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ResourceTypeDefinition } from "@/lib/kernel/ontology-types";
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
  | "Reference"
  | "Object"
  | "Array"
  | "JSON";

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
  affectedWorkflows: string[];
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
  const dir = process.env.ECONARA_DATA_DIR?.trim() ? path.resolve(process.env.ECONARA_DATA_DIR, "knowledge") : path.resolve(".econara-data");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `ontology-registry-${safeId}.json`);
}

function defaultPropertiesForType(rt: ResourceTypeDefinition): SchemaPropertyDef[] {
  return [
    { name: "id", dataType: "Identifier", required: true },
    { name: "name", dataType: "Text", required: true },
    { name: "totalCapacity", dataType: "Number", required: true },
    { name: "unit", dataType: "Enum", required: true },
    { name: "updatedAt", dataType: "DateTime", required: false },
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
  runtimeTypes: ResourceTypeDefinition[],
  snapshot?: OntologyRegistryState,
): OntologyRegistryState {
  let state: OntologyRegistryState = snapshot ? structuredClone(snapshot) : {
    companyId,
    currentVersion: "1.0",
    schemas: [],
    versions: [],
  };

  if (!snapshot) {
    const file = getRegistryPath(companyId);
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
      if (parsed?.companyId !== companyId || !Array.isArray(parsed.schemas) || !Array.isArray(parsed.versions)) {
        throw new Error("The ontology registry is invalid.");
      }
      state = parsed;
    }
  }

  // Synchronize with any ResourceTypeDefinitions present in DynamicOntologyEngine
  const existingMap = new Map(state.schemas.map((s) => [s.type, s]));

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
          primaryKey: "id",
        },
        updatedAt: new Date().toISOString(),
      };
      state.schemas.push(schema);
      existingMap.set(rt.type, schema);
    }
  }

  return state;
}

export function analyzeSchemaImpact(params: {
  registry: OntologyRegistryState;
  targetType: string;
  proposedProperties?: SchemaPropertyDef[];
  resources: Resource[];
  capabilities: Array<{ name: string; targetResourceTypes: string[] }>;
  byocModules: Array<{ name: string; targetResourceTypes: string[] }>;
  workflows: Array<{ name: string; tasks: Array<{ capabilityName?: string }> }>;
}): SchemaImpactReport {
  const { registry, targetType, proposedProperties, resources, capabilities, byocModules, workflows } = params;
  const existing = registry.schemas.find((s) => s.type === targetType);

  const affectedResources = resources.filter((r) => r.type === targetType);
  const affectedCapabilities = capabilities
    .filter((c) => c.targetResourceTypes.includes(targetType))
    .map((c) => c.name);

  const affectedPolicies = byocModules
    .filter((m) => m.targetResourceTypes.includes(targetType))
    .map((m) => m.name);
  const affected = new Set(affectedCapabilities);
  const affectedWorkflows = workflows.filter(({ tasks }) => tasks.some(({ capabilityName }) =>
    capabilityName && affected.has(capabilityName))).map(({ name }) => name);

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
    affectedWorkflows,
    affectedPolicies,
    dependentSchemas,
    breakingChanges,
    isSafe: breakingChanges.length === 0,
  };
}

export function publishSchemaUpdate(params: {
  registry: OntologyRegistryState;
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
  const registry = structuredClone(params.registry);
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
        sourceSystem: params.method === "sdk" ? "Econara SDK" : params.method === "ai_discovery" ? "Registered schema" : "Visual Builder",
        primaryKey: `${params.type}_id`,
      },
      updatedAt: now,
    };
    registry.schemas.push(newSchema);
  }

  registry.currentVersion = bumpMinorVersion(registry.currentVersion);
  registry.versions.unshift({
    id: `ver-${randomUUID()}`,
    version: nextVer,
    type: params.type,
    method: params.method,
    author: params.author,
    summary: params.summary,
    affectedRecords: params.impactReport.affectedRecords,
    affectedWorkflows: params.impactReport.affectedWorkflows.length,
    timestamp: now,
  });

  return registry;
}

interface SchemaSource {
  id: string;
  kind: "ingress" | "capability";
  name: string;
  schema: z.ZodType;
}

interface ReflectedProperty {
  type?: string;
  format?: string;
  enum?: unknown[];
  description?: string;
  $ref?: string;
}

function reflectedDataType(property: ReflectedProperty): PropertyDataType {
  if (property.$ref) return "Reference";
  if (property.enum) return "Enum";
  if (property.format === "date-time" || property.format === "date") return "DateTime";
  if (property.type === "string") return "Text";
  if (property.type === "integer" || property.type === "number") return "Number";
  if (property.type === "boolean") return "Boolean";
  if (property.type === "object") return "Object";
  if (property.type === "array") return "Array";
  return "JSON";
}

export function discoverOntologyFromRuntime(
  registry: OntologyRegistryState, sources: SchemaSource[],
): DiscoveredSchemaProposal[] {
  const existing = new Set(registry.schemas.map(({ type }) => type.toLowerCase()));
  const proposals: DiscoveredSchemaProposal[] = [];
  for (const source of sources) {
    const type = `${source.kind}_${source.id.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
    if (existing.has(type)) continue;
    const reflected = z.toJSONSchema(source.schema, { io: "input", unrepresentable: "any" }) as {
      properties?: Record<string, ReflectedProperty>;
      required?: string[];
    };
    if (!reflected.properties || Object.keys(reflected.properties).length === 0) continue;
    const required = new Set(reflected.required ?? []);
    proposals.push({
      id: type, type, namespace: `${source.kind}.input`, name: `${source.name} input`, defaultUnit: "units",
      description: `Fields declared by ${source.name}.`,
      sourceEvidence: `${source.kind === "ingress" ? "Configured connector" : "Registered capability"} ${source.id}`,
      properties: Object.entries(reflected.properties).map(([name, property]) => ({
        name, dataType: reflectedDataType(property), required: required.has(name), description: property.description,
      })),
      relationships: [],
    });
    existing.add(type);
  }
  return proposals;
}
