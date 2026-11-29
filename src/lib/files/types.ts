import { z } from "zod";
import type { HierarchyScope, HierarchyScopeLevel } from "../hierarchy/types";
import type { ActorType } from "../kernel/types";

export type { HierarchyScope, HierarchyScopeLevel, ActorType };

export const COMPANY_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
export const COMMIT_OID_PATTERN = /^[a-f0-9]{40,64}$/;

export const CompanyIdSchema = z
  .string()
  .min(1)
  .regex(
    COMPANY_ID_PATTERN,
    "companyId must contain only alphanumeric characters, dashes, or underscores"
  );

export const Sha256HexSchema = z
  .string()
  .regex(SHA256_HEX_PATTERN, "Must be a 64-character lowercase SHA-256 hex digest");

export const CommitOidSchema = z
  .string()
  .regex(COMMIT_OID_PATTERN, "Must be a 40-to-64 character lowercase hex Git commit OID");

// ── Core Enums & Unions ──

export const StorageProviderKindSchema = z.enum([
  "managed_cas_local",
  "git_repo",
  "s3_compatible",
  "gcs",
  "azure_blob",
  "external_git",
]);
export type StorageProviderKind = z.infer<typeof StorageProviderKindSchema>;

export const ImplementationStatusSchema = z.enum(["implemented", "planned"]);
export type ImplementationStatus = z.infer<typeof ImplementationStatusSchema>;

export const FileKindSchema = z.enum(["file", "folder", "repo_mount"]);
export type FileKind = z.infer<typeof FileKindSchema>;

export const FileCategorySchema = z.enum([
  "document",
  "source_code",
  "dataset",
  "model",
  "artifact",
  "contract",
  "telemetry",
  "policy",
  "other",
]);
export type FileCategory = z.infer<typeof FileCategorySchema>;

export const OrgViewFilterSchema = z.enum([
  "all",
  "workspaces_tree",
  "generated_outputs",
  "shared_with_me",
  "trash",
]);
export type OrgViewFilter = z.infer<typeof OrgViewFilterSchema>;

export const FileActorTypeSchema = z.enum([
  "human",
  "agent",
  "system",
  "external_company",
]);
export type FileActorType = z.infer<typeof FileActorTypeSchema>;

export const FilePermissionSchema = z.enum(["read", "write", "share", "delete"]);
export type FilePermission = z.infer<typeof FilePermissionSchema>;

export const GraphTargetTypeSchema = z.enum([
  "ontology_unit",
  "ontology_resource_type",
  "ontology_resource",
  "knowledge_node",
  "capability",
  "byoc_module",
  "deployment",
  "commitment",
  "operation",
  "ledger_entry",
]);
export type GraphTargetType = z.infer<typeof GraphTargetTypeSchema>;

export const GraphRelationTypeSchema = z.enum([
  "GOVERNED_BY_ONTOLOGY",
  "GENERATED_BY_CAPABILITY",
  "IMPLEMENTED_BY_BYOC",
  "DEPLOYED_AS",
  "EVIDENCES_COMMITMENT",
  "RECORDED_IN_LEDGER",
  "BELONGS_TO_WORKFLOW",
  "REFERENCES",
]);
export type GraphRelationType = z.infer<typeof GraphRelationTypeSchema>;

// ── Hierarchy Scope Schema ──

export const HierarchyScopeSchema: z.ZodType<HierarchyScope> = z
  .object({
    level: z.enum(["company", "workspace", "project"]),
    companyId: CompanyIdSchema,
    workspaceId: z.string().min(1).optional(),
    projectId: z.string().min(1).optional(),
  })
  .superRefine((scope, ctx) => {
    if (
      (scope.level === "workspace" || scope.level === "project") &&
      !scope.workspaceId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["workspaceId"],
        message: `workspaceId is required when scope level is "${scope.level}"`,
      });
    }
    if (scope.level === "project" && !scope.projectId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["projectId"],
        message: 'projectId is required when scope level is "project"',
      });
    }
  });

// ── Provider Ref & Provenance ──

export const FileProviderRefSchema = z.object({
  objectHash: Sha256HexSchema.optional(),
  repoId: z.string().min(1).optional(),
  branch: z.string().min(1).optional(),
  commitOid: CommitOidSchema.optional(),
  repoPath: z.string().min(1).optional(),
  externalUri: z.string().min(1).optional(),
});
export type FileProviderRef = z.infer<typeof FileProviderRefSchema>;

export const FileProvenanceSchema = z.object({
  capabilityName: z.string().min(1).optional(),
  operationId: z.string().min(1).optional(),
  ledgerSequence: z.number().int().nonnegative().optional(),
  merkleRoot: z.string().min(1).optional(),
  verifiedByHumanActorId: z.string().min(1).optional(),
});
export type FileProvenance = z.infer<typeof FileProvenanceSchema>;

// ── FileNode & FileFolder ──

export const FileNodeSchema = z.object({
  id: z.string().min(1),
  companyId: CompanyIdSchema,
  scope: HierarchyScopeSchema,
  parentFolderId: z.string().min(1).nullable(),
  path: z.string().min(1),
  name: z.string().min(1),
  kind: FileKindSchema,
  category: FileCategorySchema,
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  provider: StorageProviderKindSchema,
  sourceId: z.string().min(1),
  providerRef: FileProviderRefSchema,
  ownerActorId: z.string().min(1),
  createdByActorType: FileActorTypeSchema,
  generatedByDeploymentId: z.string().min(1).optional(),
  generatedByCapability: z.string().min(1).optional(),
  isGeneratedOutput: z.boolean(),
  provenance: FileProvenanceSchema,
  version: z.number().int().positive(),
  deletedAt: z.string().datetime().nullable(),
  deletedByActorId: z.string().min(1).optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type FileNode = z.infer<typeof FileNodeSchema>;

export const FileFolderSchema = z.object({
  id: z.string().min(1),
  companyId: CompanyIdSchema,
  scope: HierarchyScopeSchema,
  parentFolderId: z.string().min(1).nullable(),
  path: z.string().min(1),
  name: z.string().min(1),
  ownerActorId: z.string().min(1),
  createdByActorType: FileActorTypeSchema,
  version: z.number().int().positive(),
  deletedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type FileFolder = z.infer<typeof FileFolderSchema>;

// ── FileVersion ──

export const FileVersionSchema = z.object({
  id: z.string().min(1),
  fileId: z.string().min(1),
  companyId: CompanyIdSchema,
  version: z.number().int().positive(),
  sizeBytes: z.number().int().nonnegative(),
  contentSha256: Sha256HexSchema,
  commitOid: CommitOidSchema.optional(),
  branch: z.string().min(1).optional(),
  authorActorId: z.string().min(1),
  authorActorType: FileActorTypeSchema,
  message: z.string().optional(),
  ledgerSequence: z.number().int().nonnegative().optional(),
  createdAt: z.string().datetime(),
});
export type FileVersion = z.infer<typeof FileVersionSchema>;

// ── FileShareGrant ──

export const FileShareGrantSchema = z
  .object({
    id: z.string().min(1),
    companyId: CompanyIdSchema,
    fileId: z.string().min(1),
    grantedInScope: HierarchyScopeSchema.optional(),
    granteeActorId: z.string().min(1).optional(),
    granteeRoleId: z.string().min(1).optional(),
    targetWorkspaceId: z.string().min(1).optional(),
    targetProjectId: z.string().min(1).optional(),
    permissions: z.array(FilePermissionSchema).min(1),
    grantedByActorId: z.string().min(1),
    expiresAt: z.string().datetime().optional(),
    revokedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
  })
  .superRefine((grant, ctx) => {
    if (
      !grant.granteeActorId &&
      !grant.granteeRoleId &&
      !grant.targetWorkspaceId &&
      !grant.targetProjectId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "FileShareGrant must target at least one granteeActorId, granteeRoleId, targetWorkspaceId, or targetProjectId",
      });
    }
  });
export type FileShareGrant = z.infer<typeof FileShareGrantSchema>;

// ── StorageSource ──

export const CredentialRefSchema = z
  .string()
  .regex(
    /^(env|vault|kms|iam):[A-Za-z0-9_./:-]+$/,
    "credentialRef must use a symbolic scheme (env:, vault:, kms:, or iam:)"
  );

export const StorageSourceSchema = z.object({
  id: z.string().min(1),
  companyId: CompanyIdSchema,
  name: z.string().min(1),
  provider: StorageProviderKindSchema,
  implementationStatus: ImplementationStatusSchema,
  status: z.enum(["active", "disabled", "planned"]),
  description: z.string().optional(),
  credentialRef: CredentialRefSchema.optional(),
  config: z.record(z.string(), z.unknown()),
  createdByActorId: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type StorageSource = z.infer<typeof StorageSourceSchema>;

// ── DeploymentRecord (arXiv:2606.31354 Immutable Snapshot Pinning) ──

export const DeploymentTargetEnvSchema = z.enum(["production", "staging"]);
export type DeploymentTargetEnv = z.infer<typeof DeploymentTargetEnvSchema>;

export const DeploymentStatusSchema = z.enum([
  "active",
  "superseded",
  "rolled_back",
]);
export type DeploymentStatus = z.infer<typeof DeploymentStatusSchema>;

export const DeploymentRecordSchema = z
  .object({
    id: z.string().min(1),
    companyId: CompanyIdSchema,
    workspaceId: z.string().min(1).optional(),
    projectId: z.string().min(1),
    name: z.string().min(1),
    targetEnv: DeploymentTargetEnvSchema,
    sourceFileId: z.string().min(1).optional(),
    repoId: z.string().min(1).optional(),
    repoPath: z.string().min(1).optional(),
    pinnedBranch: z.string().min(1).optional(),
    pinnedCommitOid: CommitOidSchema.optional(),
    pinnedContentSha256: Sha256HexSchema,
    pinnedVersion: z.number().int().positive(),
    status: DeploymentStatusSchema,
    promotedByActorId: z.string().min(1),
    promotedAt: z.string().datetime(),
    supersededAt: z.string().datetime().optional(),
    supersededByDeploymentId: z.string().min(1).optional(),
    rollbackFromDeploymentId: z.string().min(1).optional(),
    ledgerSequence: z.number().int().nonnegative().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((dep, ctx) => {
    if (dep.repoId && !dep.pinnedCommitOid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pinnedCommitOid"],
        message:
          "Git-backed deployments must pin an immutable commit OID (branch-only pins are forbidden)",
      });
    }
  });
export type DeploymentRecord = z.infer<typeof DeploymentRecordSchema>;

// ── EnterpriseGraphLink ──

export const EnterpriseGraphLinkSchema = z.object({
  id: z.string().min(1),
  companyId: CompanyIdSchema,
  fileId: z.string().min(1),
  targetType: GraphTargetTypeSchema,
  targetId: z.string().min(1),
  relation: GraphRelationTypeSchema,
  metadata: z.record(z.string(), z.unknown()).optional(),
  createdByActorId: z.string().min(1),
  createdAt: z.string().datetime(),
});
export type EnterpriseGraphLink = z.infer<typeof EnterpriseGraphLinkSchema>;

// ── FileOperationAudit ──

export const FileOperationAuditSchema = z.object({
  id: z.string().min(1),
  companyId: CompanyIdSchema,
  fileId: z.string().min(1).optional(),
  folderId: z.string().min(1).optional(),
  actorId: z.string().min(1),
  actorType: FileActorTypeSchema,
  action: z.string().min(1),
  scope: HierarchyScopeSchema,
  status: z.enum(["allowed", "denied", "error"]),
  reason: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  ledgerSequence: z.number().int().nonnegative().optional(),
  timestamp: z.string().datetime(),
});
export type FileOperationAudit = z.infer<typeof FileOperationAuditSchema>;
