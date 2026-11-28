import { NextRequest, NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import {
  analyzeSchemaImpact,
  discoverOntologyFromRuntime,
  ECONARA_CORE_TYPES,
  loadOntologyRegistry,
  publishSchemaUpdate,
  type SchemaPropertyDef,
  type SchemaRelationshipDef,
} from "@/lib/knowledge/ontology-registry";

export const dynamic = "force-dynamic";

function getRuntimeCapabilitiesList(tenantRuntime: any) {
  return tenantRuntime.capabilities.listCapabilities().map((cap: any) => ({
    rawName: cap.name,
    name: cap.name.replace(/_/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase()),
    description: cap.description || "",
  }));
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const companyId =
      searchParams.get("companyId") ||
      request.headers.get("x-company-id") ||
      runtimeService.companyId;

    const tenantRuntime = runtimeService.getRuntime(companyId);
    const runtimeTypes = tenantRuntime.ontology.listResourceTypes();
    const units = tenantRuntime.ontology.listUnits();
    const registry = loadOntologyRegistry(companyId, runtimeTypes);

    return NextResponse.json({
      success: true,
      companyId,
      coreTypes: ECONARA_CORE_TYPES,
      registry,
      units,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load ontology registry" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const companyId =
      body.companyId || request.headers.get("x-company-id") || runtimeService.companyId;
    const action = body.action || "publish";
    const tenantRuntime = runtimeService.getRuntime(companyId);
    const runtimeTypes = tenantRuntime.ontology.listResourceTypes();
    const registry = loadOntologyRegistry(companyId, runtimeTypes);
    const resources = tenantRuntime.worldModel.listResources();
    const capabilities = getRuntimeCapabilitiesList(tenantRuntime);
    const byocModules = tenantRuntime.byoc ? tenantRuntime.byoc.listModules() : [];

    if (action === "analyze_impact") {
      const impact = analyzeSchemaImpact({
        registry,
        targetType: body.type,
        proposedProperties: body.properties,
        resources,
        capabilities,
        byocModules,
      });
      return NextResponse.json({ success: true, impact });
    }

    if (action === "discover") {
      const connectors = runtimeService.getIngressConnectors().map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        actionMapped: c.actionMapping?.actionName || null,
      }));
      const units = tenantRuntime.ontology.listUnits();
      const proposals = discoverOntologyFromRuntime({
        registry,
        connectors,
        capabilities,
        units,
      });
      return NextResponse.json({ success: true, proposals });
    }

    if (action === "publish_sdk") {
      const manifest = typeof body.sdkJson === "string" ? JSON.parse(body.sdkJson) : body.manifest;
      if (!manifest || !manifest.type || !manifest.name) {
        return NextResponse.json(
          { success: false, error: "SDK manifest must include 'type' and 'name'" },
          { status: 400 }
        );
      }

      if (!runtimeTypes.some((rt) => rt.type === manifest.type)) {
        tenantRuntime.ontology.registerResourceType({
          type: manifest.type,
          name: manifest.name,
          description: manifest.description || "",
          allowedUnits: Array.isArray(manifest.allowedUnits) && manifest.allowedUnits.length > 0 ? manifest.allowedUnits : [manifest.defaultUnit || "units"],
          defaultUnit: manifest.defaultUnit || "units",
        });
      }

      const impact = analyzeSchemaImpact({
        registry,
        targetType: manifest.type,
        proposedProperties: manifest.properties,
        resources,
        capabilities,
        byocModules,
      });

      const updatedRegistry = publishSchemaUpdate({
        companyId,
        runtimeTypes: tenantRuntime.ontology.listResourceTypes(),
        type: manifest.type,
        name: manifest.name,
        namespace: manifest.namespace,
        description: manifest.description,
        allowedUnits: manifest.allowedUnits,
        defaultUnit: manifest.defaultUnit,
        properties: manifest.properties,
        relationships: manifest.relationships,
        method: "sdk",
        author: body.author || "Developer (SDK)",
        summary: body.summary || `Published ${manifest.name} via Econara SDK`,
        impactReport: impact,
      });

      return NextResponse.json({ success: true, registry: updatedRegistry, impact });
    }

    // Default: publish via visual builder or AI discovery
    const {
      type,
      name,
      namespace,
      description,
      allowedUnits,
      defaultUnit,
      properties,
      relationships,
      method = "visual",
      author = "Knowledge Administrator",
      summary,
    } = body as {
      type: string;
      name?: string;
      namespace?: string;
      description?: string;
      allowedUnits?: string[];
      defaultUnit?: string;
      properties?: SchemaPropertyDef[];
      relationships?: SchemaRelationshipDef[];
      method?: "visual" | "sdk" | "ai_discovery";
      author?: string;
      summary?: string;
    };

    if (!type || typeof type !== "string") {
      return NextResponse.json({ success: false, error: "Schema type identifier is required" }, { status: 400 });
    }

    // Ensure type is also registered in DynamicOntologyEngine if new
    if (!runtimeTypes.some((rt) => rt.type === type)) {
      const dUnit = defaultUnit || "units";
      tenantRuntime.ontology.registerResourceType({
        type,
        name: name || type,
        description: description || "",
        allowedUnits: Array.isArray(allowedUnits) && allowedUnits.length > 0 ? allowedUnits : [dUnit],
        defaultUnit: dUnit,
      });
    }

    const impact = analyzeSchemaImpact({
      registry,
      targetType: type,
      proposedProperties: properties,
      resources,
      capabilities,
      byocModules,
    });

    const updatedRegistry = publishSchemaUpdate({
      companyId,
      runtimeTypes: tenantRuntime.ontology.listResourceTypes(),
      type,
      name,
      namespace,
      description,
      allowedUnits,
      defaultUnit,
      properties,
      relationships,
      method,
      author,
      summary: summary || `Updated ${name || type} schema`,
      impactReport: impact,
    });

    return NextResponse.json({ success: true, registry: updatedRegistry, impact });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to publish ontology schema" },
      { status: 400 }
    );
  }
}
