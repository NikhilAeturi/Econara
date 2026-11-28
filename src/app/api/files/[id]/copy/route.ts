import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import { FileConflictError, FileNotFoundError, FileValidationError } from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";
import type { HierarchyScope } from "@/lib/files/types";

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

    const sourceFile = service.getFile(id, auth.actorCtx);
    if (sourceFile.deletedAt !== null) {
      throw new FileConflictError(`Cannot copy soft-deleted file "${id}"`, {
        fileId: id,
      });
    }

    let body: any = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    const newName = body.newName ? String(body.newName).trim() : `Copy of ${sourceFile.name}`;
    const targetFolderId = body.targetFolderId !== undefined ? body.targetFolderId : null;
    const targetScope: HierarchyScope = body.targetScope || sourceFile.scope;

    const content = await service.getFileContent(id, { actor: auth.actorCtx });

    const created = await service.createFile({
      companyId: auth.companyId,
      scope: targetScope,
      parentFolderId: targetFolderId,
      name: newName,
      category: sourceFile.category,
      mimeType: sourceFile.mimeType,
      content,
      ownerActorId: auth.actorId,
      actor: auth.actorCtx,
      provider: sourceFile.provider,
      sourceId: sourceFile.sourceId,
      provenance: sourceFile.provenance,
    });

    return NextResponse.json({ success: true, file: created }, { status: 201 });
  } catch (err) {
    return handleFileApiError(err);
  }
}
