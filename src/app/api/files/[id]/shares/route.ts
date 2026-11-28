import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import { FileNotFoundError, FileValidationError } from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";
import type { FilePermission } from "@/lib/files/types";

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
    const shares = service.listSharesForFile(id, auth.actorCtx);
    return NextResponse.json({ success: true, shares });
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
      requiredAction: "files:share",
      requireWrite: true,
    });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const service = getFileService(auth.companyId);

    const file = service.getFile(id, auth.actorCtx);

    if (file.companyId !== auth.companyId) {
      return NextResponse.json(
        { success: false, error: "Tenant isolation boundary violation", code: "ERR_TENANT_MISMATCH" },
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

    const granteeActorId = body?.granteeActorId ? String(body.granteeActorId).trim() : undefined;
    const permissions = (body?.permissions || ["read"]) as FilePermission[];

    const grant = service.shareFile({
      companyId: auth.companyId,
      fileId: id,
      granteeActorId,
      granteeRoleId: body?.granteeRoleId,
      targetWorkspaceId: body?.targetWorkspaceId,
      targetProjectId: body?.targetProjectId,
      permissions,
      grantedByActorId: auth.actorId,
      actor: auth.actorCtx,
      expiresAt: body?.expiresAt,
    });

    return NextResponse.json({ success: true, share: grant, grant }, { status: 201 });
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
      requiredAction: "files:share",
      requireWrite: true,
    });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const shareId = searchParams.get("shareId");

    if (!shareId || !shareId.trim()) {
      return NextResponse.json(
        { success: false, error: "shareId query parameter is required for DELETE /shares", code: "ERR_FILE_VALIDATION" },
        { status: 400 }
      );
    }

    const service = getFileService(auth.companyId);
    service.getFile(id, auth.actorCtx);

    const revoked = service.revokeShare(shareId, auth.actorId, { actor: auth.actorCtx });
    return NextResponse.json({ success: true, grant: revoked });
  } catch (err) {
    return handleFileApiError(err);
  }
}
