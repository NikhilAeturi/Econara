import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import { FileConflictError, FileNotFoundError, FileValidationError } from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";
import { HierarchyScope } from "@/lib/files/types";

function assertValidNodeName(name: string): void {
  if (!name || typeof name !== "string") {
    throw new FileValidationError("Folder name is required");
  }
  if (
    name.includes("..") ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name === "."
  ) {
    throw new FileValidationError(`Invalid folder name with path traversal or illegal characters: "${name}"`);
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateFileRequest(request);
    if (!auth.ok) return auth.response;

    const url = new URL(request.url);
    const level = (url.searchParams.get("level") || "company") as HierarchyScope["level"];
    const workspaceId = url.searchParams.get("workspaceId") || undefined;
    const projectId = url.searchParams.get("projectId") || undefined;
    const parentFolderId = url.searchParams.get("parentFolderId") || undefined;
    const search = url.searchParams.get("search") || undefined;

    if (level === "project" && (!workspaceId || !projectId)) {
      throw new FileValidationError("workspaceId and projectId are required for project scope");
    }
    if (level === "workspace" && !workspaceId) {
      throw new FileValidationError("workspaceId is required for workspace scope");
    }

    const scope: HierarchyScope = {
      level,
      companyId: auth.companyId,
      workspaceId: level === "company" ? undefined : (workspaceId || undefined),
      projectId: level === "project" ? (projectId || undefined) : undefined,
    };

    const service = getFileService(auth.companyId);
    const folders = service.listFolders({
      companyId: auth.companyId,
      scope,
      parentFolderId: parentFolderId ?? undefined,
      search,
      actor: auth.actorCtx,
    });

    return NextResponse.json({ success: true, folders }, { status: 200 });
  } catch (err) {
    return handleFileApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateFileRequest(request, {
      requireWrite: true,
      footprintKey: "files/folders",
    });
    if (!auth.ok) return auth.response;

    const body = await request.json().catch(() => ({}));
    const { name, level = "company", workspaceId, projectId, parentFolderId } = body;

    assertValidNodeName(name);

    if (level === "project" && (!workspaceId || !projectId)) {
      throw new FileValidationError("workspaceId and projectId are required for project scope");
    }
    if (level === "workspace" && !workspaceId) {
      throw new FileValidationError("workspaceId is required for workspace scope");
    }

    const scope: HierarchyScope = {
      level,
      companyId: auth.companyId,
      workspaceId: level === "company" ? undefined : (workspaceId || undefined),
      projectId: level === "project" ? (projectId || undefined) : undefined,
    };

    const service = getFileService(auth.companyId);
    const folder = await service.createFolder({
      companyId: auth.companyId,
      name,
      scope,
      parentFolderId: parentFolderId ?? null,
      ownerActorId: auth.actorId,
      actor: auth.actorCtx,
    });

    return NextResponse.json({ success: true, folder }, { status: 201 });
  } catch (err) {
    return handleFileApiError(err);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticateFileRequest(request, {
      requireWrite: true,
      footprintKey: "files/folders",
    });
    if (!auth.ok) return auth.response;

    const body = await request.json().catch(() => ({}));
    const { folderId, name, parentFolderId, expectedVersion } = body;

    if (!folderId || typeof folderId !== "string") {
      throw new FileValidationError("folderId is required");
    }
    if (name !== undefined) {
      assertValidNodeName(name);
    }

    const service = getFileService(auth.companyId);
    const folder = service.updateFolder(folderId, {
      name,
      parentFolderId,
      expectedVersion,
      actorId: auth.actorId,
      actor: auth.actorCtx,
    });

    return NextResponse.json({ success: true, folder }, { status: 200 });
  } catch (err) {
    return handleFileApiError(err);
  }
}
