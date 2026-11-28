import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { BYOCModuleCategory, BYOCModuleInputSchema } from "@/lib/byoc/types";
import { BYOC_DOMAIN_TEMPLATES } from "@/lib/byoc/templates";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category") as BYOCModuleCategory | null;
    const companyId = searchParams.get("companyId") || searchParams.get("tenantId") || undefined;
    const includeTemplates = searchParams.get("templates") === "true";

    const byoc = runtimeService.getByoc(companyId);
    const modules = byoc.listModules(category || undefined);

    return NextResponse.json({
      success: true,
      count: modules.length,
      modules,
      templates: includeTemplates ? BYOC_DOMAIN_TEMPLATES : undefined,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") || searchParams.get("tenantId") || body.companyId || undefined;

    const byoc = runtimeService.getByoc(companyId);

    // Support registering from a template ID
    let moduleInput = body;
    if (body.templateId) {
      const template = BYOC_DOMAIN_TEMPLATES.find((t) => t.id === body.templateId);
      if (!template) {
        return NextResponse.json(
          { success: false, error: `Template "${body.templateId}" not found.` },
          { status: 404 }
        );
      }
      moduleInput = {
        ...template,
        ...body,
      };
    }

    const validated = BYOCModuleInputSchema.parse(moduleInput);
    const registered = await byoc.registerModule(validated);

    return NextResponse.json(
      {
        success: true,
        module: registered,
        codeHash: registered.codeHash,
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}
