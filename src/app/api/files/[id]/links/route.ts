import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import { FileConflictError, FileNotFoundError, FileValidationError } from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";
import type { GraphRelationType, GraphTargetType } from "@/lib/files/types";

const VALID_TARGET_TYPES = new Set<string>([
  "ontology_unit",
  "ontology_resource_type",
  "ontology_resource",
  "capability",
  "byoc_module",
  "deployment",
  "commitment",
  "operation",
  "ledger_entry",
  "knowledge_node",
]);

const VALID_RELATIONS = new Set<string>([
  "GOVERNED_BY_ONTOLOGY",
  "GENERATED_BY_CAPABILITY",
  "IMPLEMENTED_BY_BYOC",
  "DEPLOYED_AS",
  "EVIDENCES_COMMITMENT",
  "BELONGS_TO_WORKFLOW",
  "RECORDED_IN_LEDGER",
  "REFERENCES",
]);

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateFileRequest(request, { requiredAction: "files:read" });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const service = getFileService(auth.companyId);

    service.getFile(id, auth.actorCtx);
    const rawLinks = service.getGraphLinks(id, auth.actorCtx);
    const links = rawLinks.map((l) => ({
      id: l.link.id,
      fileId: l.link.fileId,
      targetType: l.link.targetType,
      targetId: l.link.targetId,
      relation: l.link.relation,
      resolved: l.resolved,
    }));

    return NextResponse.json({ success: true, links, graphLinks: links });
  } catch (err) {
    return handleFileApiError(err);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateFileRequest(request, {
      requiredAction: "files:write",
      requireWrite: true,
    });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const service = getFileService(auth.companyId);

    const file = service.getFile(id, auth.actorCtx);

    if (file.companyId !== auth.companyId) {
      return NextResponse.json(
        { success: false, error: "Access denied: tenant boundary", code: "ERR_TENANT_MISMATCH" },
        { status: 403 }
      );
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, error: "Malformed JSON body", code: "ERR_FILE_VALIDATION" },
        { status: 400 }
      );
    }

    const { targetType, targetId, relation, verifyTarget } = body || {};

    if (!targetType || !VALID_TARGET_TYPES.has(targetType)) {
      return NextResponse.json(
        { success: false, error: `Invalid targetType: "${targetType}"`, code: "ERR_FILE_VALIDATION" },
        { status: 400 }
      );
    }

    if (!relation || !VALID_RELATIONS.has(relation)) {
      return NextResponse.json(
        { success: false, error: `Invalid relation: "${relation}"`, code: "ERR_FILE_VALIDATION" },
        { status: 400 }
      );
    }

    if (!targetId || typeof targetId !== "string" || !targetId.trim()) {
      return NextResponse.json(
        { success: false, error: "targetId is required and cannot be empty", code: "ERR_FILE_VALIDATION" },
        { status: 400 }
      );
    }

    const linker = service.getGraphLinker();
    if (!linker) {
      return NextResponse.json(
        { success: false, error: "GraphLinker is not available", code: "ERR_FILE_VALIDATION" },
        { status: 500 }
      );
    }

    // Check duplicate edge
    const existing = service.getGraphLinks(id, auth.actorCtx);
    const isDuplicate = existing.some(
      (l) =>
        l.link.targetType === targetType &&
        l.link.targetId === targetId &&
        l.link.relation === relation
    );
    if (isDuplicate) {
      return NextResponse.json(
        {
          success: false,
          error: `Duplicate graph link edge already exists`,
          code: "ERR_FILE_CONFLICT",
        },
        { status: 409 }
      );
    }

    // Check target exists if verifyTarget !== false
    if (verifyTarget !== false) {
      const resolved = linker.resolveTarget(targetType as GraphTargetType, targetId);
      if (!resolved.exists) {
        return NextResponse.json(
          {
            success: false,
            error: `Target ${targetType}:${targetId} does not exist in runtime`,
            code: "ERR_FILE_NOT_FOUND",
          },
          { status: 404 }
        );
      }
    }

    const link = service.attachGraphLink(
      {
        companyId: auth.companyId,
        fileId: id,
        targetType: targetType as GraphTargetType,
        targetId,
        relation: relation as GraphRelationType,
        createdByActorId: auth.actorId,
        metadata: body.metadata,
      },
      { verifyTarget: false, actor: auth.actorCtx } // already verified above
    );

    const dto = {
      id: link.id,
      fileId: link.fileId,
      targetType: link.targetType,
      targetId: link.targetId,
      relation: link.relation,
      metadata: link.metadata,
      createdAt: link.createdAt,
    };

    return NextResponse.json({ success: true, link: dto, graphLink: dto }, { status: 201 });
  } catch (err) {
    return handleFileApiError(err);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateFileRequest(request, {
      requiredAction: "files:write",
      requireWrite: true,
    });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const linkId = searchParams.get("linkId");

    if (!linkId || !linkId.trim()) {
      return NextResponse.json(
        { success: false, error: "linkId query parameter is required for DELETE /links", code: "ERR_FILE_VALIDATION" },
        { status: 400 }
      );
    }

    const service = getFileService(auth.companyId);
    service.getFile(id, auth.actorCtx);

    const detached = service.detachGraphLink(linkId, auth.actorId, { actor: auth.actorCtx });
    return NextResponse.json({ success: true, detached });
  } catch (err) {
    return handleFileApiError(err);
  }
}
