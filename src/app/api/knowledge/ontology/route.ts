import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure } from "@/lib/api/principal";
import { CoreError } from "@/lib/core/authority";
import { runtimeService } from "@/lib/runtime-service";
import type { ManagedCompanyRuntime } from "@/lib/runtime/action-runtime";
import {
  analyzeSchemaImpact, discoverOntologyFromRuntime, ECONARA_CORE_TYPES,
  loadOntologyRegistry, publishSchemaUpdate, type OntologyRegistryState,
} from "@/lib/knowledge/ontology-registry";

export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "private, no-store" } };
const identifier = z.string().trim().min(1).max(160);
const properties = z.array(z.object({
  name: identifier,
  dataType: z.enum(["Identifier", "Text", "Number", "Weight", "Location", "Enum", "DateTime", "Currency", "Boolean", "Reference", "Object", "Array", "JSON"]),
  required: z.boolean(), description: z.string().max(2000).optional(),
})).max(300);
const manifest = z.object({
  type: identifier.regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/), name: identifier.optional(),
  namespace: identifier.optional(), description: z.string().max(2000).optional(),
  allowedUnits: z.array(identifier).nonempty().max(100).optional(), defaultUnit: identifier.optional(), properties: properties.optional(),
  relationships: z.array(z.object({ id: identifier, sourceType: identifier, targetType: identifier, relation: identifier,
    cardinality: z.enum(["one_to_one", "one_to_many", "many_to_many"]), })).max(300).optional(),
});
const requestBody = z.object({ companyId: identifier.optional(), action: z.enum(["publish", "publish_sdk", "analyze_impact", "discover"]).default("publish"),
  method: z.enum(["visual", "sdk", "ai_discovery"]).default("visual"), summary: z.string().trim().max(2000).optional(),
  sdkJson: z.string().max(262_144).optional(), manifest: z.unknown().optional(),
});

async function authorize(request: Request, companyId?: string) {
  const auth = await authenticateRequest(request, companyId);
  if (!auth.principal.operator) throw new CoreError("Instance administration is required.", 403);
  return auth;
}

function getRegistry(runtime: ManagedCompanyRuntime) {
  const entry = runtime.ledger.getEntries().findLast(({ type, payload }) =>
    (type === "ONTOLOGY_TYPE_REGISTERED" || type === "ONTOLOGY_SCHEMA_PUBLISHED") && payload.registry);
  return loadOntologyRegistry(runtime.companyId, runtime.ontology.listResourceTypes(), entry?.payload.registry as OntologyRegistryState | undefined);
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const { runtime } = await authorize(request, params.get("companyId") || request.headers.get("x-company-id") || undefined);
    await runtime.resourceOperations.whenIdle();
    return NextResponse.json({ success: true, companyId: runtime.companyId, coreTypes: ECONARA_CORE_TYPES,
      registry: getRegistry(runtime), units: runtime.ontology.listUnits(),
    }, noStore);
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const input: unknown = await request.json();
    const fields = requestBody.parse(input);
    const { runtime, principal } = await authorize(request, fields.companyId || request.headers.get("x-company-id") || undefined);
    const result = await runtime.resourceOperations.transact(async () => {
      const registry = getRegistry(runtime);
      const capabilities = runtime.capabilities.listCapabilities();
      if (fields.action === "discover") {
        const connectors = runtime === runtimeService.runtime ? runtimeService.getIngressConnectors() : [];
        return { proposals: discoverOntologyFromRuntime(registry, [
          ...connectors.map(({ id, name, schema }) => ({ id, name, schema, kind: "ingress" as const })),
          ...capabilities.map(({ name, description, schema }) => ({ id: name, name: description || name, schema, kind: "capability" as const })),
        ]) };
      }

      const requested = manifest.parse(fields.action === "publish_sdk"
        ? (fields.sdkJson ? JSON.parse(fields.sdkJson) : fields.manifest) : input);
      const impact = analyzeSchemaImpact({ registry, targetType: requested.type, proposedProperties: requested.properties,
        resources: runtime.worldModel.listResources(), capabilities: capabilities.map(({ name, fiveWOneH }) => ({
          name, targetResourceTypes: fiveWOneH?.which?.targetResourceTypes ?? [],
        })), byocModules: runtime.byoc.listModules().map(({ name, dynamicOntology, reservationRule }) => ({
          name, targetResourceTypes: [
            ...(dynamicOntology?.resourceTypes?.map(({ type }) => type) ?? []),
            ...(reservationRule ? [runtime.worldModel.getResource(reservationRule.resourceId)?.type ?? ""] : []),
          ],
        })), workflows: runtime.workflows.listWorkflowSummaries(),
      });
      if (fields.action === "analyze_impact") return { impact };

      const existing = runtime.ontology.getResourceType(requested.type);
      const defaultUnit = requested.defaultUnit ?? existing?.defaultUnit ?? "units";
      const allowedUnits = requested.allowedUnits ?? existing?.allowedUnits ?? [defaultUnit];
      if (existing && (defaultUnit !== existing.defaultUnit || allowedUnits.length !== existing.allowedUnits.length ||
          !allowedUnits.every((unit) => existing.allowedUnits.includes(unit)))) {
        throw new CoreError("Create a new resource type to change its unit policy.", 409);
      }
      if (!existing && (!runtime.ontology.getUnit(defaultUnit) || allowedUnits.some((unit) => unit !== "*" && !runtime.ontology.getUnit(unit)))) {
        throw new CoreError("Choose registered units for the resource type.", 400);
      }
      const resourceType = existing ?? runtime.ontology.normalizeResourceType({
        type: requested.type, name: requested.name ?? requested.type, description: requested.description, allowedUnits, defaultUnit,
      });
      const published = publishSchemaUpdate({ ...requested, registry, allowedUnits, defaultUnit, impactReport: impact,
        method: fields.action === "publish_sdk" ? "sdk" : fields.method, author: principal.name,
        summary: fields.summary || `Published ${requested.name ?? requested.type} schema`,
      });
      await runtime.ledger.appendDurable(existing ? "ONTOLOGY_SCHEMA_PUBLISHED" : "ONTOLOGY_TYPE_REGISTERED", {
        companyId: runtime.companyId, actorId: principal.actorId, schemaType: requested.type, registry: published,
        ...(existing ? {} : { resourceType }),
      });
      if (!existing) runtime.ontology.registerResourceType(resourceType);
      return { registry: published, impact };
    });
    return NextResponse.json({ success: true, ...result }, noStore);
  } catch (error) {
    return coreFailure(error);
  }
}
