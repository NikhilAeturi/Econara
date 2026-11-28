import { randomUUID } from "node:crypto";
import {
  ExternalSourceNotImplementedError,
  FileNotFoundError,
  FileTenantIsolationError,
  FileValidationError,
} from "../errors";
import {
  COMPANY_ID_PATTERN,
  CredentialRefSchema,
  ImplementationStatus,
  StorageProviderKind,
  StorageProviderKindSchema,
  StorageSource,
  StorageSourceSchema,
} from "../types";
import type { IFileStorageProvider, IVersionedRepoProvider } from "./spi";

export interface ProviderDescriptor {
  provider: StorageProviderKind;
  implementationStatus: ImplementationStatus;
  displayName: string;
  description: string;
  requiresCredentials: boolean;
  supportedOperations: string[];
}

export interface RegisterStorageSourceInput {
  id?: string;
  companyId: string;
  name: string;
  provider: StorageProviderKind;
  implementationStatus?: ImplementationStatus;
  description?: string;
  credentialRef?: string;
  config?: Record<string, unknown>;
  createdByActorId: string;
}

export interface ExternalSourceConnectorRegistryOptions {
  casProvider?: IFileStorageProvider;
  gitProvider?: IVersionedRepoProvider;
}

export type ResolvedStorageAdapter =
  | {
      kind: "object_storage";
      source: StorageSource;
      provider: IFileStorageProvider;
    }
  | {
      kind: "git_repo";
      source: StorageSource;
      provider: IVersionedRepoProvider;
    };

const PROVIDER_DESCRIPTORS: Record<StorageProviderKind, ProviderDescriptor> = {
  managed_cas_local: {
    provider: "managed_cas_local",
    implementationStatus: "implemented",
    displayName: "Econara Managed Local CAS",
    description:
      "SHA-256 content-addressed local disk object storage with streaming uploads, byte-range reads, and zero cloud credentials.",
    requiresCredentials: false,
    supportedOperations: ["putObject", "getObjectStream", "getObjectBuffer", "headObject", "deleteObject", "listObjects"],
  },
  git_repo: {
    provider: "git_repo",
    implementationStatus: "implemented",
    displayName: "Econara Managed Git Repository",
    description:
      "Pure-JS isomorphic-git repository provider with branches, commit history, immutable OID reads, and unified diffs.",
    requiresCredentials: false,
    supportedOperations: ["initRepo", "createBranch", "writeFilesAndCommit", "readFileAtRef", "listCommits", "diffRefs"],
  },
  s3_compatible: {
    provider: "s3_compatible",
    implementationStatus: "planned",
    displayName: "Amazon S3 / S3-Compatible Object Storage",
    description:
      "Planned external S3-compatible bucket connector (metadata registration and symbolic credentialRef supported; data-plane planned).",
    requiresCredentials: true,
    supportedOperations: [],
  },
  gcs: {
    provider: "gcs",
    implementationStatus: "planned",
    displayName: "Google Cloud Storage",
    description:
      "Planned Google Cloud Storage bucket connector (metadata registration and symbolic credentialRef supported; data-plane planned).",
    requiresCredentials: true,
    supportedOperations: [],
  },
  azure_blob: {
    provider: "azure_blob",
    implementationStatus: "planned",
    displayName: "Azure Blob Storage",
    description:
      "Planned Azure Blob Storage container connector (metadata registration and symbolic credentialRef supported; data-plane planned).",
    requiresCredentials: true,
    supportedOperations: [],
  },
  external_git: {
    provider: "external_git",
    implementationStatus: "planned",
    displayName: "External Git Remote (GitHub / GitLab / SSH)",
    description:
      "Planned external Git remote synchronization connector (metadata registration and symbolic credentialRef supported; data-plane planned).",
    requiresCredentials: true,
    supportedOperations: [],
  },
};

const FORBIDDEN_SECRET_KEY_PATTERN =
  /(secret|password|passwd|private_?key|api_?key|access_?key|token|sas_?token|connection_?string|auth_?header|bearer|credential)/i;

const EMBEDDED_URL_USERINFO_PATTERN = /\b(?:https?|ssh|s3|gs|git):\/\/[^/\s@]+@/i;

const KNOWN_SECRET_VALUE_PATTERNS = [
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bASIA[0-9A-Z]{16}\b/,
  /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}\b/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
];

function validateNonSecretValue(value: unknown, pathLabel: string): void {
  if (value === null || value === undefined) return;

  if (typeof value === "string") {
    if (EMBEDDED_URL_USERINFO_PATTERN.test(value)) {
      throw new FileValidationError(
        `Embedded URL credentials are forbidden in StorageSource config at "${pathLabel}"`,
        { path: pathLabel }
      );
    }
    for (const pattern of KNOWN_SECRET_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        throw new FileValidationError(
          `Plaintext credential or private key detected in StorageSource config at "${pathLabel}"`,
          { path: pathLabel }
        );
      }
    }
    return;
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      validateNonSecretValue(value[i], `${pathLabel}[${i}]`);
    }
    return;
  }

  if (typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      const childPath = pathLabel ? `${pathLabel}.${key}` : key;
      if (FORBIDDEN_SECRET_KEY_PATTERN.test(key)) {
        throw new FileValidationError(
          `Plaintext secret field "${key}" is forbidden in StorageSource config; use a symbolic credentialRef (env:, vault:, kms:, iam:) instead`,
          { field: childPath }
        );
      }
      if (key.toLowerCase() === "credentialref") {
        throw new FileValidationError(
          `Field "${key}" is forbidden inside StorageSource config at "${childPath}"; use the top-level StorageSource.credentialRef field instead`,
          { field: childPath }
        );
      }
      validateNonSecretValue(nested, childPath);
    }
  }
}

function cloneFrozen<T>(value: T): T {
  return Object.freeze(JSON.parse(JSON.stringify(value)));
}

/**
 * Registry for storage source descriptors and configured tenant sources.
 *
 * Truthfully distinguishes `implemented` adapters (`managed_cas_local`, `git_repo`)
 * from `planned` external adapters (`s3_compatible`, `gcs`, `azure_blob`, `external_git`),
 * rejecting plaintext credentials and failing closed with 501 on planned data-plane calls.
 */
export class ExternalSourceConnectorRegistry {
  private readonly sources = new Map<string, StorageSource>();
  private casProvider?: IFileStorageProvider;
  private gitProvider?: IVersionedRepoProvider;

  constructor(options: ExternalSourceConnectorRegistryOptions = {}) {
    this.casProvider = options.casProvider;
    this.gitProvider = options.gitProvider;
  }

  public setProviders(options: ExternalSourceConnectorRegistryOptions): void {
    if (options.casProvider) this.casProvider = options.casProvider;
    if (options.gitProvider) this.gitProvider = options.gitProvider;
  }

  public getProviderDescriptor(provider: StorageProviderKind): ProviderDescriptor {
    const parsed = StorageProviderKindSchema.safeParse(provider);
    if (!parsed.success) {
      throw new FileValidationError(`Unknown storage provider kind: "${String(provider)}"`, {
        provider,
      });
    }
    return cloneFrozen(PROVIDER_DESCRIPTORS[parsed.data]);
  }

  public listProviderDescriptors(): ProviderDescriptor[] {
    return Object.values(PROVIDER_DESCRIPTORS).map((d) => cloneFrozen(d));
  }

  public registerSource(input: RegisterStorageSourceInput): StorageSource {
    if (!input.companyId || !COMPANY_ID_PATTERN.test(input.companyId)) {
      throw new FileValidationError("Invalid companyId for storage source", {
        companyId: input.companyId,
      });
    }

    const descriptor = this.getProviderDescriptor(input.provider);

    if (
      input.implementationStatus === "implemented" &&
      descriptor.implementationStatus === "planned"
    ) {
      throw new FileValidationError(
        `Cannot register planned storage provider "${input.provider}" as implemented`,
        {
          provider: input.provider,
          requestedStatus: input.implementationStatus,
          actualStatus: descriptor.implementationStatus,
        }
      );
    }

    if (input.credentialRef !== undefined) {
      const refCheck = CredentialRefSchema.safeParse(input.credentialRef);
      if (!refCheck.success) {
        throw new FileValidationError(
          `Invalid credentialRef: ${refCheck.error.issues[0]?.message}`,
          { credentialRef: input.credentialRef }
        );
      }
      validateNonSecretValue(input.credentialRef, "credentialRef");
    }

    const config = input.config ? JSON.parse(JSON.stringify(input.config)) : {};
    validateNonSecretValue(config, "config");

    const now = new Date().toISOString();
    const id = input.id || `src_${input.provider}_${randomUUID().slice(0, 8)}`;

    const existing = this.sources.get(id);
    if (existing && existing.companyId !== input.companyId) {
      throw new FileTenantIsolationError(
        `Storage source "${id}" belongs to another tenant`,
        { sourceId: id, companyId: input.companyId }
      );
    }

    const candidate: StorageSource = {
      id,
      companyId: input.companyId,
      name: input.name,
      provider: input.provider,
      implementationStatus: descriptor.implementationStatus,
      status: descriptor.implementationStatus === "implemented" ? "active" : "planned",
      description: input.description ?? descriptor.description,
      credentialRef: input.credentialRef,
      config,
      createdByActorId: input.createdByActorId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    const validated = StorageSourceSchema.safeParse(candidate);
    if (!validated.success) {
      throw new FileValidationError(
        `Invalid StorageSource definition: ${validated.error.issues[0]?.message}`,
        { issues: validated.error.issues }
      );
    }

    const frozen = cloneFrozen(validated.data);
    this.sources.set(id, frozen);
    return cloneFrozen(frozen);
  }

  public getSource(companyId: string, sourceId: string): StorageSource | undefined {
    const src = this.sources.get(sourceId);
    if (!src) return undefined;
    if (src.companyId !== companyId) {
      throw new FileTenantIsolationError(
        `Cross-tenant access denied for storage source "${sourceId}"`,
        { companyId, sourceId }
      );
    }
    return cloneFrozen(src);
  }

  public listSources(companyId: string): StorageSource[] {
    if (!companyId || !COMPANY_ID_PATTERN.test(companyId)) {
      throw new FileValidationError("Invalid companyId", { companyId });
    }
    return Array.from(this.sources.values())
      .filter((s) => s.companyId === companyId)
      .map((s) => cloneFrozen(s));
  }

  public resolveStorageProvider(companyId: string, sourceId: string): ResolvedStorageAdapter {
    const src = this.sources.get(sourceId);
    if (!src) {
      throw new FileNotFoundError(`Storage source "${sourceId}" not found`, {
        companyId,
        sourceId,
      });
    }
    if (src.companyId !== companyId) {
      throw new FileTenantIsolationError(
        `Cross-tenant access denied for storage source "${sourceId}"`,
        { companyId, sourceId }
      );
    }

    if (src.implementationStatus === "planned") {
      throw new ExternalSourceNotImplementedError(
        `Storage provider "${src.provider}" for source "${src.name}" is marked as planned and has no live data-plane adapter`,
        {
          sourceId: src.id,
          provider: src.provider,
          implementationStatus: src.implementationStatus,
        }
      );
    }

    if (src.provider === "managed_cas_local") {
      if (!this.casProvider) {
        throw new ExternalSourceNotImplementedError(
          `No LocalManagedCASProvider wired for source "${src.id}"`,
          { sourceId: src.id, provider: src.provider }
        );
      }
      return {
        kind: "object_storage",
        source: cloneFrozen(src),
        provider: this.casProvider,
      };
    }

    if (src.provider === "git_repo") {
      if (!this.gitProvider) {
        throw new ExternalSourceNotImplementedError(
          `No IsomorphicGitRepoProvider wired for source "${src.id}"`,
          { sourceId: src.id, provider: src.provider }
        );
      }
      return {
        kind: "git_repo",
        source: cloneFrozen(src),
        provider: this.gitProvider,
      };
    }

    throw new ExternalSourceNotImplementedError(
      `Storage provider "${src.provider}" is not implemented`,
      { sourceId: src.id, provider: src.provider }
    );
  }
}
