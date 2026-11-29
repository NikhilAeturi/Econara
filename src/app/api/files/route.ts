import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import { FileConflictError, FileNotFoundError, FileValidationError } from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";
import {
  FileCategory,
  FileCategorySchema,
  FilePermission,
  GraphRelationType,
  GraphTargetType,
  HierarchyScope,
  OrgViewFilter,
  StorageProviderKind,
  StorageProviderKindSchema,
} from "@/lib/files/types";
import { runtimeService } from "@/lib/runtime-service";

const VALID_VIEWS = new Set<string>([
  "all",
  "workspaces_tree",
  "generated_outputs",
  "shared_with_me",
  "trash",
]);

const PLANNED_PROVIDERS = new Set<string>([
  "s3_compatible",
  "gcs",
  "azure_blob",
  "external_git",
]);

const runtimeProvenanceFields = ["provenance", "generatedByCapability", "generatedByDeploymentId"];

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

function assertValidGitParams(params: {
  repoPath?: string;
  branch?: string;
  repoId?: string;
  commitMessage?: string;
}): void {
  if (params.repoPath !== undefined) {
    if (
      params.repoPath.includes(".git") ||
      params.repoPath.includes("..") ||
      params.repoPath.startsWith("/")
    ) {
      throw new FileValidationError(`Illegal repoPath: "${params.repoPath}"`);
    }
  }
  if (params.branch !== undefined) {
    const b = params.branch.trim();
    if (
      !b ||
      b === "HEAD" ||
      b.startsWith("refs/") ||
      b.includes("..") ||
      /\s/.test(b) ||
      b.startsWith("-") ||
      b.endsWith(".lock")
    ) {
      throw new FileValidationError(`Illegal Git branch name: "${params.branch}"`);
    }
  }
  if (params.repoId !== undefined) {
    const r = params.repoId.trim();
    if (!r || r.includes("..") || r.startsWith(".") || r.includes("/") || r.includes("\\")) {
      throw new FileValidationError(`Illegal repoId: "${params.repoId}"`);
    }
  }
  if (params.commitMessage !== undefined && !params.commitMessage.trim()) {
    throw new FileValidationError("Git commitMessage cannot be empty or whitespace only");
  }
}

function validateAndResolveScope(
  levelRaw: string | null | undefined,
  workspaceIdRaw: string | null | undefined,
  projectIdRaw: string | null | undefined,
  companyId: string
): HierarchyScope {
  const level = (levelRaw || "company").trim() as HierarchyScope["level"];
  if (level !== "company" && level !== "workspace" && level !== "project") {
    throw new FileValidationError(`Invalid scope level: "${levelRaw}"`);
  }

  const workspaceId = workspaceIdRaw?.trim() || undefined;
  const projectId = projectIdRaw?.trim() || undefined;

  if (level === "project") {
    if (!workspaceId || !projectId) {
      throw new FileValidationError("workspaceId and projectId are required for project scope");
    }
    return { level: "project", companyId, workspaceId, projectId };
  }

  if (level === "workspace") {
    if (!workspaceId) {
      throw new FileValidationError("workspaceId is required for workspace scope");
    }
    return { level: "workspace", companyId, workspaceId };
  }

  return { level: "company", companyId };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateFileRequest(request, { requiredAction: "files:read" });
    if (!auth.ok) {
      return auth.response;
    }

    const { searchParams } = new URL(request.url);
    const companyId = auth.companyId;
    const service = getFileService(companyId);

    // If specific file detail requested via ?fileId=
    const fileId = searchParams.get("fileId");
    if (fileId) {
      const file = service.getFile(fileId, auth.actorCtx);
      const versions = service.getVersionHistory(fileId, auth.actorCtx);
      const graphLinks = service.getGraphLinks(fileId, auth.actorCtx);
      const shares = service.listSharesForFile(fileId, auth.actorCtx);
      const audits = service.listAudits(fileId, auth.actorCtx);
      const linkedDeploymentIds = new Set(
        graphLinks
          .filter((g) => g.link.targetType === "deployment")
          .map((g) => g.link.targetId)
      );
      const deploymentBindings = service
        .listDeployments(undefined, auth.actorCtx)
        .filter((d) => d.sourceFileId === fileId || linkedDeploymentIds.has(d.id));
      return NextResponse.json({
        success: true,
        file,
        versions,
        graphLinks,
        shares,
        audits,
        deploymentBindings,
      });
    }

    // Validate view
    const viewRaw = searchParams.get("view");
    if (viewRaw && !VALID_VIEWS.has(viewRaw)) {
      throw new FileValidationError(`Invalid organizational view filter: "${viewRaw}"`);
    }
    const view = (viewRaw || "all") as OrgViewFilter;

    // Validate category if supplied
    const categoryRaw = searchParams.get("category");
    if (categoryRaw) {
      const catParsed = FileCategorySchema.safeParse(categoryRaw);
      if (!catParsed.success) {
        throw new FileValidationError(`Invalid category filter: "${categoryRaw}"`);
      }
    }
    const category = (categoryRaw || undefined) as FileCategory | undefined;

    // Validate provider if supplied
    const providerRaw = searchParams.get("provider");
    if (providerRaw) {
      const provParsed = StorageProviderKindSchema.safeParse(providerRaw);
      if (!provParsed.success) {
        throw new FileValidationError(`Invalid provider filter: "${providerRaw}"`);
      }
    }
    const provider = (providerRaw || undefined) as StorageProviderKind | undefined;

    // Validate scope
    const levelParam = searchParams.get("level") || searchParams.get("scope");
    const workspaceIdParam = searchParams.get("workspaceId");
    const projectIdParam = searchParams.get("projectId");
    const scope = validateAndResolveScope(levelParam, workspaceIdParam, projectIdParam, companyId);

    const folderIdParam = searchParams.get("folderId");
    const folderId = folderIdParam === null || folderIdParam === "" ? null : folderIdParam;
    const search = searchParams.get("q") || searchParams.get("search") || undefined;
    const actorId = searchParams.get("actorId") || auth.actorId;
    const includeDeleted = searchParams.get("includeDeleted") === "true";

    const files = service.listFiles({
      companyId,
      scope,
      view,
      folderId,
      category,
      search,
      actorId,
      actor: auth.actorCtx,
      includeDeleted,
      includeNestedFolders: view !== "all" || Boolean(search) || includeDeleted,
    });

    const filteredFiles = provider ? files.filter((f) => f.provider === provider) : files;

    const folders =
      view === "all" && !search
        ? service.listFolders({
            companyId,
            scope,
            parentFolderId: folderId,
            actor: auth.actorCtx,
          })
        : [];

    const allFolders = service.listFolders({ companyId, scope, actor: auth.actorCtx });
    const stats = service.getStats(scope, auth.actorCtx);
    const storageSources = service.listStorageSources(auth.actorCtx);
    const providerDescriptors = service.listProviderDescriptors();
    const deployments = service.listDeployments(scope.projectId, auth.actorCtx);

    // Runtime graph targets
    const tenantRuntime = runtimeService.getRuntime(companyId);
    const availableGraphTargets = {
      capabilities: tenantRuntime.capabilities.listCapabilities().map((c) => ({
        id: c.name,
        label: c.name,
      })),
      resources: tenantRuntime.worldModel.listResources().map((r) => ({
        id: r.id,
        label: `${r.name} (${r.unit})`,
      })),
      resourceTypes: tenantRuntime.ontology.listResourceTypes().map((rt) => ({
        id: rt.type,
        label: rt.name,
      })),
      units: tenantRuntime.ontology.listUnits().map((u) => ({
        id: u.symbol,
        label: `${u.symbol} (${u.name})`,
      })),
      byocModules: tenantRuntime.byoc.listModules().map((m) => ({
        id: m.id,
        label: m.name,
      })),
      deployments: deployments.map((d) => ({
        id: d.id,
        label: `${d.name} (${d.targetEnv})`,
      })),
    };

    return NextResponse.json({
      success: true,
      files: filteredFiles,
      folders,
      allFolders,
      total: filteredFiles.length,
      scope,
      view,
      stats,
      storageSources,
      providerDescriptors,
      deployments,
      availableGraphTargets,
    });
  } catch (err) {
    return handleFileApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get("content-type") || "";

    // ── 1. Multipart Form Upload ──
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      if (runtimeProvenanceFields.some((field) => formData.has(field))) {
        throw new FileValidationError("The runtime records file provenance.");
      }
      const uploadedFile = formData.get("file");
      if (!(uploadedFile instanceof File)) {
        throw new FileValidationError("Multipart upload requires a 'file' field");
      }

      const rawName = String(formData.get("name") || uploadedFile.name);
      assertValidNodeName(rawName);

      const levelRaw = (formData.get("level") || formData.get("scopeLevel") || "company") as string;
      const workspaceIdRaw = formData.get("workspaceId") ? String(formData.get("workspaceId")) : undefined;
      const projectIdRaw = formData.get("projectId") ? String(formData.get("projectId")) : undefined;
      const parentFolderIdRaw = formData.get("parentFolderId");
      const parentFolderId =
        parentFolderIdRaw && String(parentFolderIdRaw).trim() ? String(parentFolderIdRaw).trim() : null;

      const provider = ((formData.get("provider") as string) || "managed_cas_local") as StorageProviderKind;
      if (PLANNED_PROVIDERS.has(provider)) {
        return NextResponse.json(
          {
            success: false,
            error: `Storage provider "${provider}" is planned and not implemented for data-plane writes`,
            code: "ERR_EXTERNAL_SOURCE_NOT_IMPLEMENTED",
          },
          { status: 501 }
        );
      }

      const footprintKey = `files/${workspaceIdRaw ? workspaceIdRaw + "/" : ""}${projectIdRaw ? projectIdRaw + "/" : ""}${rawName}`;
      const auth = await authenticateFileRequest(request, {
        requiredAction: "files:write",
        requireWrite: true,
        footprintKey,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const companyId = auth.companyId;
      const scope = validateAndResolveScope(levelRaw, workspaceIdRaw, projectIdRaw, companyId);
      const service = getFileService(companyId);

      if (parentFolderId) {
        try {
          service.getFolder(parentFolderId, auth.actorCtx);
        } catch {
          throw new FileNotFoundError(`Parent folder "${parentFolderId}" not found`, {
            parentFolderId,
          });
        }
      }

      const arrayBuffer = await uploadedFile.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const actualSha = createHash("sha256").update(buffer).digest("hex");

      const expectedShaRaw = formData.get("expectedSha256");
      if (expectedShaRaw && typeof expectedShaRaw === "string" && expectedShaRaw.trim()) {
        const expectedSha = expectedShaRaw.trim().toLowerCase();
        if (actualSha !== expectedSha) {
          return NextResponse.json(
            {
              success: false,
              error: `SHA-256 checksum mismatch: expected ${expectedSha}, got ${actualSha}`,
              code: "ERR_FILE_INTEGRITY",
            },
            { status: 422 }
          );
        }
      }

      const category = formData.get("category")
        ? (String(formData.get("category")) as FileCategory)
        : undefined;
      const isGeneratedOutput = formData.get("isGeneratedOutput") === "true";
      const repoId = formData.get("repoId") ? String(formData.get("repoId")) : undefined;
      const branch = formData.get("branch") ? String(formData.get("branch")) : undefined;
      const repoPath = formData.get("repoPath") ? String(formData.get("repoPath")) : undefined;
      const commitMessage = formData.get("commitMessage") ? String(formData.get("commitMessage")) : undefined;

      if (provider === "git_repo") {
        assertValidGitParams({ repoPath, branch, repoId, commitMessage });
      }

      const createdByActorType =
        auth.actor?.category === "agent"
          ? "agent"
          : auth.actor?.category === "system"
            ? "system"
            : "human";

      const created = await service.createFile({
        companyId,
        scope,
        parentFolderId,
        name: rawName,
        category,
        mimeType: uploadedFile.type || undefined,
        content: buffer,
        ownerActorId: auth.actorId,
        createdByActorType,
        actor: auth.actorCtx,
        provider,
        repoId,
        branch,
        repoPath,
        commitMessage,
        isGeneratedOutput,
      });

      return NextResponse.json(
        {
          success: true,
          file: created,
          version: {
            version: created.version,
            contentSha256: actualSha,
            commitOid: created.providerRef.commitOid,
          },
        },
        { status: 201 }
      );
    }

    // ── 2. JSON Body Handling ──
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, error: "Malformed or invalid JSON body", code: "ERR_FILE_VALIDATION" },
        { status: 400 }
      );
    }

    const action = body?.action;

    // Check if this is an actionless creation or action === "upload"
    const isCreation = !action || action === "upload";

    if (isCreation) {
      const name = body?.name;
      assertValidNodeName(name);
      if (runtimeProvenanceFields.some((field) => Object.hasOwn(body, field))) {
        throw new FileValidationError("The runtime records file provenance.");
      }
      if (body.isGeneratedOutput !== undefined && typeof body.isGeneratedOutput !== "boolean") {
        throw new FileValidationError("isGeneratedOutput must be a boolean.");
      }

      const levelRaw = body?.level || body?.scope?.level || "company";
      const workspaceIdRaw = body?.workspaceId || body?.scope?.workspaceId;
      const projectIdRaw = body?.projectId || body?.scope?.projectId;

      const provider = (body?.provider || "managed_cas_local") as StorageProviderKind;
      if (PLANNED_PROVIDERS.has(provider)) {
        return NextResponse.json(
          {
            success: false,
            error: `Storage provider "${provider}" is planned and not implemented for data-plane writes`,
            code: "ERR_EXTERNAL_SOURCE_NOT_IMPLEMENTED",
          },
          { status: 501 }
        );
      }

      if (provider === "git_repo") {
        assertValidGitParams({
          repoPath: body.repoPath,
          branch: body.branch,
          repoId: body.repoId,
          commitMessage: body.commitMessage,
        });
      }

      const footprintKey = `files/${workspaceIdRaw ? workspaceIdRaw + "/" : ""}${projectIdRaw ? projectIdRaw + "/" : ""}${name}`;
      const auth = await authenticateFileRequest(request, {
        requiredAction: "files:write",
        requireWrite: true,
        footprintKey,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const companyId = auth.companyId;
      const scope = validateAndResolveScope(levelRaw, workspaceIdRaw, projectIdRaw, companyId);
      const service = getFileService(companyId);

      const parentFolderId = body.parentFolderId ?? null;
      if (parentFolderId) {
        try {
          service.getFolder(parentFolderId, auth.actorCtx);
        } catch {
          throw new FileNotFoundError(`Parent folder "${parentFolderId}" not found`, {
            parentFolderId,
          });
        }
      }

      let contentBuf: Buffer;
      if (typeof body.contentBase64 === "string") {
        contentBuf = Buffer.from(body.contentBase64, "base64");
        const canonical = contentBuf.toString("base64");
        if (body.contentBase64 !== canonical && body.contentBase64 !== canonical.replace(/=+$/, "")) {
          throw new FileValidationError("contentBase64 must contain valid Base64 data.");
        }
      } else if (typeof body.content === "string") {
        contentBuf = Buffer.from(body.content, "utf8");
      } else if (typeof body.contentText === "string") {
        contentBuf = Buffer.from(body.contentText, "utf8");
      } else if (Buffer.isBuffer(body.content) || body.content instanceof Uint8Array) {
        contentBuf = Buffer.from(body.content);
      } else {
        throw new FileValidationError("Provide file contents. Use an empty string to create an empty file.");
      }

      const contentSha = createHash("sha256").update(contentBuf).digest("hex");

      const createdByActorType =
        auth.actor?.category === "agent"
          ? "agent"
          : auth.actor?.category === "system"
            ? "system"
            : "human";

      const created = await service.createFile({
        companyId,
        scope,
        parentFolderId,
        name,
        category: body.category,
        mimeType: body.mimeType,
        content: contentBuf,
        expectedSha256: body.expectedSha256,
        ownerActorId: auth.actorId,
        createdByActorType,
        actor: auth.actorCtx,
        provider,
        sourceId: body.sourceId,
        repoId: body.repoId,
        branch: body.branch,
        repoPath: body.repoPath,
        commitMessage: body.commitMessage,
        isGeneratedOutput: body.isGeneratedOutput,
      });

      return NextResponse.json(
        {
          success: true,
          file: created,
          version: {
            version: created.version,
            contentSha256: contentSha,
            commitOid: created.providerRef.commitOid,
          },
        },
        { status: 201 }
      );
    }

    // ── Dispatch Named Actions (from older client components) ──
    const auth = await authenticateFileRequest(request, {
      requiredAction: "files:write",
      requireWrite: true,
    });
    if (!auth.ok) {
      return auth.response;
    }
    const companyId = auth.companyId;
    const service = getFileService(companyId);

    switch (action) {
      case "create_folder": {
        const scope = validateAndResolveScope(
          body.scope?.level,
          body.scope?.workspaceId,
          body.scope?.projectId,
          companyId
        );
        const folder = await service.createFolder({
          companyId,
          scope,
          parentFolderId: body.parentFolderId ?? null,
          name: body.name,
          ownerActorId: auth.actorId,
          actor: auth.actorCtx,
        });
        return NextResponse.json({ success: true, folder }, { status: 201 });
      }

      case "rename": {
        if (!body.fileId) throw new FileValidationError("fileId is required for rename");
        const updated = await service.updateFile(body.fileId, {
          companyId,
          name: body.name,
          actorId: auth.actorId,
          actor: auth.actorCtx,
        });
        return NextResponse.json({ success: true, file: updated });
      }

      case "move": {
        if (!body.fileId) throw new FileValidationError("fileId is required for move");
        const moved = await service.moveFile(body.fileId, body.targetFolderId ?? null, auth.actorId, {
          actor: auth.actorCtx,
        });
        return NextResponse.json({ success: true, file: moved });
      }

      case "copy": {
        if (!body.fileId) throw new FileValidationError("fileId is required for copy");
        const copied = await service.copyFile(body.fileId, {
          targetFolderId: body.targetFolderId ?? null,
          actorId: auth.actorId,
          newName: body.name,
          actor: auth.actorCtx,
        });
        return NextResponse.json({ success: true, file: copied }, { status: 201 });
      }

      case "update_category": {
        if (!body.fileId || !body.category) throw new FileValidationError("fileId and category are required");
        const updated = await service.updateFile(body.fileId, {
          companyId,
          category: body.category as FileCategory,
          actorId: auth.actorId,
          actor: auth.actorCtx,
        });
        return NextResponse.json({ success: true, file: updated });
      }

      case "update_content": {
        if (!body.fileId) throw new FileValidationError("fileId is required for update_content");
        const contentBuf =
          typeof body.contentBase64 === "string"
            ? Buffer.from(body.contentBase64, "base64")
            : Buffer.from(String(body.contentText ?? body.content ?? ""), "utf8");
        const updated = await service.updateFile(body.fileId, {
          companyId,
          content: contentBuf,
          actorId: auth.actorId,
          actor: auth.actorCtx,
          message: body.message,
          expectedVersion: body.expectedVersion,
        });
        return NextResponse.json({ success: true, file: updated });
      }

      case "delete": {
        if (!body.fileId) throw new FileValidationError("fileId is required for delete");
        const deleted = service.deleteFile(body.fileId, auth.actorId, { actor: auth.actorCtx });
        return NextResponse.json({ success: true, file: deleted });
      }

      case "restore": {
        if (!body.fileId) throw new FileValidationError("fileId is required for restore");
        const restored = service.restoreFile(body.fileId, auth.actorId, { actor: auth.actorCtx });
        return NextResponse.json({ success: true, file: restored });
      }

      case "share": {
        if (!body.fileId) throw new FileValidationError("fileId is required for share");
        const grant = service.shareFile({
          companyId,
          fileId: body.fileId,
          granteeActorId: body.granteeActorId,
          granteeRoleId: body.granteeRoleId,
          targetWorkspaceId: body.targetWorkspaceId,
          targetProjectId: body.targetProjectId,
          permissions: (body.permissions || ["read"]) as FilePermission[],
          grantedByActorId: auth.actorId,
          actor: auth.actorCtx,
          expiresAt: body.expiresAt,
        });
        return NextResponse.json({ success: true, grant }, { status: 201 });
      }

      case "revoke_share": {
        if (!body.grantId) throw new FileValidationError("grantId is required for revoke_share");
        const grant = service.revokeShare(body.grantId, auth.actorId, { actor: auth.actorCtx });
        return NextResponse.json({ success: true, grant });
      }

      case "attach_graph_link": {
        if (!body.fileId || !body.targetType || !body.targetId || !body.relation) {
          throw new FileValidationError("fileId, targetType, targetId, and relation are required");
        }
        const link = service.attachGraphLink(
          {
            companyId,
            fileId: body.fileId,
            targetType: body.targetType as GraphTargetType,
            targetId: body.targetId,
            relation: body.relation as GraphRelationType,
            createdByActorId: auth.actorId,
            metadata: body.metadata,
          },
          { verifyTarget: body.verifyTarget !== false, actor: auth.actorCtx }
        );
        return NextResponse.json({ success: true, link }, { status: 201 });
      }

      case "detach_graph_link": {
        if (!body.linkId) throw new FileValidationError("linkId is required for detach_graph_link");
        const detached = service.detachGraphLink(body.linkId, auth.actorId, { actor: auth.actorCtx });
        return NextResponse.json({ success: true, detached });
      }

      default:
        throw new FileValidationError(`Unknown file action: "${String(action)}"`, { action });
    }
  } catch (err) {
    return handleFileApiError(err);
  }
}
