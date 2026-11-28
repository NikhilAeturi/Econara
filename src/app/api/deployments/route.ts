import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import {
  DeploymentImmutableError,
  DeploymentPinViolationError,
  FileNotFoundError,
  FileValidationError,
} from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";
import { DeploymentTargetEnv } from "@/lib/files/types";

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateFileRequest(request);
    if (!auth.ok) return auth.response;

    const url = new URL(request.url);
    const projectId = url.searchParams.get("projectId") || undefined;
    const workspaceId = url.searchParams.get("workspaceId") || undefined;
    const targetEnv = (url.searchParams.get("targetEnv") as DeploymentTargetEnv) || undefined;
    const name = url.searchParams.get("name") || undefined;

    const service = getFileService(auth.companyId);
    const registry = service.getDeploymentRegistry();
    const deployments = registry
      ? registry.listDeployments({ projectId, workspaceId, targetEnv, name })
      : [];

    return NextResponse.json({ success: true, deployments }, { status: 200 });
  } catch (err) {
    return handleFileApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateFileRequest(request, {
      requireWrite: true,
      footprintKey: "deployments",
    });
    if (!auth.ok) return auth.response;

    const body = await request.json().catch(() => ({}));
    const service = getFileService(auth.companyId);
    const registry = service.getDeploymentRegistry();

    if (!registry) {
      throw new FileValidationError("Deployment registry is not initialized for this company");
    }

    // Rollback action
    if (body.action === "rollback") {
      const { deploymentId, targetDeploymentId } = body;
      if (!deploymentId || typeof deploymentId !== "string") {
        throw new FileValidationError("deploymentId is required for rollback");
      }

      // Ensure deployment exists and belongs to this tenant
      const existing = registry.getDeployment(deploymentId);
      if (!existing) {
        throw new FileNotFoundError(`Deployment "${deploymentId}" not found for this tenant`, {
          deploymentId,
          companyId: auth.companyId,
        });
      }

      const deployment = registry.rollbackDeployment(deploymentId, auth.actorId, {
        targetDeploymentId,
      });

      return NextResponse.json({ success: true, deployment }, { status: 201 });
    }

    // Create / Promote action
    const {
      projectId,
      workspaceId,
      name,
      targetEnv = "staging",
      sourceFileId,
      repoId,
      repoPath,
      pinnedBranch,
      pinnedCommitOid,
      pinnedContentSha256,
      pinnedVersion,
      metadata,
    } = body;

    if (!projectId || typeof projectId !== "string") {
      throw new FileValidationError("projectId is required for deployment");
    }
    if (!name || typeof name !== "string") {
      throw new FileValidationError("name is required for deployment");
    }

    if (!pinnedContentSha256 || !SHA256_HEX_PATTERN.test(pinnedContentSha256)) {
      throw new DeploymentPinViolationError(
        "Deployments must pin an immutable 64-character lowercase SHA-256 content digest",
        { pinnedContentSha256 }
      );
    }

    if (!Number.isInteger(pinnedVersion) || pinnedVersion < 1) {
      throw new DeploymentPinViolationError("Deployments must pin an integer pinnedVersion >= 1", {
        pinnedVersion,
      });
    }

    // If sourceFileId is given, verify that source file exists and its contentSha256 matches
    if (sourceFileId) {
      service.getFile(sourceFileId, auth.actorCtx);
      const versions = service.getVersionHistory(sourceFileId, auth.actorCtx);
      const targetVersion =
        versions.find((v) => v.version === pinnedVersion) ?? versions[0];
      if (targetVersion && targetVersion.contentSha256 !== pinnedContentSha256) {
        throw new DeploymentPinViolationError(
          `Pinned SHA-256 "${pinnedContentSha256}" does not match source file SHA-256 "${targetVersion.contentSha256}"`,
          {
            sourceFileId,
            expectedSha: targetVersion.contentSha256,
            actualSha: pinnedContentSha256,
          }
        );
      }
    }

    // Check Git pin immutability: Git-backed deployments must specify pinnedCommitOid
    if (repoId || pinnedBranch) {
      if (!pinnedCommitOid || !/^[0-9a-f]{40}$/i.test(pinnedCommitOid)) {
        throw new DeploymentImmutableError(
          "Git-backed deployments cannot pin to a mutable branch alone; explicit pinnedCommitOid is required",
          "ERR_DEPLOYMENT_PIN_VIOLATION",
          { repoId, pinnedBranch, pinnedCommitOid }
        );
      }
    }

    const deployment = registry.promoteDeployment({
      companyId: auth.companyId,
      workspaceId,
      projectId,
      name,
      targetEnv,
      sourceFileId,
      repoId,
      repoPath,
      pinnedBranch,
      pinnedCommitOid,
      pinnedContentSha256,
      pinnedVersion,
      promotedByActorId: auth.actorId,
      metadata,
    });

    return NextResponse.json({ success: true, deployment }, { status: 201 });
  } catch (err) {
    return handleFileApiError(err);
  }
}
