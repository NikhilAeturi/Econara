import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { can, CoreError, requirePermission, resolveScope } from "@/lib/core/authority";
import { actorInScope } from "@/lib/core/delegations";
import { buildStatePath } from "@/lib/hierarchy/state-paths";
import type { HierarchyScope } from "@/lib/hierarchy/types";

const id = z.string().trim().min(1).max(128);
const name = z.string().trim().min(1).max(160);
const maxUploadBytes = 25 * 1024 * 1024;
const version = z.number().int().positive();
const fileRef = z.object({ fileId: id });
const actions = z.discriminatedUnion("action", [
  fileRef.extend({ action: z.literal("rename"), version, name }),
  fileRef.extend({ action: z.literal("copy"), name }),
  fileRef.extend({ action: z.literal("restore_version"), version, sourceVersion: version }),
  fileRef.extend({ action: z.literal("share"), actorId: id, expiresAt: z.iso.datetime() }),
  fileRef.extend({ action: z.literal("revoke_share"), grantId: id }),
  fileRef.extend({ action: z.literal("link_resource"), resourceId: id }),
  fileRef.extend({ action: z.literal("link_commitment"), contractId: id }),
  fileRef.extend({ action: z.literal("unlink"), linkId: id }),
  fileRef.extend({ action: z.literal("promote"), version, name, targetEnv: z.enum(["staging", "production"]) }),
  fileRef.extend({ action: z.literal("rollback"), current: id, target: id }),
]);
const folderMutation = z.object({ action: z.literal("create_folder"), name, parentFolderId: id.nullable() });
const fileMutation = z.object({ action: z.enum(["delete", "restore"]), fileId: id, version: z.number().int().min(1) });

async function fileScope(request: Request) {
  const query = requestScope(request);
  const { runtime, principal } = await authenticateRequest(request, query.companyId);
  const scope = resolveScope(runtime, query);
  requirePermission(runtime, principal, "files:read", scope);
  return {
    runtime, principal, scope, files: runtime.files,
    actor: { actorId: principal.actorId, companyId: runtime.companyId, enforceScopedRoles: true },
    params: new URL(request.url).searchParams,
  };
}

function isSameScope(left: HierarchyScope, right: HierarchyScope) {
  return left.companyId === right.companyId && buildStatePath(left) === buildStatePath(right);
}

function contractInScope(metadata: Record<string, unknown> | undefined, scope: HierarchyScope) {
  return metadata?.coreCommitment === true && metadata.companyId === scope.companyId &&
    metadata.workspaceId === scope.workspaceId && metadata.projectId === scope.projectId;
}

function boundedUpload(body: ReadableStream<Uint8Array>) {
  let received = 0;
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > maxUploadBytes) throw new CoreError("Uploads are limited to 25 MB.", 413);
      controller.enqueue(chunk);
    },
  }));
}

export async function GET(request: Request) {
  try {
    const { runtime, principal, scope, actor, params, files } = await fileScope(request);
    const fileId = params.get("download") ?? params.get("details");
    if (fileId) {
      const file = files.getFile(id.parse(fileId), actor);
      if (file.deletedAt || !isSameScope(file.scope, scope)) throw new CoreError("File not found in this scope.", 404);
      if (!params.has("download")) {
        const detail = files.getFileDetail(fileId, actor);
        const manageShares = can(runtime, principal, "files:share", scope);
        const resources = scope.level === "company" ? runtime.worldModel.listResources().map(({ id, name }) => ({ id, name })) :
          runtime.hierarchy.listScopedResources(scope).map(({ resourceId: id, resourceName: name }) => ({ id, name }));
        const contracts = runtime.contracts.listContracts().filter(item => contractInScope(item.metadata, scope))
          .map(item => ({ id: item.id, name: String(item.metadata?.title ?? item.id) }));
        return NextResponse.json({
          parentFolderId: file.parentFolderId,
          file: { id: file.id, name: file.name, version: file.version },
          members: manageShares ? runtime.identity.listActors().filter(member => member.actorId !== principal.actorId &&
            actorInScope(runtime, member.actorId, scope, "files:read")).map(({ actorId: id, name }) => ({ id, name })) : [],
          resources: manageShares ? resources : [], contracts: manageShares ? contracts : [],
          versions: detail.versions.map(({ version, createdAt, contentSha256 }) => ({ version, createdAt, contentSha256 })),
          shares: manageShares ? detail.shares.filter(item => !item.revokedAt).map(({ id, granteeActorId, expiresAt }) => ({ id, granteeActorId, expiresAt })) : [],
          links: detail.graphLinks.filter(({ link }) => (link.targetType === "ontology_resource" && resources.some(item => item.id === link.targetId)) ||
            (link.targetType === "commitment" && contracts.some(item => item.id === link.targetId)))
            .map(({ link, resolved }) => ({ id: link.id, targetId: link.targetId, name: resolved.label ?? link.targetId })),
          pins: scope.projectId ? detail.deploymentBindings.filter(item => item.projectId === scope.projectId && item.workspaceId === scope.workspaceId)
            .map(({ id, name, pinnedVersion, targetEnv, status }) => ({ id, name, pinnedVersion, targetEnv, status })) : [],
          canEdit: can(runtime, principal, "files:update", scope) || files.getAccessGuard()?.hasScopedWriteGrant(principal.actorId, file),
          canManage: manageShares, canCopy: can(runtime, principal, "files:copy", scope),
          canPin: !!scope.projectId && can(runtime, principal, "deployments:promote", scope),
        });
      }
      const requestedVersion = params.has("version") ? version.parse(Number(params.get("version"))) : undefined;
      const content = await files.openContentStream(fileId, { actor, version: requestedVersion });
      const encoded = encodeURIComponent(file.name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
      return new NextResponse(content.stream, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(content.contentLength),
          "Content-Disposition": `attachment; filename*=UTF-8''${encoded}`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
          "ETag": `"${content.contentSha256}"`,
        },
      });
    }
    const showTrash = params.get("trash") === "true";
    const canRestore = can(runtime, principal, "files:restore", scope);
    if (showTrash && !canRestore) throw new CoreError("This role cannot access deleted files.", 403);
    const folderId = id.nullable().parse(params.get("folder"));
    const folder = folderId ? files.getFolder(folderId, actor) : null;
    if (folder && (folder.deletedAt || !isSameScope(folder.scope, scope))) throw new CoreError("Folder not found in this scope.", 404);
    const folders = showTrash ? [] : files.listFolders({ scope, parentFolderId: folderId, actor })
      .filter((item) => isSameScope(item.scope, scope)).map(({ id, name }) => ({ id, name }));
    const listings = files.listFiles({ scope, folderId: showTrash ? undefined : folderId, includeDeleted: showTrash, actor })
      .filter((file) => isSameScope(file.scope, scope) && Boolean(file.deletedAt) === showTrash)
      .map(({ id, name, sizeBytes, version, updatedAt }) => ({ id, name, sizeBytes, version, updatedAt }));
    return NextResponse.json({
      fileList: listings, folders,
      folder: folder && { id: folder.id, name: folder.name, parentFolderId: folder.parentFolderId },
      canUpload: can(runtime, principal, "files:create", scope),
      canDelete: can(runtime, principal, "files:delete", scope), canRestore,
    });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { runtime, principal, scope, actor, params, files } = await fileScope(request);
    const requireFolder = (folderId: string | null) => {
      if (!folderId) return;
      const folder = files.getFolder(folderId, actor);
      if (folder.deletedAt || !isSameScope(folder.scope, scope)) throw new CoreError("Folder not found in this scope.", 404);
    };
    const createdByActorType = principal.category === "human" ? "human" : "agent";
    if (request.headers.get("content-type") === "application/octet-stream") {
      if (params.has("replace")) {
        const file = files.getFile(id.parse(params.get("replace")), actor);
        if (!isSameScope(file.scope, scope) || file.deletedAt) throw new CoreError("File not found in this scope.", 404);
        if (!request.body) throw new CoreError("Choose a replacement file.", 400);
        await files.updateFile(file.id, { content: boundedUpload(request.body), expectedVersion: version.parse(Number(params.get("version"))),
          actorId: principal.actorId, actorType: createdByActorType, actor });
        await runtime.ledger.whenDurable();
        return NextResponse.json({ id: file.id });
      }
      requirePermission(runtime, principal, "files:create", scope);
      const filename = name.parse(params.get("name"));
      const parentFolderId = id.nullable().parse(params.get("folder"));
      requireFolder(parentFolderId);
      if (Number(request.headers.get("content-length")) > maxUploadBytes) throw new CoreError("Uploads are limited to 25 MB.", 413);
      if (!request.body) throw new CoreError("Select a file to upload.", 400);
      const file = await files.createFile({
        scope, name: filename, parentFolderId, ownerActorId: principal.actorId, actor,
        createdByActorType, content: boundedUpload(request.body),
      });
      await runtime.ledger.whenDurable();
      return NextResponse.json({ id: file.id }, { status: 201 });
    }
    const body = z.union([folderMutation, fileMutation, actions]).parse(await request.json());
    if (body.action === "create_folder") {
      requirePermission(runtime, principal, "files:create", scope);
      requireFolder(body.parentFolderId);
      const folder = await files.createFolder({
        scope, name: body.name, parentFolderId: body.parentFolderId,
        ownerActorId: principal.actorId, actor, createdByActorType,
      });
      await runtime.ledger.whenDurable();
      return NextResponse.json({ id: folder.id }, { status: 201 });
    }

    const file = files.getFile(body.fileId, actor);
    if (!isSameScope(file.scope, scope)) throw new CoreError("File not found in this scope.", 404);
    const actorId = principal.actorId;
    if (file.deletedAt && body.action !== "restore") throw new CoreError("Restore this file first.", 409);
    switch (body.action) {
      case "rename":
        await files.updateFile(file.id, { actor, actorId, name: body.name, expectedVersion: body.version });
        break;
      case "copy":
        await files.copyFile(file.id, { actor, actorId, newName: body.name, targetScope: scope, targetFolderId: file.parentFolderId });
        break;
      case "restore_version": {
        const content = await files.openContentStream(file.id, { actor, version: body.sourceVersion });
        await files.updateFile(file.id, { actor, actorId, content: content.stream, expectedVersion: body.version,
          message: `Restored version ${body.sourceVersion}` });
        break;
      }
      case "share":
        requirePermission(runtime, principal, "files:share", scope);
        if (body.actorId === actorId || !actorInScope(runtime, body.actorId, scope, "files:read") || Date.parse(body.expiresAt) <= Date.now()) throw new CoreError("Choose a company member and a future expiration.", 400);
        files.shareFile({ actor, fileId: file.id, grantedByActorId: actorId, granteeActorId: body.actorId, expiresAt: body.expiresAt, permissions: ["write"] });
        break;
      case "revoke_share":
        requirePermission(runtime, principal, "files:share", scope);
        if (!files.listSharesForFile(file.id, actor).some(grant => grant.id === body.grantId)) throw new CoreError("Grant not found.", 404);
        files.revokeShare(body.grantId, actorId, { actor });
        break;
      case "link_commitment":
        if (!contractInScope(runtime.contracts.getContract(body.contractId)?.metadata, scope)) throw new CoreError("Commitment not found in this scope.", 404);
        files.attachGraphLink({ fileId: file.id, createdByActorId: actorId, targetType: "commitment", targetId: body.contractId, relation: "EVIDENCES_COMMITMENT" }, { verifyTarget: true, actor });
        break;
      case "link_resource":
        if (!runtime.hierarchy.getScopedResource(scope, body.resourceId)) throw new CoreError("Resource not found in this scope.", 404);
        files.attachGraphLink({ fileId: file.id, createdByActorId: actorId, targetType: "ontology_resource", targetId: body.resourceId, relation: "REFERENCES" }, { verifyTarget: true, actor });
        break;
      case "unlink":
        if (!files.getGraphLinks(file.id, actor).some(({ link }) => link.id === body.linkId)) throw new CoreError("Link not found.", 404);
        files.detachGraphLink(body.linkId, actorId, { actor });
        break;
      case "promote":
        if (!scope.projectId) throw new CoreError("Select a project for this snapshot.", 400);
        await files.promoteDeployment({ companyId: scope.companyId, workspaceId: scope.workspaceId, projectId: scope.projectId,
          name: body.name, targetEnv: body.targetEnv, sourceFileId: file.id, pinnedVersion: body.version, promotedByActorId: actorId }, actor);
        break;
      case "rollback": {
        requirePermission(runtime, principal, "deployments:promote", scope);
        const registry = files.getDeploymentRegistry();
        if (!scope.projectId || !registry || ![body.current, body.target].every(key => {
          const pin = registry.getDeployment(key);
          return pin?.sourceFileId === file.id && pin.projectId === scope.projectId && pin.workspaceId === scope.workspaceId;
        })) throw new CoreError("Snapshot not found in this project.", 404);
        if (registry.getDeployment(body.current)?.status !== "active" || body.current === body.target)
          throw new CoreError("Choose the active snapshot and a different historical version.", 409);
        await registry.rollbackDeploymentVerified(body.current, actorId, { targetDeploymentId: body.target }, {
          casProvider: files.getCasProvider(), gitProvider: files.getGitProvider(),
        });
        break;
      }
      default: {
        const options = { actor, expectedVersion: body.version };
        if (body.action === "delete") files.deleteFile(file.id, principal.actorId, options);
        else files.restoreFile(file.id, principal.actorId, options);
      }
    }
    await Promise.all([files.flush(), runtime.ledger.whenDurable()]);
    return NextResponse.json({ success: true });
  } catch (error) {
    return coreFailure(error);
  }
}
