import { createHash } from "node:crypto";
import { z } from "zod";
import { hashCanonical } from "../crypto/hasher";
import type { Actor, CapabilityContract, FiveWOneHWhich } from "../kernel/types";
import type { CapabilityExecutionContext } from "../kernel/capability-sdk";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import type { UnifiedFileService } from "./file-service";
import type { FileAccessActorContext, FileAction } from "./permissions";
import {
  DeploymentTargetEnvSchema,
  FileCategorySchema,
  FilePermissionSchema,
  GraphRelationTypeSchema,
  GraphTargetTypeSchema,
  HierarchyScopeSchema,
  StorageProviderKindSchema,
} from "./types";

const WRITE_ROLES = [
  "*",
  "admin",
  "role:admin",
  "role:executive:board_member",
  "role:developer",
  "role:compute:devops_architect",
  "role:finance:treasury_director",
  "role:finance:settlement_agent",
  "role:logistics:dispatcher",
  "role:transport:dispatch_director",
  "role:enterprise:operator",
  "role:sales",
  "role:trader",
  "role:maritime:line_operator",
  "role:compute:cluster_scheduler",
  "role:system:telematics_daemon",
  "developer",
  "collaborator",
  "agent",
  "system",
];

const READ_ROLES = [
  ...WRITE_ROLES,
  "role:logistics:viewer",
  "role:audit:internal_auditor",
  "role:transport:compliance_officer",
  "viewer",
];

const DEPLOY_PROMOTE_ROLES = [
  "*",
  "admin",
  "role:admin",
  "role:executive:board_member",
  "role:developer",
  "role:compute:devops_architect",
];

export const FILE_CAPABILITY_NAMES = [
  "files:create",
  "files:read",
  "files:update",
  "files:rename",
  "files:move",
  "files:copy",
  "files:delete",
  "files:restore",
  "files:share",
  "files:revoke_share",
  "files:link_graph",
  "deployments:promote",
] as const;

export type FileCapabilityName = (typeof FILE_CAPABILITY_NAMES)[number];

function buildActorCtx(
  ctx: Pick<CapabilityExecutionContext, "actor" | "companyId">,
  capbacToken?: unknown,
  tokenChain?: unknown
): FileAccessActorContext {
  return {
    actorId: ctx.actor.id,
    companyId: ctx.companyId,
    capbacToken: capbacToken as FileAccessActorContext["capbacToken"],
    tokenChain: Array.isArray(tokenChain)
      ? (tokenChain as FileAccessActorContext["tokenChain"])
      : undefined,
  };
}

function attachFootprintMetadata<TInput, TOutput>(
  contract: CapabilityContract<TInput, TOutput>,
  footprintFn: (input: TInput) => { readKeys: string[]; writeKeys: string[] }
): CapabilityContract<TInput, TOutput> {
  if (contract.fiveWOneH?.which) {
    (contract.fiveWOneH.which as Record<string, unknown>).footprint = footprintFn;
  }
  (contract as unknown as Record<string, unknown>).stateFootprint = footprintFn;
  return contract;
}

function makeContract<TInput, TOutput>(params: {
  name: FileCapabilityName;
  description: string;
  requiredRoles: string[];
  minTrustLevel: "low" | "supervised" | "medium" | "high" | "autonomous";
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
  businessJustification: string;
  commitmentCategory: string;
  companyId: string;
  targetResourceTypes: string[];
  footprint: (input: TInput) => { readKeys: string[]; writeKeys: string[] };
  authorizeCapBAC?: (
    input: TInput,
    actor: Actor
  ) => Promise<{ allowed: boolean; reason?: string }> | { allowed: boolean; reason?: string };
  execute: (input: TInput, ctx: CapabilityExecutionContext) => Promise<TOutput>;
  verify: (output: TOutput, ctx: CapabilityExecutionContext) => Promise<boolean> | boolean;
}): CapabilityContract<TInput, TOutput> {
  const fiveWOneH: FiveWOneHWhich<TInput, TOutput> = {
    who: {
      requiredRoles: params.requiredRoles,
      allowedActorTypes: ["human", "agent", "system"],
      minTrustLevel: params.minTrustLevel,
    },
    what: {
      name: params.name,
      description: params.description,
      inputSchema: params.inputSchema,
      outputSchema: params.outputSchema,
    },
    when: {
      timeoutMs: 30_000,
    },
    where: {
      companyId: params.companyId,
      environment: "internal",
    },
    why: {
      businessJustification: params.businessJustification,
      commitmentCategory: params.commitmentCategory,
    },
    how: {
      preconditions: [
        {
          name: "company_tenant_match",
          check: (inp: any, actor) => {
            if (actor.companyId && actor.companyId !== params.companyId) return false;
            if (inp?.scope?.companyId && inp.scope.companyId !== params.companyId) return false;
            return true;
          },
        },
      ],
      execute: (inp, ctx) => params.execute(inp, ctx as CapabilityExecutionContext),
      verify: (out, ctx) => params.verify(out, ctx as CapabilityExecutionContext),
    },
    which: {
      version: "1.0.0",
      targetResourceTypes: params.targetResourceTypes,
    },
  };

  const contract: CapabilityContract<TInput, TOutput> = {
    name: params.name,
    version: "1.0.0",
    description: params.description,
    schema: params.inputSchema,
    trustLevel: params.minTrustLevel,
    preconditions: fiveWOneH.how.preconditions,
    policy: {
      whoMayRequest: {
        requiredRoles: params.requiredRoles,
      },
    },
    execute: (inp, ctx) => params.execute(inp, ctx as CapabilityExecutionContext),
    verify: (out, ctx) => params.verify(out, ctx as CapabilityExecutionContext),
    fiveWOneH,
  };

  if (params.authorizeCapBAC) {
    (contract as unknown as Record<string, unknown>).authorizeCapBAC = params.authorizeCapBAC;
  }

  return attachFootprintMetadata(contract, params.footprint);
}

export function createFileCapabilityContracts(
  companyId: string,
  resolveService: () => UnifiedFileService
): CapabilityContract[] {
  const capbacField = z.union([z.string(), z.record(z.string(), z.unknown())]).optional();
  const tokenChainField = z.array(z.union([z.string(), z.record(z.string(), z.unknown())])).optional();
  const makeCapBACAuthorizer =
    (action: FileAction) =>
    (inp: any, actor: Actor): { allowed: boolean; reason?: string } => {
      const svc = resolveService();
      return svc.authorizeCapabilityRequest(
        action,
        inp ?? {},
        buildActorCtx({ actor, companyId }, inp?.capbacToken, inp?.tokenChain)
      );
    };

  const createSchema = z.object({
    scope: HierarchyScopeSchema,
    parentFolderId: z.string().nullable().optional(),
    name: z.string().min(1),
    category: FileCategorySchema.optional(),
    mimeType: z.string().optional(),
    content: z.union([z.string(), z.instanceof(Buffer), z.instanceof(Uint8Array)]),
    expectedSha256: z.string().optional(),
    provider: StorageProviderKindSchema.optional(),
    sourceId: z.string().optional(),
    repoId: z.string().optional(),
    branch: z.string().optional(),
    repoPath: z.string().optional(),
    commitMessage: z.string().optional(),
    isGeneratedOutput: z.boolean().optional(),
    generatedByDeploymentId: z.string().optional(),
    generatedByCapability: z.string().optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const readSchema = z.object({
    fileId: z.string().min(1),
    includeContent: z.boolean().optional(),
    version: z.number().int().positive().optional(),
    commitOid: z.string().optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const updateSchema = z.object({
    fileId: z.string().min(1),
    content: z.union([z.string(), z.instanceof(Buffer), z.instanceof(Uint8Array)]).optional(),
    expectedSha256: z.string().optional(),
    mimeType: z.string().optional(),
    category: FileCategorySchema.optional(),
    message: z.string().optional(),
    commitMessage: z.string().optional(),
    branch: z.string().optional(),
    expectedVersion: z.number().int().positive().optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const renameSchema = z.object({
    fileId: z.string().min(1),
    name: z.string().min(1),
    expectedVersion: z.number().int().positive().optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const moveSchema = z.object({
    fileId: z.string().min(1),
    targetFolderId: z.string().nullable(),
    targetScope: HierarchyScopeSchema.optional(),
    expectedVersion: z.number().int().positive().optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const copySchema = z.object({
    fileId: z.string().min(1),
    targetFolderId: z.string().nullable().optional(),
    targetScope: HierarchyScopeSchema.optional(),
    newName: z.string().optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const deleteSchema = z.object({
    fileId: z.string().min(1),
    hard: z.boolean().optional(),
    expectedVersion: z.number().int().positive().optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const restoreSchema = z.object({
    fileId: z.string().min(1),
    expectedVersion: z.number().int().positive().optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const shareSchema = z.object({
    fileId: z.string().min(1),
    granteeActorId: z.string().optional(),
    granteeRoleId: z.string().optional(),
    targetWorkspaceId: z.string().optional(),
    targetProjectId: z.string().optional(),
    permissions: z.array(FilePermissionSchema).min(1),
    expiresAt: z.string().optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const revokeShareSchema = z.object({
    fileId: z.string().min(1),
    grantId: z.string().min(1),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const linkGraphSchema = z.object({
    fileId: z.string().min(1),
    targetType: GraphTargetTypeSchema,
    targetId: z.string().min(1),
    relation: GraphRelationTypeSchema,
    verifyTarget: z.boolean().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  const promoteSchema = z.object({
    workspaceId: z.string().optional(),
    projectId: z.string().min(1),
    name: z.string().min(1),
    targetEnv: DeploymentTargetEnvSchema,
    sourceFileId: z.string().optional(),
    repoId: z.string().optional(),
    repoPath: z.string().optional(),
    pinnedBranch: z.string().optional(),
    pinnedCommitOid: z.string().optional(),
    pinnedContentSha256: z.string().optional(),
    pinnedVersion: z.number().int().positive().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    capbacToken: capbacField,
    tokenChain: tokenChainField,
  });

  return [
    makeContract({
      name: "files:create",
      description: "Create an enterprise file in managed CAS or Git storage with SHA-256 provenance",
      requiredRoles: WRITE_ROLES,
      minTrustLevel: "low",
      inputSchema: createSchema,
      outputSchema: z.object({ file: z.any(), version: z.any() }),
      businessJustification: "Persist an authenticated, provenance-tracked enterprise artifact",
      commitmentCategory: "file_control_plane",
      companyId,
      targetResourceTypes: ["file_node", "storage_object"],
      footprint: (inp) => {
        const scopeSeg =
          inp.scope.level === "project"
            ? `${inp.scope.companyId}/${inp.scope.workspaceId ?? "_"}/${inp.scope.projectId ?? "_"}`
            : inp.scope.level === "workspace"
            ? `${inp.scope.companyId}/${inp.scope.workspaceId ?? "_"}`
            : inp.scope.companyId;
        const folderSeg = inp.parentFolderId ?? "root";
        return {
          readKeys: inp.parentFolderId ? [`folders/${inp.parentFolderId}/meta`] : [],
          writeKeys: [
            `files/new/${scopeSeg}/${folderSeg}/${inp.name}/meta`,
            `files/new/${scopeSeg}/${folderSeg}/${inp.name}/head`,
          ],
        };
      },
      authorizeCapBAC: makeCapBACAuthorizer("files:create"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        if (inp.parentFolderId) {
          ctx.recordRead?.(`folders/${inp.parentFolderId}/meta`, 1);
        }
        const actorType = ctx.actor.type === "external_company" ? "external_company" : ctx.actor.type;
        const { file, version } = await svc.createFileWithVersion({
          ...inp,
          companyId: ctx.companyId,
          ownerActorId: ctx.actor.id,
          createdByActorType: actorType,
          actor: buildActorCtx(ctx, inp.capbacToken, inp.tokenChain),
        });
        ctx.recordWrite?.(`files/${file.id}/meta`, { before: null, after: { version: file.version } });
        ctx.recordWrite?.(`files/${file.id}/head`, { before: null, after: { sha256: version.contentSha256 } });
        ctx.recordEvent("file_operation_executed", { action: "files:create", fileId: file.id, sha256: version.contentSha256 });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Created file "${file.name}" (${file.id}) v${file.version}`,
          hash: hashCanonical({ fileId: file.id, version: file.version, sha256: version.contentSha256 }),
          payload: { fileId: file.id, version: file.version, contentSha256: version.contentSha256, provider: file.provider },
          verifiedBy: "unified_file_control_plane",
        });
        return { file, version };
      },
      verify: (out) => Boolean(out?.file?.id && out?.version?.contentSha256),
    }),

    makeContract({
      name: "files:read",
      description: "Read authorized file metadata and optional verified content stream",
      requiredRoles: READ_ROLES,
      minTrustLevel: "low",
      inputSchema: readSchema,
      outputSchema: z.object({ file: z.any(), contentSha256: z.string().optional(), sizeBytes: z.number() }),
      businessJustification: "Read authorized file metadata or content under CapBAC and share-grant enforcement",
      commitmentCategory: "file_control_plane",
      companyId,
      targetResourceTypes: ["file_node", "storage_object"],
      footprint: (inp) => ({
        readKeys: [`files/${inp.fileId}/meta`, `files/${inp.fileId}/head`],
        writeKeys: [],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("files:read"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        const actor = buildActorCtx(ctx, inp.capbacToken, inp.tokenChain);
        const file = svc.getFile(inp.fileId, actor);
        ctx.recordRead?.(`files/${file.id}/meta`, file.version);
        ctx.recordRead?.(`files/${file.id}/head`, file.version);
        let contentSha256 = file.providerRef.objectHash;
        if (inp.includeContent) {
          const buf = await svc.getFileContent(inp.fileId, {
            actor,
            version: inp.version,
            commitOid: inp.commitOid,
          });
          contentSha256 = createHash("sha256").update(buf).digest("hex");
        }
        ctx.recordEvent("file_operation_executed", { action: "files:read", fileId: file.id });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Read file "${file.name}" (${file.id})`,
          hash: hashCanonical({ fileId: file.id, version: file.version }),
          payload: { fileId: file.id, version: file.version },
          verifiedBy: "unified_file_control_plane",
        });
        return { file, contentSha256, sizeBytes: file.sizeBytes };
      },
      verify: (out) => Boolean(out?.file?.id),
    }),

    makeContract({
      name: "files:update",
      description: "Update file content or metadata with OCC expectedVersion enforcement",
      requiredRoles: WRITE_ROLES,
      minTrustLevel: "low",
      inputSchema: updateSchema,
      outputSchema: z.object({ file: z.any() }),
      businessJustification: "Advance file version atomically under State Footprint OCC",
      commitmentCategory: "file_control_plane",
      companyId,
      targetResourceTypes: ["file_node", "storage_object"],
      footprint: (inp) => ({
        readKeys: [`files/${inp.fileId}/meta`],
        writeKeys: [`files/${inp.fileId}/meta`, `files/${inp.fileId}/head`],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("files:update"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        const actor = buildActorCtx(ctx, inp.capbacToken, inp.tokenChain);
        const actorType = ctx.actor.type === "external_company" ? "external_company" : ctx.actor.type;
        ctx.recordRead?.(`files/${inp.fileId}/meta`, inp.expectedVersion ?? 1);
        const file = await svc.updateFile(inp.fileId, {
          companyId: ctx.companyId,
          content: inp.content,
          expectedSha256: inp.expectedSha256,
          mimeType: inp.mimeType,
          category: inp.category,
          message: inp.message,
          commitMessage: inp.commitMessage,
          branch: inp.branch,
          expectedVersion: inp.expectedVersion,
          actorId: ctx.actor.id,
          actorType,
          actor,
        });
        ctx.recordWrite?.(`files/${file.id}/meta`, { before: inp.expectedVersion ?? null, after: file.version });
        ctx.recordWrite?.(`files/${file.id}/head`, { before: null, after: file.providerRef });
        ctx.recordEvent("file_operation_executed", { action: "files:update", fileId: file.id, version: file.version });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Updated file "${file.name}" to v${file.version}`,
          hash: hashCanonical({ fileId: file.id, version: file.version, providerRef: file.providerRef }),
          payload: { fileId: file.id, version: file.version, providerRef: file.providerRef },
          verifiedBy: "unified_file_control_plane",
        });
        return { file };
      },
      verify: (out) => Boolean(out?.file?.id && out?.file?.version >= 1),
    }),

    makeContract({
      name: "files:rename",
      description: "Rename an enterprise file with traversal validation and OCC version check",
      requiredRoles: WRITE_ROLES,
      minTrustLevel: "low",
      inputSchema: renameSchema,
      outputSchema: z.object({ file: z.any() }),
      businessJustification: "Rename file safely while preserving identity and version history",
      commitmentCategory: "file_control_plane",
      companyId,
      targetResourceTypes: ["file_node"],
      footprint: (inp) => ({
        readKeys: [`files/${inp.fileId}/meta`],
        writeKeys: [`files/${inp.fileId}/meta`, `files/${inp.fileId}/head`],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("files:rename"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        ctx.recordRead?.(`files/${inp.fileId}/meta`, inp.expectedVersion ?? 1);
        const file = await svc.renameFile(
          inp.fileId,
          inp.name,
          ctx.actor.id,
          inp.expectedVersion,
          buildActorCtx(ctx, inp.capbacToken, inp.tokenChain)
        );
        ctx.recordWrite?.(`files/${file.id}/meta`, { before: null, after: { name: file.name, version: file.version } });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Renamed file "${file.id}" to "${file.name}"`,
          hash: hashCanonical({ fileId: file.id, name: file.name, version: file.version }),
          payload: { fileId: file.id, name: file.name, version: file.version },
          verifiedBy: "unified_file_control_plane",
        });
        return { file };
      },
      verify: (out) => Boolean(out?.file?.id && out?.file?.name),
    }),

    makeContract({
      name: "files:move",
      description: "Move a file to another folder or hierarchy scope",
      requiredRoles: WRITE_ROLES,
      minTrustLevel: "low",
      inputSchema: moveSchema,
      outputSchema: z.object({ file: z.any() }),
      businessJustification: "Reorganize authorized enterprise files across folders and scopes",
      commitmentCategory: "file_control_plane",
      companyId,
      targetResourceTypes: ["file_node", "file_folder"],
      footprint: (inp) => ({
        readKeys: [`files/${inp.fileId}/meta`],
        writeKeys: [`files/${inp.fileId}/meta`, `files/${inp.fileId}/head`],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("files:move"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        ctx.recordRead?.(`files/${inp.fileId}/meta`, inp.expectedVersion ?? 1);
        const file = await svc.moveFile(inp.fileId, inp.targetFolderId, ctx.actor.id, {
          targetScope: inp.targetScope,
          expectedVersion: inp.expectedVersion,
          actor: buildActorCtx(ctx, inp.capbacToken, inp.tokenChain),
        });
        ctx.recordWrite?.(`files/${file.id}/meta`, { before: null, after: { path: file.path, version: file.version } });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Moved file "${file.id}" to "${file.path}"`,
          hash: hashCanonical({ fileId: file.id, path: file.path, version: file.version }),
          payload: { fileId: file.id, path: file.path, version: file.version },
          verifiedBy: "unified_file_control_plane",
        });
        return { file };
      },
      verify: (out) => Boolean(out?.file?.id && out?.file?.path),
    }),

    makeContract({
      name: "files:copy",
      description: "Copy an authorized file into a target folder or scope",
      requiredRoles: WRITE_ROLES,
      minTrustLevel: "low",
      inputSchema: copySchema,
      outputSchema: z.object({ file: z.any() }),
      businessJustification: "Create an independent version-1 copy of an authorized file",
      commitmentCategory: "file_control_plane",
      companyId,
      targetResourceTypes: ["file_node", "storage_object"],
      footprint: (inp) => ({
        readKeys: [`files/${inp.fileId}/meta`, `files/${inp.fileId}/head`],
        writeKeys: [`files/copy/${inp.fileId}/meta`],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("files:copy"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        ctx.recordRead?.(`files/${inp.fileId}/meta`, 1);
        const file = await svc.copyFile(inp.fileId, {
          targetFolderId: inp.targetFolderId ?? null,
          targetScope: inp.targetScope,
          newName: inp.newName,
          actorId: ctx.actor.id,
          actor: buildActorCtx(ctx, inp.capbacToken, inp.tokenChain),
        });
        ctx.recordWrite?.(`files/${file.id}/meta`, { before: null, after: { id: file.id } });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Copied file "${inp.fileId}" to "${file.id}"`,
          hash: hashCanonical({ sourceFileId: inp.fileId, copyFileId: file.id }),
          payload: { sourceFileId: inp.fileId, copyFileId: file.id },
          verifiedBy: "unified_file_control_plane",
        });
        return { file };
      },
      verify: (out) => Boolean(out?.file?.id),
    }),

    makeContract({
      name: "files:delete",
      description: "Soft-delete or hard-delete an enterprise file",
      requiredRoles: WRITE_ROLES,
      minTrustLevel: "low",
      inputSchema: deleteSchema,
      outputSchema: z.object({ deleted: z.boolean(), fileId: z.string(), file: z.any().optional() }),
      businessJustification: "Move file to trash or permanently purge trashed file",
      commitmentCategory: "file_control_plane",
      companyId,
      targetResourceTypes: ["file_node"],
      footprint: (inp) => ({
        readKeys: [`files/${inp.fileId}/meta`],
        writeKeys: [`files/${inp.fileId}/meta`, `files/${inp.fileId}/head`],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("files:delete"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        const actor = buildActorCtx(ctx, inp.capbacToken, inp.tokenChain);
        ctx.recordRead?.(`files/${inp.fileId}/meta`, inp.expectedVersion ?? 1);
        if (inp.hard) {
          const res = await svc.hardDeleteFile(inp.fileId, ctx.actor.id, { actor });
          ctx.recordWrite?.(`files/${inp.fileId}/meta`, { before: "trashed", after: null });
          ctx.attachEvidence({
            type: "file_operation_receipt",
            summary: `Hard-deleted file "${inp.fileId}"`,
            hash: hashCanonical({ fileId: inp.fileId, hard: true }),
            payload: { fileId: inp.fileId, hard: true },
            verifiedBy: "unified_file_control_plane",
          });
          return { deleted: res.deleted, fileId: res.fileId };
        }
        const file = svc.deleteFile(inp.fileId, ctx.actor.id, {
          expectedVersion: inp.expectedVersion,
          actor,
        });
        await svc.flush();
        ctx.recordWrite?.(`files/${file.id}/meta`, { before: null, after: { deletedAt: file.deletedAt } });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Soft-deleted file "${file.id}"`,
          hash: hashCanonical({ fileId: file.id, deletedAt: file.deletedAt }),
          payload: { fileId: file.id, deletedAt: file.deletedAt },
          verifiedBy: "unified_file_control_plane",
        });
        return { deleted: true, fileId: file.id, file };
      },
      verify: (out) => Boolean(out?.deleted && out?.fileId),
    }),

    makeContract({
      name: "files:restore",
      description: "Restore a soft-deleted file from trash",
      requiredRoles: WRITE_ROLES,
      minTrustLevel: "low",
      inputSchema: restoreSchema,
      outputSchema: z.object({ file: z.any() }),
      businessJustification: "Recover a soft-deleted file preserving full version history",
      commitmentCategory: "file_control_plane",
      companyId,
      targetResourceTypes: ["file_node"],
      footprint: (inp) => ({
        readKeys: [`files/${inp.fileId}/meta`],
        writeKeys: [`files/${inp.fileId}/meta`, `files/${inp.fileId}/head`],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("files:restore"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        ctx.recordRead?.(`files/${inp.fileId}/meta`, inp.expectedVersion ?? 1);
        const file = svc.restoreFile(inp.fileId, ctx.actor.id, {
          expectedVersion: inp.expectedVersion,
          actor: buildActorCtx(ctx, inp.capbacToken, inp.tokenChain),
        });
        await svc.flush();
        ctx.recordWrite?.(`files/${file.id}/meta`, { before: "trashed", after: "active" });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Restored file "${file.id}"`,
          hash: hashCanonical({ fileId: file.id, restoredAt: file.updatedAt }),
          payload: { fileId: file.id, version: file.version },
          verifiedBy: "unified_file_control_plane",
        });
        return { file };
      },
      verify: (out) => Boolean(out?.file?.id && out?.file?.deletedAt === null),
    }),

    makeContract({
      name: "files:share",
      description: "Grant scoped cross-project or actor permissions on an authorized file",
      requiredRoles: WRITE_ROLES,
      minTrustLevel: "low",
      inputSchema: shareSchema,
      outputSchema: z.object({ grant: z.any() }),
      businessJustification: "Delegate least-privilege file access across projects or actors",
      commitmentCategory: "file_control_plane",
      companyId,
      targetResourceTypes: ["file_share_grant", "file_node"],
      footprint: (inp) => ({
        readKeys: [`files/${inp.fileId}/meta`],
        writeKeys: [`files/${inp.fileId}/shares`],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("files:share"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        ctx.recordRead?.(`files/${inp.fileId}/meta`, 1);
        const grant = svc.shareFile({
          companyId: ctx.companyId,
          fileId: inp.fileId,
          granteeActorId: inp.granteeActorId,
          granteeRoleId: inp.granteeRoleId,
          targetWorkspaceId: inp.targetWorkspaceId,
          targetProjectId: inp.targetProjectId,
          permissions: inp.permissions,
          grantedByActorId: ctx.actor.id,
          expiresAt: inp.expiresAt,
          actor: buildActorCtx(ctx, inp.capbacToken, inp.tokenChain),
        });
        await svc.flush();
        ctx.recordWrite?.(`files/${inp.fileId}/shares`, { before: null, after: { grantId: grant.id } });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Granted file share "${grant.id}" on "${inp.fileId}"`,
          hash: hashCanonical({ grantId: grant.id, fileId: inp.fileId }),
          payload: { grantId: grant.id, fileId: inp.fileId, permissions: grant.permissions },
          verifiedBy: "unified_file_control_plane",
        });
        return { grant };
      },
      verify: (out) => Boolean(out?.grant?.id),
    }),

    makeContract({
      name: "files:revoke_share",
      description: "Immediately revoke an active FileShareGrant",
      requiredRoles: WRITE_ROLES,
      minTrustLevel: "low",
      inputSchema: revokeShareSchema,
      outputSchema: z.object({ grant: z.any() }),
      businessJustification: "Immediately terminate shared file access with zero-lag revocation",
      commitmentCategory: "file_control_plane",
      companyId,
      targetResourceTypes: ["file_share_grant"],
      footprint: (inp) => ({
        readKeys: [`files/${inp.fileId}/meta`],
        writeKeys: [`files/${inp.fileId}/shares`],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("files:revoke_share"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        ctx.recordRead?.(`files/${inp.fileId}/meta`, 1);
        const grant = svc.revokeShare(inp.grantId, ctx.actor.id, {
          actor: buildActorCtx(ctx, inp.capbacToken, inp.tokenChain),
        });
        await svc.flush();
        ctx.recordWrite?.(`files/${inp.fileId}/shares`, { before: "active", after: "revoked" });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Revoked share grant "${grant.id}"`,
          hash: hashCanonical({ grantId: grant.id, revokedAt: grant.revokedAt }),
          payload: { grantId: grant.id, revokedAt: grant.revokedAt },
          verifiedBy: "unified_file_control_plane",
        });
        return { grant };
      },
      verify: (out) => Boolean(out?.grant?.id && out?.grant?.revokedAt),
    }),

    makeContract({
      name: "files:link_graph",
      description: "Attach a typed EnterpriseGraphLink edge between a file and an ontology/runtime entity",
      requiredRoles: WRITE_ROLES,
      minTrustLevel: "low",
      inputSchema: linkGraphSchema,
      outputSchema: z.object({ link: z.any() }),
      businessJustification: "Bind authorized enterprise artifacts into the unified knowledge graph",
      commitmentCategory: "enterprise_knowledge_graph",
      companyId,
      targetResourceTypes: ["enterprise_graph_link", "file_node"],
      footprint: (inp) => ({
        readKeys: [`files/${inp.fileId}/meta`],
        writeKeys: [`files/${inp.fileId}/links`],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("files:link_graph"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        ctx.recordRead?.(`files/${inp.fileId}/meta`, 1);
        const link = svc.attachGraphLink(
          {
            companyId: ctx.companyId,
            fileId: inp.fileId,
            targetType: inp.targetType,
            targetId: inp.targetId,
            relation: inp.relation,
            metadata: inp.metadata,
            createdByActorId: ctx.actor.id,
          },
          {
            verifyTarget: inp.verifyTarget !== false,
            actor: buildActorCtx(ctx, inp.capbacToken, inp.tokenChain),
          }
        );
        await svc.flush();
        ctx.recordWrite?.(`files/${inp.fileId}/links`, { before: null, after: { linkId: link.id } });
        ctx.attachEvidence({
          type: "file_operation_receipt",
          summary: `Linked file "${inp.fileId}" -> ${inp.targetType}:${inp.targetId}`,
          hash: hashCanonical({ linkId: link.id, targetType: link.targetType, targetId: link.targetId }),
          payload: { linkId: link.id, targetType: link.targetType, targetId: link.targetId, relation: link.relation },
          verifiedBy: "enterprise_graph_linker",
        });
        return { link };
      },
      verify: (out) => Boolean(out?.link?.id),
    }),

    makeContract({
      name: "deployments:promote",
      description: "Promote an immutable (commitOid, contentSha256) snapshot to staging or production",
      requiredRoles: DEPLOY_PROMOTE_ROLES,
      minTrustLevel: "high",
      inputSchema: promoteSchema,
      outputSchema: z.object({ deployment: z.any() }),
      businessJustification: "Promote verified immutable file/Git snapshot to a pinned deployment target",
      commitmentCategory: "immutable_deployment",
      companyId,
      targetResourceTypes: ["deployment_snapshot", "file_node"],
      footprint: (inp) => ({
        readKeys: inp.sourceFileId ? [`files/${inp.sourceFileId}/head`] : [],
        writeKeys: [`deployments/${inp.projectId}/${inp.targetEnv}/${inp.name}`],
      }),
      authorizeCapBAC: makeCapBACAuthorizer("deployments:promote"),
      execute: async (inp, ctx) => {
        const svc = resolveService();
        if (inp.sourceFileId) {
          ctx.recordRead?.(`files/${inp.sourceFileId}/head`, inp.pinnedVersion ?? 1);
        }
        const deployment = await svc.promoteDeployment(
          {
            companyId: ctx.companyId,
            workspaceId: inp.workspaceId,
            projectId: inp.projectId,
            name: inp.name,
            targetEnv: inp.targetEnv,
            sourceFileId: inp.sourceFileId,
            repoId: inp.repoId,
            repoPath: inp.repoPath,
            pinnedBranch: inp.pinnedBranch,
            pinnedCommitOid: inp.pinnedCommitOid,
            pinnedContentSha256: inp.pinnedContentSha256,
            pinnedVersion: inp.pinnedVersion,
            promotedByActorId: ctx.actor.id,
            metadata: inp.metadata,
          },
          buildActorCtx(ctx, inp.capbacToken, inp.tokenChain)
        );
        ctx.recordWrite?.(`deployments/${inp.projectId}/${inp.targetEnv}/${inp.name}`, {
          before: null,
          after: { deploymentId: deployment.id, sha256: deployment.pinnedContentSha256 },
        });
        ctx.recordEvent("deployment_promoted", {
          deploymentId: deployment.id,
          projectId: deployment.projectId,
          targetEnv: deployment.targetEnv,
          pinnedCommitOid: deployment.pinnedCommitOid,
          pinnedContentSha256: deployment.pinnedContentSha256,
        });
        ctx.attachEvidence({
          type: "deployment_pin_receipt",
          summary: `Promoted "${deployment.name}" (${deployment.targetEnv}) pin v${deployment.pinnedVersion}`,
          hash: hashCanonical({
            deploymentId: deployment.id,
            pinnedCommitOid: deployment.pinnedCommitOid,
            pinnedContentSha256: deployment.pinnedContentSha256,
            pinnedVersion: deployment.pinnedVersion,
          }),
          payload: {
            deploymentId: deployment.id,
            pinnedCommitOid: deployment.pinnedCommitOid,
            pinnedContentSha256: deployment.pinnedContentSha256,
            pinnedVersion: deployment.pinnedVersion,
          },
          verifiedBy: "deployment_pin_registry",
        });
        return { deployment };
      },
      verify: (out) => Boolean(out?.deployment?.id && out?.deployment?.pinnedContentSha256),
    }),
  ];
}

/**
 * Idempotently registers all 12 5W1H+Which file & deployment capabilities on a ManagedCompanyRuntime.
 * Never called automatically in ManagedCompanyRuntime's constructor so standalone unit/E2E tests
 * asserting `runtime.listActions().length` remain unaffected.
 */
export function registerFileCapabilities(
  runtime: ManagedCompanyRuntime,
  getService?: (companyId: string) => UnifiedFileService
): void {
  const resolveService = () => (getService ? getService(runtime.companyId) : (runtime as any).files);
  const contracts = createFileCapabilityContracts(runtime.companyId, resolveService);

  for (const contract of contracts) {
    if (!runtime.capabilities.getAction(contract.name)) {
      runtime.capabilities.registerCapability(contract);
    }
  }
}
