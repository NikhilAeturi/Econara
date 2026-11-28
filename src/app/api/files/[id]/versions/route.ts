import { createHash } from "node:crypto";
import { createTwoFilesPatch } from "diff";
import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import { FileNotFoundError } from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";

function isBinaryBuffer(buf: Buffer): boolean {
  const checkLen = Math.min(buf.length, 512);
  for (let i = 0; i < checkLen; i++) {
    if (buf[i] === 0x00) return true;
  }
  return false;
}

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
    const versions = service.getVersionHistory(id, auth.actorCtx);

    const fromCommit = searchParams.get("fromCommit");
    const toCommit = searchParams.get("toCommit");
    const fromVersion = searchParams.get("fromVersion");
    const toVersion = searchParams.get("toVersion");

    // 1. Diff by Git Commit OID
    if (fromCommit && toCommit) {
      const gitProvider = service.getGitProvider();
      if (!gitProvider || !file.providerRef.repoId) {
        return NextResponse.json(
          { success: false, error: "Git provider not configured for diff", code: "ERR_FILE_NOT_FOUND" },
          { status: 404 }
        );
      }
      try {
        const [fromExists, toExists] = await Promise.all([
          gitProvider.listCommits(auth.companyId, file.providerRef.repoId, fromCommit, 1),
          gitProvider.listCommits(auth.companyId, file.providerRef.repoId, toCommit, 1),
        ]);
        if (fromExists.length === 0 || toExists.length === 0) {
          return NextResponse.json(
            { success: false, error: "Commit OID not found in repository", code: "ERR_FILE_NOT_FOUND" },
            { status: 404 }
          );
        }
        const repoPath = file.providerRef.repoPath || file.path.replace(/^\/+/, "");
        const diffs = await gitProvider.diffRefs(
          auth.companyId,
          file.providerRef.repoId,
          fromCommit,
          toCommit,
          repoPath
        );
        const firstDiff = diffs[0] || {
          repoPath,
          status: "unchanged",
          isBinary: false,
          patch: "",
          additions: 0,
          deletions: 0,
        };
        const diffDto = {
          fromCommit,
          toCommit,
          patch: firstDiff.patch,
          additions: firstDiff.additions,
          deletions: firstDiff.deletions,
          isBinary: firstDiff.isBinary,
        };
        return NextResponse.json({
          success: true,
          versions,
          diff: diffDto,
          diffs: [diffDto],
        });
      } catch (err) {
        return NextResponse.json(
          { success: false, error: `Commit diff failed: ${String(err)}`, code: "ERR_FILE_NOT_FOUND" },
          { status: 404 }
        );
      }
    }

    // 2. Diff by Version Number
    if (fromVersion && toVersion) {
      const v1Num = parseInt(fromVersion, 10);
      const v2Num = parseInt(toVersion, 10);
      const v1 = versions.find((v) => v.version === v1Num);
      const v2 = versions.find((v) => v.version === v2Num);

      if (!v1 || !v2) {
        return NextResponse.json(
          {
            success: false,
            error: `Version not found: ${!v1 ? fromVersion : toVersion}`,
            code: "ERR_FILE_NOT_FOUND",
          },
          { status: 404 }
        );
      }

      if (
        file.provider === "git_repo" &&
        v1.commitOid &&
        v2.commitOid &&
        service.getGitProvider() &&
        file.providerRef.repoId
      ) {
        const gitProvider = service.getGitProvider()!;
        const repoPath = file.providerRef.repoPath || file.path.replace(/^\/+/, "");
        const diffs = await gitProvider.diffRefs(
          auth.companyId,
          file.providerRef.repoId,
          v1.commitOid,
          v2.commitOid,
          repoPath
        );
        const firstDiff = diffs[0] || {
          repoPath,
          status: "modified",
          isBinary: false,
          patch: "",
          additions: 0,
          deletions: 0,
        };
        const diffDto = {
          fromVersion: v1Num,
          toVersion: v2Num,
          fromCommit: v1.commitOid,
          toCommit: v2.commitOid,
          patch: firstDiff.patch,
          additions: firstDiff.additions,
          deletions: firstDiff.deletions,
          isBinary: firstDiff.isBinary,
        };
        return NextResponse.json({
          success: true,
          versions,
          diff: diffDto,
          diffs: [diffDto],
        });
      }

      // CAS content diff
      let buf1: Buffer | undefined;
      let buf2: Buffer | undefined;
      const casProvider = service.getCasProvider();

      if (casProvider) {
        try {
          buf1 = await casProvider.getObjectBuffer(auth.companyId, v1.contentSha256);
          buf2 = await casProvider.getObjectBuffer(auth.companyId, v2.contentSha256);
        } catch {
          // ignore
        }
      }

      if (!buf1 || !buf2) {
        return NextResponse.json({ success: true, versions });
      }

      const binary = isBinaryBuffer(buf1) || isBinaryBuffer(buf2);
      if (binary) {
        const diffDto = {
          fromVersion: v1Num,
          toVersion: v2Num,
          isBinary: true,
          patch: "Binary files differ",
          additions: 0,
          deletions: 0,
        };
        return NextResponse.json({
          success: true,
          versions,
          diff: diffDto,
          diffs: [diffDto],
        });
      }

      const text1 = buf1.toString("utf8");
      const text2 = buf2.toString("utf8");
      const patch = createTwoFilesPatch(
        `a/${file.name}`,
        `b/${file.name}`,
        text1,
        text2,
        `v${v1Num}`,
        `v${v2Num}`
      );

      let additions = 0;
      let deletions = 0;
      for (const line of patch.split("\n")) {
        if (line.startsWith("+") && !line.startsWith("+++")) additions++;
        if (line.startsWith("-") && !line.startsWith("---")) deletions++;
      }

      const diffDto = {
        fromVersion: v1Num,
        toVersion: v2Num,
        isBinary: false,
        patch,
        additions,
        deletions,
      };

      return NextResponse.json({
        success: true,
        versions,
        diff: diffDto,
        diffs: [diffDto],
      });
    }

    return NextResponse.json({ success: true, versions });
  } catch (err) {
    return handleFileApiError(err);
  }
}
