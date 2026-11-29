import { CryptographicLedger, GENESIS_PREVIOUS_HASH, type LedgerEntry } from "../crypto/ledger";
import { MerkleTree } from "../crypto/merkle";
import { verifySignature } from "../crypto/keys";
import { buildStatePath, scopeContains } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import { auditCategories, type AuditCategory, type AuditFilters, type AuditRecord, type ScopedAuditEvidence } from "./audit-types";

export const auditIdentifier = /^[A-Za-z0-9_:-]{1,160}$/;
const digest = /^[a-f0-9]{64}$/;
const actorSubjectEvents = new Set(["ACTOR_REGISTERED", "ACTOR_UPDATED", "ACTOR_REMOVED", "ROLE_ASSIGNED", "ROLE_REMOVED"]);

const categories: Record<string, AuditCategory> = Object.assign(Object.create(null), {
  TENANT_ONBOARDED: "hierarchy", COMPANY_PROFILE_UPDATED: "hierarchy", WORKSPACE_CREATED: "hierarchy",
  WORKSPACE_UPDATED: "hierarchy", WORKSPACE_DELETED: "hierarchy", PROJECT_CREATED: "hierarchy",
  PROJECT_UPDATED: "hierarchy", PROJECT_DELETED: "hierarchy", PROJECT_CHANNELS_UPDATED: "hierarchy",
  ACTOR_REGISTERED: "access", ACTOR_UPDATED: "access", ACTOR_REMOVED: "access", ACTOR_OFFBOARDED: "access",
  CORE_DELEGATION_ISSUED: "access", ROLE_ASSIGNED: "access", ROLE_REMOVED: "access", ROLE_DEFINED: "access", HIERARCHY_ROLE_BOUND: "access",
  HIERARCHY_ROLE_REVOKED: "access", ACTOR_CREDENTIAL_ISSUED: "access", ACTOR_CREDENTIAL_REVOKED: "access",
  ACTOR_CREDENTIAL_ROTATED: "access", ACTOR_SESSION_SIGNED_OUT: "access", ACTOR_SESSION_SIGNED_IN: "access",
  ACTOR_INVITATION_ISSUED: "access", ACTOR_INVITATION_REDEEMED: "access", ACTOR_INVITATION_REVOKED: "access",
  CORE_INBOX_POLICY: "access", CORE_INBOX_ESCALATED: "workflow", CORE_INBOX_ACKNOWLEDGED: "access", CAPBAC_REVOKED: "access",
  CORE_METRIC_ANOMALY: "workflow", CORE_WORKFLOW_PUBLISHED: "workflow", WORKFLOW_CHECKPOINT: "workflow", WORKFLOW_REGISTERED: "workflow", WORKFLOW_DLQ_ENQUEUED: "workflow",
  WORKFLOW_DLQ_RETRIED: "workflow", WORKFLOW_DLQ_DISCARDED: "workflow",
  CORE_APP_RELEASE_PUBLISHED: "app", CORE_APP_INSTALLATION_CHANGED: "app", CORE_APP_INTERFACE_LAUNCHED: "app", CORE_APP_ACTION_INVOKED: "app",
  CORE_RESOURCE_OPERATION: "resource", RESOURCE_REGISTERED: "resource", DYNAMIC_RESOURCE_REGISTERED: "resource",
  RESOURCE_FUNDED: "resource", RESOURCE_RESERVED: "resource", HIERARCHY_QUOTA_ALLOCATED: "resource", HIERARCHY_QUOTA_RECLAIMED: "resource",
  ONTOLOGY_UNIT_REGISTERED: "resource", CORE_APPROVAL_AUDIT: "resource",
  CONTRACT_OBSERVATION_SIGNED: "commitment", CONTRACT_DISPUTED: "commitment", CONTRACT_SLA_BREACHED: "commitment", CONTRACT_DRAFTED: "commitment", CONTRACT_PROPOSED: "commitment", CONTRACT_COUNTERSIGNED: "commitment",
  CONTRACT_ACTIVATED: "commitment", CONTRACT_REISSUED: "commitment", CONTRACT_FULFILLMENT_ANCHORED: "commitment",
  CONTRACT_FULFILLMENT_COMMITTED: "commitment", CONTRACT_BREACH_RECORDED: "commitment",
  CONTRACT_AMENDMENT_PROPOSED: "commitment", CONTRACT_AMENDMENT_COMMITTED: "commitment",
  CONTRACT_CORE_PROPOSAL_DRAFTED: "commitment", CONTRACT_CORE_PROPOSAL_SIGNED: "commitment",
  CONTRACT_CORE_PROPOSAL_WITHDRAWN: "commitment", CONTRACT_TERMINATED: "commitment",
  CONTRACT_CANCELLED: "commitment", CONTRACT_DEADLINE_MISSED: "commitment", CORE_INBOX_DEADLINE: "commitment",
  CORE_HANDOFF_CREATED: "handoff", CORE_HANDOFF_COMPLETED: "handoff", CORE_HANDOFF_CANCELLED: "handoff",
  IDENTITY_KEY_BOUND: "signing", IDENTITY_KEY_REVOKED: "signing", CORE_SIGNING_KEY_REPLACED: "signing",
  CORE_RESTRICTED_AUDIT_RECORD: "retention", CORE_RESTRICTED_AUDIT_RECORD_ACCESSED: "retention",
  CORE_PAYLOAD_REDACTED: "retention", GDPR_REDACTION_COMMITTED: "retention",
});

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function id(value: unknown): string | undefined {
  return typeof value === "string" && auditIdentifier.test(value) ? value : undefined;
}

function scoped(companyId: string, value: unknown): HierarchyScope | undefined {
  const { workspaceId, projectId, companyId: candidateCompany } = object(value);
  if (candidateCompany !== undefined && candidateCompany !== companyId) return;
  if ((workspaceId !== undefined && !id(workspaceId)) || (projectId !== undefined && (!id(projectId) || !workspaceId))) return;
  return { companyId, level: projectId ? "project" : workspaceId ? "workspace" : "company", workspaceId: id(workspaceId), projectId: id(projectId) };
}

/** Project only known structural fields. Payloads can contain access secrets, contact data or private workflow inputs. */
function projectionState() {
  return { destinations: new Map<string, HierarchyScope>(), workflows: new Map<string, HierarchyScope>(), contracts: new Map<string, HierarchyScope>(), projects: new Map<string, HierarchyScope>() };
}

export function projectAuditRecords(entries: readonly LedgerEntry[], companyId: string, { workflows, contracts, projects, destinations } = projectionState()) {
  const records: Array<{ record: AuditRecord; destination?: HierarchyScope }> = [];
  for (const { sequence, type, timestamp, hash, previousHash, payloadHash, payload } of entries) {
    const name = type.toUpperCase();
    if (name === "CORE_SCOPE_CATCHUP_CURSOR") continue;
    const category = categories[name] ?? (/^FILE_[A-Z_]{1,60}$/.test(name) ? "file" : "system");
    const event = object(payload.event);
    const run = object(payload.record);
    const operation = object(event.operation);
    const contract = object(payload.contract);
    const binding = object(payload.binding);
    const workspace = object(payload.workspace);
    const project = object(payload.project);
    const credential = object(payload.credential);
    const invite = object(payload.invite);
    const workflowId = id(payload.workflowId ?? operation.workflowId);
    const contractId = id(payload.contractId ?? event.contractId);
    let scope: HierarchyScope | undefined;
    if (category === "system") scope = { companyId, level: "company" };
    else if (category === "commitment" && !payload.workspaceId && !payload.projectId) {
      scope = contractId && contracts.get(contractId) || scoped(companyId, contract.metadata ?? payload);
    } else if (category === "workflow" && workflowId && name !== "WORKFLOW_CHECKPOINT") {
      scope = workflows.get(workflowId) ?? scoped(companyId, payload);
    } else if (name === "PROJECT_DELETED" && !payload.workspaceId) {
      const deleted = id(payload.projectId);
      scope = deleted ? projects.get(deleted) : undefined;
    } else {
      scope = scoped(companyId, operation.scope ?? event.scope ?? payload.scope ?? binding.scope ?? run.scope ?? {
        companyId: payload.companyId ?? project.companyId ?? workspace.companyId,
        workspaceId: payload.workspaceId ?? project.workspaceId ?? workspace.id,
        projectId: payload.projectId ?? project.id,
      });
    }
    if (!scope) continue;
    const destination = name === "CORE_RESOURCE_OPERATION" && operation.destination !== undefined
      ? scoped(companyId, operation.destination) : name === "CORE_INBOX_ESCALATED" && event.kind === "approval_escalated"
        ? destinations.get(String(event.sourceId)) : undefined;
    if (name === "CORE_RESOURCE_OPERATION" && operation.destination !== undefined && !destination) continue;
    if (destination && name === "CORE_RESOURCE_OPERATION" && id(operation.id)) destinations.set(String(operation.id), destination);
    if (scope.projectId) projects.set(scope.projectId, scope);
    if (workflowId && name === "WORKFLOW_CHECKPOINT") workflows.set(workflowId, scope);
    if (contractId && category === "commitment") contracts.set(contractId, scope);

    const actor = object(payload.actor);
    const roleSubject = actorSubjectEvents.has(name);
    const actorId = category === "system" ? undefined : id(
      object(event.actor).id ?? event.actorId ?? payload.issuedBy ?? payload.revokedBy ?? payload.rotatedBy ?? payload.offboardedBy ??
      object(run.lastRecovery).actorId ?? object(run.launchedBy).id ?? object(payload.params).actorId ?? binding.assignedBy ??
      payload.proposerActorId ?? payload.counterpartyActorId ?? payload.requestedBy ?? object(payload.updatedBy).id ??
      object(object(payload.definition).metadata).createdBy ?? (roleSubject ? payload.changedBy : payload.actorId),
    );
    const subjectActorId = category === "access" || category === "signing" ? id(
      payload.subjectActorId ?? credential.actorId ?? invite.actorId ?? binding.actorId ?? actor.actorId ??
      (roleSubject || payload.issuedBy || payload.revokedBy || payload.rotatedBy || payload.offboardedBy ? payload.actorId : undefined),
    ) : category === "handoff" ? id(payload.recipientId) : undefined;
    const traces = category === "system" ? [] : [
      operation.id, operation.delegationId, object(payload.token).tokenId, workflowId, contractId, payload.replacementContractId, payload.commitmentId, event.termId, payload.proposalId, payload.operationId,
      payload.resourceId, operation.resourceId, object(payload.params).resourceId, object(payload.resource).id,
      payload.fileId, payload.folderId, payload.recordId, payload.inviteId, payload.credentialId, payload.dlqId, payload.handoffId,
      payload.replacementId, credential.id, invite.id, payload.keyId, payload.retiredKeyId, object(payload.key).keyId,
      payload.installationId, payload.releaseId,
      payload.reportId, payload.bindingId, binding.bindingId, payload.roleId, binding.roleId, scope.workspaceId, scope.projectId,
    ];
    const status = name === "CORE_RESOURCE_OPERATION" ? id(event.transition) : category === "workflow"
      ? id(payload.state) : category === "commitment" ? id(event.phase ?? payload.state ?? contract.state)
      : category === "file" || category === "app" ? id(payload.status) : name === "CORE_PAYLOAD_REDACTED" ? id(event.reason) : undefined;
    const action = id(payload.actionName) ?? type;
    const footprintKeys = ["EXECUTION_STARTED", "FILE_OCC_CONFLICT", "OPERATION_OCC_CONFLICT"].includes(name)
      ? [...new Set([payload.readKeys, payload.writeKeys].flatMap((keys) =>
          Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : []))]
      : [];
    records.push({ destination, record: { action, footprintKeys,
      sequence, type, timestamp, hash, previousHash, payloadHash, scope, category, actorId, subjectActorId,
      traceIds: [...new Set(traces.map(id).filter((value): value is string => Boolean(value)))], status,
    } });
  }
  return records;
}

type ProjectionRow = ReturnType<typeof projectAuditRecords>[number];
const activityCache = new WeakMap<CryptographicLedger, {
  count: number; hash: string; state: ReturnType<typeof projectionState>; byScope: Map<string, ProjectionRow[]>;
}>();

export function recentScopeActivity(ledger: CryptographicLedger, scope: HierarchyScope, canSee: (destination: HierarchyScope) => boolean) {
  let cache = activityCache.get(ledger);
  if (!cache || (cache.count && ledger.hashAt(cache.count - 1) !== cache.hash)) {
    cache = { count: 0, hash: "", state: projectionState(), byScope: new Map() };
    activityCache.set(ledger, cache);
  }
  while (cache.count < ledger.length) {
    const entry = ledger.getEntry(cache.count)!;
    for (const row of projectAuditRecords([entry], scope.companyId, cache.state)) {
      if (row.record.category === "retention" || row.record.category === "handoff") continue;
      const key = buildStatePath(row.record.scope);
      const list = cache.byScope.get(key) ?? [];
      list.push(row); cache.byScope.set(key, list);
    }
    cache.count++; cache.hash = entry.hash;
  }
  const list = cache.byScope.get(buildStatePath(scope)) ?? [];
  const result = [];
  for (let i = list.length - 1; i >= 0 && result.length < 50; i--) {
    const { record, destination } = list[i];
    if (destination && !canSee(destination)) continue;
    const { sequence, type, timestamp, hash } = record;
    result.push({ sequence, type, timestamp, hash });
  }
  return result;
}

export function matchesAudit(record: AuditRecord, scope: HierarchyScope, rollup: boolean, filters: AuditFilters): boolean {
  return scopeContains(scope, record.scope) && (rollup || scope.level === record.scope.level) &&
    (filters.sequence === undefined || filters.sequence === record.sequence) &&
    (!filters.action || filters.action === record.action || filters.action === record.type) &&
    (!filters.footprintKey || record.footprintKeys?.includes(filters.footprintKey) === true) &&
    (!filters.category || filters.category === record.category) &&
    (!filters.actorId || filters.actorId === record.actorId || filters.actorId === record.subjectActorId) &&
    (!filters.traceId || record.traceIds.includes(filters.traceId)) &&
    (!filters.from || Date.parse(record.timestamp) >= Date.parse(filters.from)) &&
    (!filters.to || Date.parse(record.timestamp) <= Date.parse(filters.to));
}

/** Verify the signer, filter membership, and original ledger links carried by a signed selection. */
export function verifyScopedAuditEvidence(value: unknown, trustedKey: string): value is ScopedAuditEvidence {
  try {
    const { signature, ...report } = value as ScopedAuditEvidence;
    if (report.kind !== "scoped-audit" || (report.version !== 1 && report.version !== 2) || report.signerPublicKey !== trustedKey ||
        !verifySignature(report, signature, trustedKey)) return false;
    const { scope, filters, ledgerHead, entries, totalMatches, limit, offset, order } = report;
    if (report.companyId !== scope.companyId || scoped(report.companyId, scope)?.level !== scope.level ||
        typeof report.rollup !== "boolean" || !Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(totalMatches) || totalMatches < 0 ||
        (order !== "asc" && order !== "desc") || !Number.isSafeInteger(ledgerHead.sequence) || ledgerHead.sequence < 0 ||
        !digest.test(ledgerHead.hash) || entries.length !== Math.min(limit, Math.max(0, totalMatches - offset))) return false;
    if (report.version === 2 && (!report.merkle || !digest.test(report.merkle.root) ||
        report.merkle.proofs.length !== entries.length)) return false;
    for (let index = 0; index < entries.length; index++) {
      if (report.version === 2) {
        const { root, proofs } = report.merkle!;
        const proof = proofs[index];
        if (proof.index !== entries[index].sequence || proof.leaf !== entries[index].hash ||
            proof.path.length !== Math.ceil(Math.log2(ledgerHead.sequence + 1)) ||
            proof.path.some((sibling, layer) => !digest.test(sibling.hash) ||
              sibling.position !== (Math.floor(proof.index / (2 ** layer)) % 2 === 1 ? "left" : "right")) ||
            !MerkleTree.verifyProof(proof, root)) return false;
      }
      const entry = entries[index];
      const prior = entries[index - 1];
      if (!Number.isSafeInteger(entry.sequence) || entry.sequence < 0 || entry.sequence > ledgerHead.sequence ||
          !Object.hasOwn(auditCategories, entry.category) || scoped(scope.companyId, entry.scope)?.level !== entry.scope.level ||
          !matchesAudit(entry, scope, report.rollup, filters) || !Number.isFinite(Date.parse(entry.timestamp)) ||
          !digest.test(entry.previousHash) || !digest.test(entry.payloadHash) ||
          (entry.sequence === 0 && entry.previousHash !== GENESIS_PREVIOUS_HASH) ||
          (entry.sequence === ledgerHead.sequence && entry.hash !== ledgerHead.hash) ||
          entry.hash !== CryptographicLedger.computeEntryHash(entry.previousHash, entry.sequence, entry.timestamp, entry.type, entry.payloadHash)) return false;
      if (prior) {
        const older = order === "asc" ? prior : entry;
        const newer = order === "asc" ? entry : prior;
        if (older.sequence >= newer.sequence || (newer.sequence === older.sequence + 1 && newer.previousHash !== older.hash)) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}
