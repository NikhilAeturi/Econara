import { LedgerEntry, CryptographicLedger } from "../crypto/ledger";
import { TamperEvidentHashMismatchError } from "../kernel/errors";
import { Resource, OperationRecord, Actor } from "../kernel/types";
import { DynamicResourceDefinition } from "../kernel/ontology-types";
import { ActorIdentity, RoleNode, ActorKeyBinding } from "../identity/types";
import { CompanyProfile, CompanyCertificate } from "../profile/types";
import { ManagedCompanyRuntime } from "./action-runtime";
import { IStorageAdapter, RehydrationResult } from "./storage/types";

export type ExtendedRehydrationResult = RehydrationResult & {
  filesRehydrated?: number;
};

/**
 * Deterministic Rehydration Engine
 * 
 * Replays sequential append-only ledger events from durable storage (WAL)
 * into a ManagedCompanyRuntime instance, deterministically reconstructing
 * resources, active reservations, and operation states with 100% mathematical
 * invariant conservation verification.
 */
export class RehydrationEngine {
  /**
   * Rehydrates a ManagedCompanyRuntime from either a storage adapter or an array of LedgerEntry blocks.
   */
  public static async rehydrate(
    runtime: ManagedCompanyRuntime,
    source: IStorageAdapter | LedgerEntry[]
  ): Promise<ExtendedRehydrationResult> {
    const startTime = Date.now();
    const isStorageBacked = !Array.isArray(source);

    // 1. Fetch blocks from storage or memory
    const blocks: LedgerEntry[] = Array.isArray(source)
      ? source
      : await source.readBlocks();

    let filesRehydrated = 0;
    if (isStorageBacked) {
      filesRehydrated = await runtime.files.rehydrateFromStore();
    }

    if (blocks.length === 0) {
      return {
        companyId: runtime.companyId,
        blocksReplayed: 0,
        resourcesRehydrated: 0,
        operationsRehydrated: 0,
        activeReservations: 0,
        latestSequence: -1,
        lastBlockHash: "",
        invariantVerified: true,
        rehydrationTimeMs: Date.now() - startTime,
        filesRehydrated,
      };
    }

    // 2. Cryptographic Ledger Chain Integrity Pre-Check
    const integrity = CryptographicLedger.verifyIntegrity(blocks, () => runtime.keyPair.publicKey);
    if (!integrity.isValid) {
      throw new TamperEvidentHashMismatchError(
        `Ledger integrity check failed during rehydration at index ${integrity.corruptedIndex}: ${integrity.reason}`,
        {
          expectedHash: "valid-chain",
          actualHash: "corrupted",
          entryIndex: integrity.corruptedIndex ?? 0,
        }
      );
    }

    // 3. Reset runtime state before deterministic replay
    runtime.worldModel.clear();
    runtime.hierarchy.clearRestoredState();
    runtime.financial.clearRestoredState();
    runtime.actorCredentials.clear();
    runtime.contracts.clearRestoredState();
    runtime.workflows.clearRestoredState();
    runtime.resourceWorkflow.clearPublications();
    runtime.resourceOperations.clear();
    runtime.appPlatform.clear();
    runtime.inboxAcknowledgments.clear();
    runtime.inboxDeadlines.clear();
    runtime.teamHandoffs.clear();
    let resourcesRehydrated = 0;
    let operationsRehydrated = 0;
    let identitiesRehydrated = 0;

    // 4. Sequential Deterministic Replay
    for (const entry of blocks) {
      const payload = entry.payload;

      runtime.hierarchy.restoreFromLedger(entry);
      runtime.financial.applyLedgerEntry(entry);
      runtime.actorCredentials.replay(entry);
      runtime.resourceOperations.replay(entry);
      runtime.appPlatform.replay(entry);
      runtime.inboxAcknowledgments.replay(entry);
      runtime.inboxDeadlines.replay(entry);
      runtime.teamHandoffs.replay(entry);
      runtime.deployments.restoreEntry(entry);
      runtime.contracts.restoreFromLedger(entry);
      runtime.resourceWorkflow.restore(entry);
      runtime.workflows.restoreFromLedger(entry);
      switch (entry.type) {
        case "GENESIS": {
          // Validated during chain integrity check
          break;
        }

        case "RESOURCE_REGISTERED": {
          if (payload.resource) {
            const res = payload.resource as Resource;
            runtime.worldModel.registerResource({
              ...res,
              companyId: runtime.companyId,
            });
            resourcesRehydrated++;
          }
          break;
        }

        case "DYNAMIC_RESOURCE_REGISTERED": {
          if (payload.definition) {
            const def = payload.definition as DynamicResourceDefinition;
            const resource = runtime.ontology.registerResource(def);
            runtime.worldModel.registerResource({ ...resource, ...(payload.resource as Resource | undefined) });
            resourcesRehydrated++;
          }
          break;
        }

        case "ONTOLOGY_UNIT_REGISTERED": {
          runtime.ontology.registerUnit(payload.unit as Parameters<typeof runtime.ontology.registerUnit>[0]);
          break;
        }

        case "ONTOLOGY_TYPE_REGISTERED": {
          runtime.ontology.registerResourceType(payload.resourceType as Parameters<typeof runtime.ontology.registerResourceType>[0]);
          break;
        }

        case "RESOURCE_FUNDED": {
          runtime.worldModel.updateResource(String(payload.resourceId), {
            totalCapacity: Number(payload.newTotalCapacity),
            availableCapacity: Number(payload.newAvailableCapacity),
          });
          break;
        }

        case "RESOURCE_RESERVED": {
          const resourceId = payload.resourceId as string;
          const amount = payload.amount as number;
          const operationId = payload.operationId as string;
          const reservationId = payload.reservationId as string;

          if (resourceId && typeof amount === "number" && operationId) {
            runtime.worldModel.reserve(resourceId, amount, operationId, reservationId);
          }
          break;
        }

        case "OPERATION_PROPOSED": {
          const opId = (payload.opId || payload.operationId) as string;
          const actionName = payload.actionName as string;
          const actor = (payload.actor || {
            id: "system",
            type: "system",
            name: "System Rehydration",
            companyId: runtime.companyId,
            roles: ["system"],
          }) as Actor;
          const input = (payload.input || {}) as Record<string, unknown>;
          const idempotencyKey = payload.idempotencyKey as string | undefined;

          if (opId && actionName) {
            const record: OperationRecord = {
              id: opId,
              companyId: runtime.companyId,
              actionName,
              version: "1.0.0",
              actor,
              state: "proposed",
              input,
              idempotencyKey: idempotencyKey || opId,
              evidence: [],
              events: [
                {
                  timestamp: entry.timestamp,
                  name: "rehydrated_proposed",
                  data: {},
                },
              ],
              createdAt: entry.timestamp,
              updatedAt: entry.timestamp,
            };

            // Inject into internal operations map & idempotency index
            (runtime as any).operations.set(opId, record);
            if (idempotencyKey) {
              (runtime as any).idempotencyIndex.set(idempotencyKey, opId);
            }
            operationsRehydrated++;
          }
          break;
        }

        case "OPERATION_AUTHORIZED": {
          const opId = (payload.opId || payload.operationId) as string;
          const record = (runtime as any).operations.get(opId);
          if (record) {
            record.state = "authorized";
            record.updatedAt = entry.timestamp;
          }
          break;
        }

        case "EXECUTION_STARTED": {
          const opId = (payload.opId || payload.operationId) as string;
          const record = (runtime as any).operations.get(opId);
          if (record) {
            record.state = "executing";
            record.updatedAt = entry.timestamp;
          }
          break;
        }

        case "OPERATION_SETTLED":
        case "OPERATION_VERIFIED": {
          const opId = (payload.opId || payload.operationId) as string;
          const reservationId = payload.reservationId as string | undefined;

          // Commit capacity in world model if a reservation was held
          if (reservationId) {
            const existingRes = runtime.worldModel.getReservation(reservationId);
            if (existingRes && existingRes.status === "locked") {
              runtime.worldModel.commitReservation(reservationId);
            }
          }

          const record = (runtime as any).operations.get(opId);
          if (record) {
            record.state = "verified";
            record.output = payload.result;
            record.updatedAt = entry.timestamp;
          }
          break;
        }

        case "OPERATION_COMPENSATED": {
          const opId = (payload.opId || payload.operationId) as string;
          const reservationId = payload.reservationId as string | undefined;

          // Release locked reservation
          if (reservationId) {
            const existingRes = runtime.worldModel.getReservation(reservationId);
            if (existingRes && existingRes.status === "locked") {
              runtime.worldModel.releaseReservation(reservationId);
            }
          }

          const record = (runtime as any).operations.get(opId);
          if (record) {
            record.state = "compensated";
            record.updatedAt = entry.timestamp;
          }
          break;
        }

        case "OPERATION_REJECTED":
        case "OPERATION_FAILED": {
          const opId = (payload.opId || payload.operationId) as string;
          const reservationId = payload.reservationId as string | undefined;

          if (reservationId) {
            const existingRes = runtime.worldModel.getReservation(reservationId);
            if (existingRes && existingRes.status === "locked") {
              runtime.worldModel.releaseReservation(reservationId);
            }
          }

          const record = (runtime as any).operations.get(opId);
          if (record) {
            record.state = entry.type === "OPERATION_REJECTED" ? "rejected" : "failed";
            record.error = payload.reason as string;
            record.updatedAt = entry.timestamp;
          }
          break;
        }

        case "ACTOR_REGISTERED": {
          if (payload.actor) {
            const act = payload.actor as ActorIdentity;
            (runtime.identity as any).actors.set(act.actorId, JSON.parse(JSON.stringify(act)));
            identitiesRehydrated++;
          }
          break;
        }

        case "ACTOR_UPDATED": {
          const actId = payload.actorId as string;
          const existing = (runtime.identity as any).actors.get(actId);
          if (existing) {
            Object.assign(existing, payload.updates || payload.actor);
            existing.updatedAt = entry.timestamp;
          }
          break;
        }

        case "ACTOR_REMOVED": {
          const actId = payload.actorId as string;
          if (actId) {
            (runtime.identity as any).actors.delete(actId);
          }
          break;
        }

        case "ROLE_DEFINED": {
          if (payload.role) {
            runtime.identity.roleGraph.defineRole(payload.role as RoleNode);
            identitiesRehydrated++;
          }
          break;
        }

        case "ROLE_ASSIGNED": {
          const actId = payload.actorId as string;
          const roleId = payload.roleId as string;
          const actor = (runtime.identity as any).actors.get(actId);
          if (actor && !actor.assignedRoles.includes(roleId)) {
            actor.assignedRoles.push(roleId);
            actor.updatedAt = entry.timestamp;
          }
          break;
        }

        case "ROLE_REMOVED": {
          const actId = payload.actorId as string;
          const roleId = payload.roleId as string;
          const actor = (runtime.identity as any).actors.get(actId);
          if (actor) {
            actor.assignedRoles = actor.assignedRoles.filter((r: string) => r !== roleId);
            actor.updatedAt = entry.timestamp;
          }
          break;
        }

        case "IDENTITY_KEY_BOUND": {
          const actId = payload.actorId as string;
          const actor = (runtime.identity as any).actors.get(actId);
          if (actor) {
            const key: ActorKeyBinding = {
              keyId: payload.keyId as string,
              publicKeyHex: payload.publicKeyHex as string,
              purpose: payload.purpose as any,
              state: "active",
              validFrom: (payload.boundAt as string) || entry.timestamp,
            };
            if (!actor.keys.some((k: any) => k.keyId === key.keyId)) {
              actor.keys.push(key);
            }
          }
          break;
        }

        case "IDENTITY_KEY_REVOKED": {
          const actId = payload.actorId as string;
          const keyId = payload.keyId as string;
          const actor = (runtime.identity as any).actors.get(actId);
          if (actor) {
            const key = actor.keys.find((k: any) => k.keyId === keyId);
            if (key) {
              key.state = "revoked";
              key.revokedAt = (payload.revokedAt as string) || entry.timestamp;
              key.revocationReason = payload.reason as string;
            }
          }
          break;
        }

        case "CORE_SIGNING_KEY_REPLACED": {
          runtime.identity.restoreCommitmentKeyReplacement({
            actorId: payload.actorId as string, retiredKeyId: payload.retiredKeyId as string,
            key: payload.key as ActorKeyBinding, replacedAt: payload.replacedAt as string, proof: payload.proof as string,
          });
          break;
        }

        case "CAPBAC_REVOKED": {
          const tokenId = payload.tokenId as string;
          if (tokenId) {
            (runtime.identity as any).revokedTokens.set(tokenId, {
              revokedAt: (payload.revokedAt as string) || entry.timestamp,
              actorId: payload.revokedBy as string,
              reason: payload.reason as string,
            });
          }
          break;
        }

        case "COMPANY_PROFILE_CREATED":
        case "COMPANY_PROFILE_UPDATED": {
          if (payload.profile) {
            runtime.profile.restoreProfile(payload.profile as CompanyProfile);
          } else if (payload.updates) {
            const current = runtime.profile.getProfile();
            const updates = payload.updates as Partial<CompanyProfile>;
            runtime.profile.restoreProfile({
              ...current,
              ...updates,
              incorporation: { ...current.incorporation, ...updates.incorporation },
              contacts: { ...current.contacts, ...updates.contacts },
              regulatoryIdentifiers: { ...current.regulatoryIdentifiers, ...updates.regulatoryIdentifiers },
              operatingCurrencies: { ...current.operatingCurrencies, ...updates.operatingCurrencies },
              metadata: { ...current.metadata, ...updates.metadata },
              canonicalHash: String(payload.canonicalHash ?? current.canonicalHash),
              updatedAt: String(payload.timestamp ?? entry.timestamp),
            });
          }
          break;
        }

        case "CERTIFICATE_ADDED": {
          if (payload.profile) {
            runtime.profile.restoreProfile(payload.profile as CompanyProfile);
            break;
          }
          if (payload.certificate) {
            const cert = payload.certificate as CompanyCertificate;
            const current = runtime.profile.getProfile();
            if (!current.certificates.some((c) => c.id === cert.id)) {
              current.certificates.push(cert);
              current.canonicalHash = String(payload.canonicalHash ?? current.canonicalHash);
              current.updatedAt = String(payload.timestamp ?? entry.timestamp);
              runtime.profile.restoreProfile(current);
            }
          }
          break;
        }

        case "CERTIFICATE_UPDATED": {
          if (payload.profile) {
            runtime.profile.restoreProfile(payload.profile as CompanyProfile);
            break;
          }
          if (payload.certificateId && payload.updates) {
            const profile = runtime.profile.getProfile();
            profile.certificates = profile.certificates.map((certificate) =>
              certificate.id === payload.certificateId
                ? { ...certificate, ...payload.updates as Partial<CompanyCertificate> }
                : certificate
            );
            profile.canonicalHash = String(payload.canonicalHash ?? profile.canonicalHash);
            profile.updatedAt = String(payload.timestamp ?? entry.timestamp);
            runtime.profile.restoreProfile(profile);
          }
          break;
        }

        case "CERTIFICATE_REMOVED": {
          if (payload.profile) {
            runtime.profile.restoreProfile(payload.profile as CompanyProfile);
            break;
          }
          if (payload.certificateId) {
            const profile = runtime.profile.getProfile();
            profile.certificates = profile.certificates.filter((certificate) => certificate.id !== payload.certificateId);
            profile.canonicalHash = String(payload.canonicalHash ?? profile.canonicalHash);
            profile.updatedAt = String(payload.timestamp ?? entry.timestamp);
            runtime.profile.restoreProfile(profile);
          }
          break;
        }

        case "BILLING_PLAN_UPDATED": {
          if (payload.profile) {
            runtime.profile.restoreProfile(payload.profile as CompanyProfile);
            break;
          }
          if (payload.billing) {
            const current = runtime.profile.getProfile();
            current.billing = payload.billing as any;
            current.canonicalHash = String(payload.canonicalHash ?? current.canonicalHash);
            current.updatedAt = String(payload.timestamp ?? entry.timestamp);
            runtime.profile.restoreProfile(current);
          }
          break;
        }

        case "FILE_CREATE_FILE":
        case "FILE_UPDATE_FILE":
        case "FILE_DELETE_FILE":
        case "FILE_RESTORE_FILE": {
          if (payload.file && runtime.files.applyRehydratedEntity("file", payload)) {
            filesRehydrated++;
          }
          break;
        }

        case "FILE_CREATE_FOLDER":
        case "FILE_UPDATE_FOLDER":
        case "FILE_DELETE_FOLDER": {
          if (payload.folder && runtime.files.applyRehydratedEntity("folder", payload)) {
            filesRehydrated++;
          }
          break;
        }

        case "FILE_SHARE_FILE":
        case "FILE_REVOKE_SHARE": {
          if (payload.share && runtime.files.applyRehydratedEntity("share", payload)) {
            filesRehydrated++;
          }
          break;
        }
      }
    }

    // 5. Populate ledger entries in runtime
    runtime.ledger.setEntries(blocks);

    // 6. Verify mathematical invariant conservation across all reconstructed resources
    runtime.worldModel.checkInvariants();

    const latestBlock = blocks[blocks.length - 1];
    const activeReservations = runtime.worldModel.listReservations({ status: "locked" }).length;

    return {
      companyId: runtime.companyId,
      blocksReplayed: blocks.length,
      resourcesRehydrated,
      operationsRehydrated,
      identitiesRehydrated,
      activeReservations,
      latestSequence: latestBlock.sequence,
      lastBlockHash: latestBlock.hash,
      invariantVerified: true,
      rehydrationTimeMs: Date.now() - startTime,
      filesRehydrated,
    };
  }
}
