import { createHash, randomUUID } from "node:crypto";
import type { CryptographicLedger, LedgerEntry } from "../crypto/ledger";
import type { RuntimeEventBus } from "../runtime/events";
import {
  DeploymentImmutableError,
  DeploymentPinViolationError,
  FileConflictError,
  FileNotFoundError,
  FileTenantIsolationError,
  FileValidationError,
} from "./errors";
import {
  COMMIT_OID_PATTERN,
  COMPANY_ID_PATTERN,
  DeploymentRecord,
  DeploymentRecordSchema,
  DeploymentStatus,
  DeploymentTargetEnv,
  SHA256_HEX_PATTERN,
} from "./types";
import type { IFileStorageProvider, IVersionedRepoProvider } from "./providers/spi";

export interface DeploymentRegistryOptions {
  ledger?: CryptographicLedger;
  eventBus?: RuntimeEventBus;
}

export interface CreateDeploymentInput {
  id?: string;
  companyId?: string;
  workspaceId?: string;
  projectId: string;
  name: string;
  targetEnv: DeploymentTargetEnv;
  sourceFileId?: string;
  repoId?: string;
  repoPath?: string;
  pinnedBranch?: string;
  pinnedCommitOid?: string;
  pinnedContentSha256: string;
  pinnedVersion: number;
  promotedByActorId: string;
  metadata?: Record<string, unknown>;
}

export type PromoteDeploymentInput = CreateDeploymentInput;

export interface ListDeploymentsFilter {
  projectId?: string;
  workspaceId?: string;
  targetEnv?: DeploymentTargetEnv;
  name?: string;
  status?: DeploymentStatus;
}

export interface DeploymentPinVerificationResult {
  valid: boolean;
  reason?: string;
  actualSha256?: string;
  actualCommitOid?: string;
}

export interface VerifyDeploymentPinChecks {
  casProvider?: IFileStorageProvider;
  gitProvider?: IVersionedRepoProvider;
  repoPath?: string;
}

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val));
}

function deepFreeze<T>(val: T): T {
  if (val && typeof val === "object" && !Object.isFrozen(val)) {
    Object.freeze(val);
    for (const key of Object.keys(val as Record<string, unknown>)) {
      deepFreeze((val as Record<string, unknown>)[key]);
    }
  }
  return val;
}

function cloneFrozen<T>(val: T): T {
  return deepFreeze(deepClone(val));
}

/**
 * Immutable Deployment Snapshot Registry (arXiv:2606.31354).
 *
 * Guarantees:
 * - Every active deployment is pinned to an immutable `(pinnedContentSha256, pinnedVersion)`
 *   and, for Git-backed artifacts, an immutable `pinnedCommitOid` (never a mutable branch alone).
 * - Modifying working-branch Git files or uploading new CAS blobs never alters active deployments.
 * - Promotions create new active records and supersede prior records without mutating historical pins.
 */
export class DeploymentRegistry {
  public readonly companyId: string;
  private readonly ledger?: CryptographicLedger;
  private readonly eventBus?: RuntimeEventBus;
  private readonly deployments = new Map<string, DeploymentRecord>();
  private seqCounter = 0;
  private readonly insertionOrder = new Map<string, number>();

  constructor(companyId: string, options: DeploymentRegistryOptions = {}) {
    if (!companyId || !COMPANY_ID_PATTERN.test(companyId)) {
      throw new FileValidationError("Invalid companyId for DeploymentRegistry", { companyId });
    }
    this.companyId = companyId;
    this.ledger = options.ledger;
    this.eventBus = options.eventBus;
  }

  private assertTenant(inputCompanyId?: string): void {
    if (inputCompanyId !== undefined && inputCompanyId !== this.companyId) {
      throw new FileTenantIsolationError(
        `Deployment companyId "${inputCompanyId}" does not match registry tenant "${this.companyId}"`,
        { expectedCompanyId: this.companyId, actualCompanyId: inputCompanyId }
      );
    }
  }

  private validateImmutablePinInput(input: CreateDeploymentInput): void {
    this.assertTenant(input.companyId);

    if (!input.projectId || typeof input.projectId !== "string" || !input.projectId.trim()) {
      throw new FileValidationError("Deployment projectId is required");
    }
    if (!input.name || typeof input.name !== "string" || !input.name.trim()) {
      throw new FileValidationError("Deployment name is required");
    }
    if (!input.promotedByActorId || !input.promotedByActorId.trim()) {
      throw new FileValidationError("Deployment promotedByActorId is required");
    }

    if (!input.pinnedContentSha256 || !SHA256_HEX_PATTERN.test(input.pinnedContentSha256)) {
      throw new DeploymentPinViolationError(
        "Deployments must pin an immutable 64-character lowercase SHA-256 content digest",
        { pinnedContentSha256: input.pinnedContentSha256 }
      );
    }

    if (!Number.isInteger(input.pinnedVersion) || input.pinnedVersion < 1) {
      throw new DeploymentPinViolationError(
        "Deployments must pin an integer pinnedVersion >= 1",
        { pinnedVersion: input.pinnedVersion }
      );
    }

    // Reject mutable branch-only pins: any Git-backed or branch-referencing deployment MUST pin a commit OID
    if (input.repoId || input.pinnedBranch) {
      if (!input.pinnedCommitOid || !COMMIT_OID_PATTERN.test(input.pinnedCommitOid)) {
        throw new DeploymentImmutableError(
          "Git-backed deployments cannot pin to a mutable branch alone; explicit pinnedCommitOid is required",
          "ERR_DEPLOYMENT_PIN_VIOLATION",
          {
            repoId: input.repoId,
            pinnedBranch: input.pinnedBranch,
            pinnedCommitOid: input.pinnedCommitOid,
          }
        );
      }
    }
  }

  private buildAndActivateRecord(
    input: CreateDeploymentInput,
    ledgerEventType: "DEPLOYMENT_CREATED" | "DEPLOYMENT_PROMOTED" | "DEPLOYMENT_ROLLED_BACK",
    extra?: { rollbackFromDeploymentId?: string }
  ): DeploymentRecord {
    this.validateImmutablePinInput(input);

    const id = input.id || `dep_${randomUUID().slice(0, 12)}`;
    if (this.deployments.has(id)) {
      throw new DeploymentImmutableError(
        `Deployment "${id}" already exists and is immutable`,
        "ERR_DEPLOYMENT_IMMUTABLE",
        { deploymentId: id }
      );
    }

    const now = new Date().toISOString();

    const candidate: DeploymentRecord = {
      id,
      companyId: this.companyId,
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      name: input.name,
      targetEnv: input.targetEnv,
      sourceFileId: input.sourceFileId,
      repoId: input.repoId,
      repoPath: input.repoPath,
      pinnedBranch: input.pinnedBranch,
      pinnedCommitOid: input.pinnedCommitOid,
      pinnedContentSha256: input.pinnedContentSha256,
      pinnedVersion: input.pinnedVersion,
      status: "active",
      promotedByActorId: input.promotedByActorId,
      promotedAt: now,
      rollbackFromDeploymentId: extra?.rollbackFromDeploymentId,
      metadata: input.metadata ? deepClone(input.metadata) : undefined,
    };

    const parsed = DeploymentRecordSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid DeploymentRecord: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }

    // Supersede any currently active deployment for the same (projectId, targetEnv, name)
    for (const [existingId, existing] of this.deployments.entries()) {
      if (
        existing.projectId === input.projectId &&
        existing.targetEnv === input.targetEnv &&
        existing.name === input.name &&
        existing.status === "active"
      ) {
        const superseded: DeploymentRecord = cloneFrozen({
          ...deepClone(existing),
          status: extra?.rollbackFromDeploymentId ? "rolled_back" : "superseded",
          supersededAt: now,
          supersededByDeploymentId: id,
        });
        this.deployments.set(existingId, superseded);
      }
    }

    let ledgerSequence: number | undefined;
    if (this.ledger) {
      const entry = this.ledger.append(ledgerEventType, {
        deploymentId: id,
        record: parsed.data,
        companyId: this.companyId,
        workspaceId: input.workspaceId,
        projectId: input.projectId,
        name: input.name,
        targetEnv: input.targetEnv,
        sourceFileId: input.sourceFileId,
        repoId: input.repoId,
        repoPath: input.repoPath,
        pinnedBranch: input.pinnedBranch,
        pinnedCommitOid: input.pinnedCommitOid,
        pinnedContentSha256: input.pinnedContentSha256,
        pinnedVersion: input.pinnedVersion,
        promotedByActorId: input.promotedByActorId,
        rollbackFromDeploymentId: extra?.rollbackFromDeploymentId,
        promotedAt: now,
      });
      ledgerSequence = entry.sequence;
    }

    const validatedRecord: DeploymentRecord =
      ledgerSequence !== undefined ? { ...parsed.data, ledgerSequence } : parsed.data;
    const frozen = cloneFrozen(validatedRecord);
    this.deployments.set(id, frozen);
    this.insertionOrder.set(id, ++this.seqCounter);

    this.eventBus?.emitDeploymentUpdated({
      companyId: this.companyId, deployment: cloneFrozen(frozen), eventType: ledgerEventType, timestamp: now,
    });

    return cloneFrozen(frozen);
  }

  public createDeployment(input: CreateDeploymentInput): DeploymentRecord {
    return this.buildAndActivateRecord(input, "DEPLOYMENT_CREATED");
  }

  public promoteDeployment(input: PromoteDeploymentInput): DeploymentRecord {
    return this.buildAndActivateRecord(input, "DEPLOYMENT_PROMOTED");
  }

  public async promoteDeploymentVerified(
    input: PromoteDeploymentInput,
    checks: VerifyDeploymentPinChecks
  ): Promise<DeploymentRecord> {
    this.validateImmutablePinInput(input);
    const verification = await this.verifyPinTuple(
      {
        repoId: input.repoId,
        repoPath: checks.repoPath ?? input.repoPath,
        pinnedCommitOid: input.pinnedCommitOid,
        pinnedContentSha256: input.pinnedContentSha256,
      },
      checks
    );

    if (!verification.valid) {
      throw new DeploymentPinViolationError(
        `Cannot promote deployment "${input.name}": ${verification.reason}`,
        {
          name: input.name,
          targetEnv: input.targetEnv,
          reason: verification.reason,
          actualSha256: verification.actualSha256,
          actualCommitOid: verification.actualCommitOid,
        }
      );
    }

    return this.promoteDeployment(input);
  }

  /**
   * Rolls back to a prior immutable snapshot.
   *
   * Supports either:
   * - Passing an active deployment ID (restores `options.targetDeploymentId` or the most recent
   *   superseded snapshot for the same `(projectId, targetEnv, name)`), OR
   * - Passing a historical superseded/rolled_back deployment ID directly to restore its pinned snapshot.
   */
  public rollbackDeployment(
    deploymentId: string,
    actorId: string,
    options?: { targetDeploymentId?: string }
  ): DeploymentRecord {
    if (!actorId || !actorId.trim()) {
      throw new FileValidationError("actorId is required for deployment rollback");
    }
    const { targetSnapshot, rolledBackFromId } = this.resolveRollback(deploymentId, options);
    return this.activateRollback(targetSnapshot, rolledBackFromId, actorId);
  }

  public async rollbackDeploymentVerified(
    deploymentId: string,
    actorId: string,
    options: { targetDeploymentId?: string },
    checks: VerifyDeploymentPinChecks,
  ): Promise<DeploymentRecord> {
    if (!actorId || !actorId.trim()) throw new FileValidationError("actorId is required for deployment rollback");
    const original = this.resolveRollback(deploymentId, options);
    const pin = await this.verifyPinTuple(original.targetSnapshot, checks);
    if (!pin.valid) throw new DeploymentPinViolationError("The rollback artifact could not be verified.", {
      deploymentId: original.targetSnapshot.id, reason: pin.reason,
    });
    const current = this.resolveRollback(deploymentId, options);
    if (current.targetSnapshot.id !== original.targetSnapshot.id || current.rolledBackFromId !== original.rolledBackFromId) {
      throw new FileConflictError("The active snapshot changed while preparing the rollback. Refresh and retry.");
    }
    return this.activateRollback(current.targetSnapshot, current.rolledBackFromId, actorId);
  }

  private resolveRollback(deploymentId: string, options?: { targetDeploymentId?: string }) {
    const refRecord = this.deployments.get(deploymentId);
    if (!refRecord) {
      throw new FileNotFoundError(`Deployment "${deploymentId}" not found`, {
        companyId: this.companyId,
        deploymentId,
      });
    }

    let targetSnapshot: DeploymentRecord | undefined;
    let rolledBackFromId: string | undefined;

    if (refRecord.status === "active") {
      rolledBackFromId = refRecord.id;
      if (options?.targetDeploymentId) {
        const candidate = this.deployments.get(options.targetDeploymentId);
        if (!candidate) {
          throw new FileNotFoundError(
            `Rollback target deployment "${options.targetDeploymentId}" not found`,
            { targetDeploymentId: options.targetDeploymentId }
          );
        }
        if (
          candidate.projectId !== refRecord.projectId ||
          candidate.targetEnv !== refRecord.targetEnv ||
          candidate.name !== refRecord.name
        ) {
          throw new FileValidationError(
            "Rollback target deployment must belong to the same (projectId, targetEnv, name)",
            { deploymentId, targetDeploymentId: options.targetDeploymentId }
          );
        }
        targetSnapshot = candidate;
      } else {
        const candidates = Array.from(this.deployments.values())
          .filter(
            (d) =>
              d.id !== refRecord.id &&
              d.projectId === refRecord.projectId &&
              d.targetEnv === refRecord.targetEnv &&
              d.name === refRecord.name &&
              (d.status === "superseded" || d.status === "rolled_back")
          )
          .sort((a, b) => {
            const timeCmp = b.promotedAt.localeCompare(a.promotedAt);
            if (timeCmp !== 0) return timeCmp;
            return (this.insertionOrder.get(b.id) ?? 0) - (this.insertionOrder.get(a.id) ?? 0);
          });
        targetSnapshot = candidates[0];
      }
    } else {
      targetSnapshot = refRecord;
      const currentActive = this.getActiveDeployment(
        refRecord.projectId,
        refRecord.targetEnv,
        refRecord.name
      );
      rolledBackFromId = currentActive?.id ?? refRecord.id;
    }

    if (!targetSnapshot) {
      throw new DeploymentImmutableError(
        `No prior snapshot found to roll back deployment "${deploymentId}"`,
        "ERR_DEPLOYMENT_PIN_VIOLATION",
        { deploymentId }
      );
    }
    return { targetSnapshot, rolledBackFromId };
  }

  private activateRollback(targetSnapshot: DeploymentRecord, rolledBackFromId: string | undefined, actorId: string) {
    return this.buildAndActivateRecord(
      {
        companyId: this.companyId,
        workspaceId: targetSnapshot.workspaceId,
        projectId: targetSnapshot.projectId,
        name: targetSnapshot.name,
        targetEnv: targetSnapshot.targetEnv,
        sourceFileId: targetSnapshot.sourceFileId,
        repoId: targetSnapshot.repoId,
        repoPath: targetSnapshot.repoPath,
        pinnedBranch: targetSnapshot.pinnedBranch,
        pinnedCommitOid: targetSnapshot.pinnedCommitOid,
        pinnedContentSha256: targetSnapshot.pinnedContentSha256,
        pinnedVersion: targetSnapshot.pinnedVersion,
        promotedByActorId: actorId,
        metadata: targetSnapshot.metadata ? deepClone(targetSnapshot.metadata) : undefined,
      },
      "DEPLOYMENT_ROLLED_BACK",
      { rollbackFromDeploymentId: rolledBackFromId }
    );
  }

  /** Rebuild active and superseded pins in ledger order, including older records without a full snapshot. */
  public restoreEntry(entry: LedgerEntry) {
    if (!["DEPLOYMENT_CREATED", "DEPLOYMENT_PROMOTED", "DEPLOYMENT_ROLLED_BACK"].includes(entry.type)) return;
    const p = entry.payload;
    const stored = this.deployments.get(String(p.deploymentId));
    const record = DeploymentRecordSchema.parse({ ...(stored ?? {}), ...(p.record as object ?? p),
      id: p.deploymentId, promotedAt: p.promotedAt ?? entry.timestamp, status: "active", ledgerSequence: entry.sequence,
      supersededAt: undefined, supersededByDeploymentId: undefined });
    this.assertTenant(record.companyId);
    for (const [id, older] of this.deployments) {
      if (id !== record.id && older.projectId === record.projectId && older.name === record.name &&
          older.targetEnv === record.targetEnv && older.status === "active" && (older.ledgerSequence ?? -1) < entry.sequence)
        this.deployments.set(id, cloneFrozen({ ...older, status: record.rollbackFromDeploymentId ? "rolled_back" : "superseded",
          supersededByDeploymentId: record.id, supersededAt: record.promotedAt }));
    }
    this.deployments.set(record.id, cloneFrozen(record));
    this.insertionOrder.set(record.id, ++this.seqCounter);
  }

  public getDeployment(deploymentId: string): DeploymentRecord | undefined {
    const dep = this.deployments.get(deploymentId);
    return dep ? cloneFrozen(dep) : undefined;
  }

  public getActiveDeployment(
    projectId: string,
    targetEnv: DeploymentTargetEnv,
    name: string
  ): DeploymentRecord | undefined {
    for (const dep of this.deployments.values()) {
      if (
        dep.projectId === projectId &&
        dep.targetEnv === targetEnv &&
        dep.name === name &&
        dep.status === "active"
      ) {
        return cloneFrozen(dep);
      }
    }
    return undefined;
  }

  public listDeployments(filter?: ListDeploymentsFilter): DeploymentRecord[] {
    let items = Array.from(this.deployments.values());
    if (filter?.projectId) {
      items = items.filter((d) => d.projectId === filter.projectId);
    }
    if (filter?.workspaceId) {
      items = items.filter((d) => d.workspaceId === filter.workspaceId);
    }
    if (filter?.targetEnv) {
      items = items.filter((d) => d.targetEnv === filter.targetEnv);
    }
    if (filter?.name) {
      items = items.filter((d) => d.name === filter.name);
    }
    if (filter?.status) {
      items = items.filter((d) => d.status === filter.status);
    }
    return items.map((d) => cloneFrozen(d));
  }

  private async verifyPinTuple(
    pin: {
      repoId?: string;
      repoPath?: string;
      pinnedCommitOid?: string;
      pinnedContentSha256: string;
    },
    checks: VerifyDeploymentPinChecks
  ): Promise<DeploymentPinVerificationResult> {
    if (pin.repoId) {
      if (!checks.gitProvider) {
        return {
          valid: false,
          reason: "No gitProvider supplied to verify Git-pinned deployment",
        };
      }
      if (!pin.pinnedCommitOid) {
        return {
          valid: false,
          reason: "Deployment has repoId without pinnedCommitOid",
        };
      }
      const targetPath = checks.repoPath ?? pin.repoPath;
      if (!targetPath) {
        return {
          valid: false,
          reason: "repoPath is required to verify Git-pinned deployment content",
        };
      }

      try {
        const readResult = await checks.gitProvider.readFileAtRef(
          this.companyId,
          pin.repoId,
          pin.pinnedCommitOid,
          targetPath
        );
        if (readResult.commitOid !== pin.pinnedCommitOid) {
          return {
            valid: false,
            reason: `Commit OID mismatch: expected ${pin.pinnedCommitOid}, got ${readResult.commitOid}`,
            actualCommitOid: readResult.commitOid,
            actualSha256: readResult.contentSha256,
          };
        }
        if (readResult.contentSha256 !== pin.pinnedContentSha256) {
          return {
            valid: false,
            reason: `Content SHA-256 mismatch at pinned commit ${pin.pinnedCommitOid}`,
            actualCommitOid: readResult.commitOid,
            actualSha256: readResult.contentSha256,
          };
        }
        return {
          valid: true,
          actualCommitOid: readResult.commitOid,
          actualSha256: readResult.contentSha256,
        };
      } catch (err) {
        return {
          valid: false,
          reason: err instanceof Error ? err.message : String(err),
        };
      }
    }

    if (checks.casProvider) {
      try {
        const { stream } = await checks.casProvider.getObjectStream(this.companyId, pin.pinnedContentSha256);
        const reader = stream.getReader();
        const hash = createHash("sha256");
        try {
          for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) hash.update(chunk.value);
        } finally {
          reader.releaseLock();
        }
        const actualSha256 = hash.digest("hex");
        if (actualSha256 !== pin.pinnedContentSha256) {
          return {
            valid: false,
            reason: `CAS blob SHA-256 mismatch: expected ${pin.pinnedContentSha256}, got ${actualSha256}`,
            actualSha256,
          };
        }
        return {
          valid: true,
          actualSha256,
        };
      } catch (err) {
        return {
          valid: false,
          reason: err instanceof Error ? err.message : String(err),
        };
      }
    }

    return {
      valid: false,
      reason: "No casProvider or gitProvider provided to verify deployment pin",
    };
  }

  public async verifyDeploymentPin(
    deploymentId: string,
    checks: VerifyDeploymentPinChecks
  ): Promise<DeploymentPinVerificationResult> {
    const dep = this.deployments.get(deploymentId);
    if (!dep) {
      throw new FileNotFoundError(`Deployment "${deploymentId}" not found`, {
        companyId: this.companyId,
        deploymentId,
      });
    }

    return this.verifyPinTuple(
      {
        repoId: dep.repoId,
        repoPath: checks.repoPath ?? dep.repoPath,
        pinnedCommitOid: dep.pinnedCommitOid,
        pinnedContentSha256: dep.pinnedContentSha256,
      },
      checks
    );
  }
}
