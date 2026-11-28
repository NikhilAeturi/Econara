import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import { FileNotFoundError, FileValidationError } from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateFileRequest(request, { requiredAction: "files:read" });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const service = getFileService(auth.companyId);

    const file = service.getFile(id, auth.actorCtx);

    // Tenant check
    if (file.companyId !== auth.companyId) {
      return NextResponse.json(
        { success: false, error: "Tenant isolation boundary violation", code: "ERR_TENANT_MISMATCH" },
        { status: 403 }
      );
    }

    // Access control check for viewers
    const roles: string[] = auth.actor.assignedRoles || [];
    const isViewerOnly =
      roles.length > 0 &&
      roles.every((r) => r.includes("viewer") || r.includes("read_only")) &&
      !roles.some((r) => r === "*" || r.includes("admin") || r.includes("executive") || r.includes("developer"));

    if (isViewerOnly) {
      const activeShares = service.listSharesForFile(id, auth.actorCtx).filter((s) => s.revokedAt === null);
      const isSharedWithActor = activeShares.some((s) => s.granteeActorId === auth.actorId);
      const isOwner = file.ownerActorId === auth.actorId;
      const isActorInScope =
        file.scope.level === "company" ||
        (file.scope.level === "workspace" && file.scope.workspaceId === auth.actor.workspaceId) ||
        (file.scope.level === "project" && file.scope.projectId === auth.actor.projectId);

      if (!isSharedWithActor && !isOwner && !isActorInScope) {
        return NextResponse.json(
          { success: false, error: "Access denied to file content", code: "ERR_ACCESS_DENIED" },
          { status: 403 }
        );
      }
    }

    let buffer: Buffer;
    const commitParam = searchParams.get("commit");
    const versionParam = searchParams.get("version");

    if (commitParam) {
      const gitProvider = service.getGitProvider();
      if (!gitProvider || !file.providerRef.repoId || !file.providerRef.repoPath) {
        return NextResponse.json(
          { success: false, error: "Git provider not configured for file", code: "ERR_FILE_NOT_FOUND" },
          { status: 404 }
        );
      }
      try {
        const readRes = await gitProvider.readFileAtRef(
          auth.companyId,
          file.providerRef.repoId,
          commitParam,
          file.providerRef.repoPath
        );
        buffer = readRes.content;
      } catch (err) {
        return NextResponse.json(
          { success: false, error: `Commit OID "${commitParam}" not found`, code: "ERR_FILE_NOT_FOUND" },
          { status: 404 }
        );
      }
    } else if (versionParam) {
      const verNum = parseInt(versionParam, 10);
      const versions = service.getVersionHistory(id, auth.actorCtx);
      const targetVer = versions.find((v) => v.version === verNum);
      if (!targetVer) {
        return NextResponse.json(
          { success: false, error: `Version ${versionParam} not found`, code: "ERR_FILE_NOT_FOUND" },
          { status: 404 }
        );
      }
      if (file.provider === "git_repo" && targetVer.commitOid && file.providerRef.repoId && file.providerRef.repoPath) {
        const gitProvider = service.getGitProvider();
        if (!gitProvider) {
          throw new FileNotFoundError("Git provider not configured");
        }
        const readRes = await gitProvider.readFileAtRef(
          auth.companyId,
          file.providerRef.repoId,
          targetVer.commitOid,
          file.providerRef.repoPath
        );
        buffer = readRes.content;
      } else {
        const casProvider = service.getCasProvider();
        if (!casProvider) {
          throw new FileNotFoundError("CAS provider not configured");
        }
        buffer = await casProvider.getObjectBuffer(auth.companyId, targetVer.contentSha256);
      }
    } else {
      buffer = await service.getFileContent(id, { actor: auth.actorCtx });
    }

    const sha256 = createHash("sha256").update(buffer).digest("hex");
    const etag = `"${sha256}"`;

    // Conditional If-None-Match check
    const ifNoneMatch = request.headers.get("if-none-match");
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new NextResponse(null, { status: 304 });
    }

    const inline = searchParams.get("inline") === "1";
    const mimeType = file.mimeType || "application/octet-stream";
    const rangeHeader = request.headers.get("range");

    // ── HTTP Range Request Handling (RFC 7233) ──
    if (rangeHeader) {
      if (buffer.byteLength === 0) {
        return new NextResponse(null, {
          status: 416,
          headers: {
            "Content-Range": `bytes */0`,
            "Accept-Ranges": "bytes",
          },
        });
      }

      const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
      if (!match) {
        return new NextResponse(null, { status: 416 });
      }

      const totalLength = buffer.byteLength;
      let start = match[1] ? parseInt(match[1], 10) : 0;
      let end = match[2] ? parseInt(match[2], 10) : totalLength - 1;

      if (start > end || start >= totalLength) {
        return new NextResponse(null, {
          status: 416,
          headers: {
            "Content-Range": `bytes */${totalLength}`,
            "Accept-Ranges": "bytes",
          },
        });
      }

      if (end >= totalLength) {
        end = totalLength - 1;
      }

      const slice = buffer.subarray(start, end + 1);
      const headers = new Headers();
      headers.set("Content-Type", mimeType);
      headers.set("Content-Range", `bytes ${start}-${end}/${totalLength}`);
      headers.set("Content-Length", String(slice.byteLength));
      headers.set("Accept-Ranges", "bytes");
      headers.set("ETag", etag);
      headers.set("X-Content-Sha256", sha256);

      return new NextResponse(new Uint8Array(slice), {
        status: 206,
        headers,
      });
    }

    // ── Full Content (200 OK) ──
    const headers = new Headers();
    headers.set("Content-Type", mimeType);
    headers.set("Content-Length", String(buffer.byteLength));
    headers.set("ETag", etag);
    headers.set("X-Content-Sha256", sha256);
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "private, no-cache, must-revalidate");
    headers.set(
      "Content-Disposition",
      `${inline ? "inline" : "attachment"}; filename="${encodeURIComponent(file.name)}"`
    );

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers,
    });
  } catch (err) {
    return handleFileApiError(err);
  }
}
