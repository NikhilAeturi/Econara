import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import { FileConflictError, FileNotFoundError, FileValidationError } from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";

function assertValidNodeName(name: string): void {
  if (!name || typeof name !== "string") {
    throw new FileValidationError("File name is required");
  }
  if (
    name.includes("..") ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name === "."
  ) {
    throw new FileValidationError(`Invalid file name with path traversal or illegal characters: "${name}"`);
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateFileRequest(request, { requiredAction: "files:read" });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const service = getFileService(auth.companyId);

    const file = service.getFile(id, auth.actorCtx);

    if (file.companyId !== auth.companyId) {
      return NextResponse.json(
        { success: false, error: "Access denied: tenant isolation boundary", code: "ERR_TENANT_MISMATCH" },
        { status: 403 }
      );
    }

    const versions = service.getVersionHistory(id, auth.actorCtx);
    const rawShares = service.listSharesForFile(id, auth.actorCtx);
    const shares = rawShares.filter((s) => s.revokedAt === null);
    const rawLinks = service.getGraphLinks(id, auth.actorCtx);
    const graphLinks = rawLinks.map((l) => ({
      id: l.link.id,
      fileId: l.link.fileId,
      targetType: l.link.targetType,
      targetId: l.link.targetId,
      relation: l.link.relation,
      resolved: l.resolved,
    }));
    const deployments = service.listDeployments(undefined, auth.actorCtx).filter((d) => d.sourceFileId === id);

    return NextResponse.json({
      success: true,
      file,
      versions,
      shares,
      graphLinks,
      deploymentBindings: deployments,
    });
  } catch (err) {
    return handleFileApiError(err);
  }
}

export async function PATCH(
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

    const existing = service.getFile(id, auth.actorCtx);

    if (existing.companyId !== auth.companyId) {
      return NextResponse.json(
        { success: false, error: "Access denied: tenant isolation boundary", code: "ERR_TENANT_MISMATCH" },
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

    const action = body?.action;
    if (!action) {
      return NextResponse.json(
        { success: false, error: "Action is required for PATCH /api/files/[id]", code: "ERR_FILE_VALIDATION" },
        { status: 400 }
      );
    }

    // OCC expectedVersion check
    if (body.expectedVersion !== undefined && existing.version !== body.expectedVersion) {
      return NextResponse.json(
        {
          success: false,
          error: `OCC version conflict on file "${id}": expected ${body.expectedVersion}, actual ${existing.version}`,
          code: "ERR_FILE_CONFLICT",
          details: { expectedVersion: body.expectedVersion, actualVersion: existing.version },
        },
        { status: 409 }
      );
    }

    switch (action) {
      case "edit": {
        let contentBuf: Buffer;
        if (typeof body.contentBase64 === "string") {
          contentBuf = Buffer.from(body.contentBase64, "base64");
        } else if (typeof body.content === "string") {
          contentBuf = Buffer.from(body.content, "utf8");
        } else if (typeof body.contentText === "string") {
          contentBuf = Buffer.from(body.contentText, "utf8");
        } else if (Buffer.isBuffer(body.content) || body.content instanceof Uint8Array) {
          contentBuf = Buffer.from(body.content);
        } else {
          contentBuf = Buffer.alloc(0);
        }

        const updated = await service.updateFile(id, {
          companyId: auth.companyId,
          content: contentBuf,
          mimeType: body.mimeType,
          branch: body.branch,
          actorId: auth.actorId,
          actor: auth.actorCtx,
          message: body.commitMessage || body.message,
          expectedVersion: body.expectedVersion,
        });
        return NextResponse.json({ success: true, file: updated });
      }

      case "rename": {
        assertValidNodeName(body.name);
        const updated = await service.updateFile(id, {
          companyId: auth.companyId,
          name: body.name,
          actorId: auth.actorId,
          actor: auth.actorCtx,
          message: body.commitMessage || body.message || `Renamed to ${body.name}`,
          expectedVersion: body.expectedVersion,
        });
        return NextResponse.json({ success: true, file: updated });
      }

      case "move": {
        const targetParentFolderId =
          body.parentFolderId !== undefined ? body.parentFolderId : body.targetFolderId ?? null;
        if (targetParentFolderId) {
          service.getFolder(targetParentFolderId, auth.actorCtx);
        }
        const moved = await service.moveFile(id, targetParentFolderId, auth.actorId, {
          expectedVersion: body.expectedVersion,
          actor: auth.actorCtx,
        });
        return NextResponse.json({ success: true, file: moved });
      }

      case "restore": {
        const restored = service.restoreFile(id, auth.actorId, {
          expectedVersion: body.expectedVersion,
          actor: auth.actorCtx,
        });
        return NextResponse.json({ success: true, file: restored });
      }

      default:
        return NextResponse.json(
          { success: false, error: `Invalid PATCH action: "${action}"`, code: "ERR_FILE_VALIDATION" },
          { status: 400 }
        );
    }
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
      requiredAction: "files:delete",
      requireWrite: true,
    });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const service = getFileService(auth.companyId);

    const existing = service.getFile(id, auth.actorCtx);

    if (existing.companyId !== auth.companyId) {
      return NextResponse.json(
        { success: false, error: "Access denied: tenant isolation boundary", code: "ERR_TENANT_MISMATCH" },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const isHard = searchParams.get("hard") === "true";

    if (isHard) {
      await service.hardDeleteFile(id, auth.actorId, { actor: auth.actorCtx });
      return NextResponse.json({ success: true });
    }

    const deleted = service.deleteFile(id, auth.actorId, { actor: auth.actorCtx });
    return NextResponse.json({ success: true, file: deleted });
  } catch (err) {
    return handleFileApiError(err);
  }
}
