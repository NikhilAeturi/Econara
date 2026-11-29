import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import {
  DeploymentPinViolationError,
  FileNotFoundError,
  FileValidationError,
} from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";
import { DeploymentTargetEnv, SHA256_HEX_PATTERN } from "@/lib/files/types";
import { runtimeService } from "@/lib/runtime-service";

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
      requiredAction: "deployments:promote",
      footprintKey: "deployments",
    });
    if (!auth.ok) return auth.response;

    const body = await request.json().catch(() => ({}));
    const service = getFileService(auth.companyId);
    const registry = service.getDeploymentRegistry();
    const tenant = runtimeService.getRuntime(auth.companyId);

    if (!registry) {
      throw new FileValidationError("Deployment registry is not initialized for this company");
    }

    // Rollback action
    if (body.action === "rollback") {
      const { deploymentId, targetDeploymentId } = body;
      if (!deploymentId || typeof deploymentId !== "string") {
        throw new FileValidationError("deploymentId is required for rollback");
      }

      const existing = registry.getDeployment(deploymentId);
      if (!existing) {
        throw new FileNotFoundError(`Deployment "${deploymentId}" not found for this tenant`, {
          deploymentId,
          companyId: auth.companyId,
        });
      }

      if (targetDeploymentId !== undefined && typeof targetDeploymentId !== "string") {
        throw new FileValidationError("targetDeploymentId must be a deployment ID.");
      }
      const deployment = await registry.rollbackDeploymentVerified(deploymentId, auth.actorId, { targetDeploymentId }, {
        casProvider: service.getCasProvider(), gitProvider: service.getGitProvider(),
      });
      await tenant.ledger.whenDurable();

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
    const project = tenant.hierarchy.getProject(projectId);
    if (!project || (workspaceId !== undefined && workspaceId !== project.workspaceId)) {
      throw new FileNotFoundError("Deployment project not found in this scope.", { projectId, workspaceId });
    }

    if (typeof pinnedContentSha256 !== "string" || !SHA256_HEX_PATTERN.test(pinnedContentSha256)) {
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

    if (typeof sourceFileId !== "string" || !sourceFileId.trim()) {
      throw new DeploymentPinViolationError("Choose a stored file version to promote.");
    }
    const file = service.getFile(sourceFileId, auth.actorCtx);
    if (file.provider === "git_repo" && (typeof pinnedCommitOid !== "string" || !/^[0-9a-f]{40}$/.test(pinnedCommitOid))) {
      throw new DeploymentPinViolationError("Provide the exact Git commit for the requested source file version.");
    }

    const deployment = await service.promoteDeployment({
      companyId: auth.companyId,
      workspaceId: project.workspaceId,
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
    }, auth.actorCtx);
    await tenant.ledger.whenDurable();

    return NextResponse.json({ success: true, deployment }, { status: 201 });
  } catch (err) {
    return handleFileApiError(err);
  }
}
