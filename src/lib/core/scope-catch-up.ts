import type { LedgerEntry } from "../crypto/ledger";
import type { ExecutableContract } from "../contracts/types";
import { FileForbiddenError, FileNotFoundError } from "../files/errors";
import { buildStatePath, scopeContains } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import type { WorkflowExecutionRecord } from "../workflows/types";
import { can, CoreError, type Principal } from "./authority";
import { canReadResourceOperation } from "./resource-access";
import type { ResourceOperationEvent } from "./resource-types";
import type { ScopeCatchUpCommand, ScopeCatchUpItem, ScopeCatchUpPage } from "./scope-catch-up-types";

const cursorEvent = "CORE_SCOPE_CATCHUP_CURSOR";
export const catchUpPageSize = 5;

const decisions = {
  approve: ["Capacity request approved", "The reviewer reserved the requested capacity."],
  reject: ["Capacity request rejected", "The decision closed the request without a reservation."],
  fulfill: ["Capacity operation completed", "The approved capacity change took effect."],
  release: ["Reservation released", "The released capacity became available again."],
  withdraw: ["Capacity request withdrawn", "The requester closed the request before approval."],
} as const;

const workflowOutcomes = {
  completed: ["Workflow completed", "The workflow finished its recorded steps."],
  failed: ["Workflow failed", "A task failed before the workflow could finish."],
  compensated: ["Workflow rolled back", "The workflow reversed its recorded changes after a failure."],
  cancelled: ["Workflow cancelled", "The workflow ended before all steps could finish."],
} as const;

const commitmentOutcomes = {
  CONTRACT_ACTIVATED: ["Commitment activated", "The signed commitment moved into execution."],
  CONTRACT_AMENDMENT_COMMITTED: ["Commitment amended", "Both parties approved an updated agreement."],
  CONTRACT_CANCELLED: ["Commitment cancelled", "A signing party cancelled the commitment before activation."],
  CONTRACT_DEADLINE_MISSED: ["Commitment deadline missed", "The recorded deadline passed before fulfillment."],
  CONTRACT_FULFILLMENT_COMMITTED: ["Commitment fulfillment recorded", "The commitment recorded evidence of fulfillment."],
  CONTRACT_TERMINATED: ["Commitment terminated", "Both parties agreed to end the commitment."],
} as const;

type Description = Omit<ScopeCatchUpItem, "id" | "timestamp">;
type Cursor = { sequence: number; hash: string; updatedAt: string };

function cursor(runtime: ManagedCompanyRuntime, principal: Principal, scope: HierarchyScope): Cursor | undefined {
  const entry = runtime.ledger.getEntries({ types: [cursorEvent] }).findLast(({ payload }) =>
    payload.actorId === principal.actorId && payload.companyId === scope.companyId &&
    payload.workspaceId === scope.workspaceId && payload.projectId === scope.projectId);
  if (!entry) return;
  const { throughSequence, throughHash } = entry.payload;
  if (typeof throughSequence !== "number" || !Number.isSafeInteger(throughSequence) || throughSequence < 0 ||
      throughSequence >= entry.sequence || typeof throughHash !== "string" ||
      runtime.ledger.hashAt(throughSequence) !== throughHash) {
    throw new CoreError("This catch-up checkpoint could not be verified.", 409);
  }
  return { sequence: throughSequence, hash: throughHash, updatedAt: entry.timestamp };
}

function isVisible(runtime: ManagedCompanyRuntime, principal: Principal, selection: HierarchyScope, scope: HierarchyScope) {
  return scopeContains(selection, scope) && can(runtime, principal, "core:view", scope);
}

function describe(
  runtime: ManagedCompanyRuntime, principal: Principal, selection: HierarchyScope, entry: LedgerEntry,
): Description | undefined {
  if (entry.type === "CORE_RESOURCE_OPERATION") {
    const event = entry.payload.event as ResourceOperationEvent | undefined;
    if (!event || event.transition === "request" || !Object.hasOwn(decisions, event.transition) ||
        !scopeContains(selection, event.operation.scope) || !canReadResourceOperation(runtime, principal, event.operation)) return;
    const { operation, transition } = event;
    const [title, outcome] = decisions[transition];
    return {
      title, detail: operation.note?.trim() || outcome, scope: operation.scope,
      subject: `${operation.amount} ${operation.unit} of ${operation.resourceName}`,
      source: "operation", sourceId: operation.id,
    };
  }

  if (entry.type === "WORKFLOW_CHECKPOINT") {
    const execution = entry.payload.record as WorkflowExecutionRecord | undefined;
    if (!execution?.scope ||
        !isVisible(runtime, principal, selection, execution.scope)) return;
    const outcome = execution.state === "paused" && execution.failedTaskName
      ? ["Workflow needs attention", "A task failed and the workflow is waiting for review."]
      : Object.hasOwn(workflowOutcomes, execution.state) ? workflowOutcomes[execution.state as keyof typeof workflowOutcomes] : undefined;
    if (!outcome) return;
    const [title, detail] = outcome;
    return {
      title, detail, scope: execution.scope,
      subject: runtime.resourceWorkflow.published(execution.workflowName)?.displayName ?? execution.workflowName.replaceAll("-", " "),
      source: "workflow", sourceId: execution.workflowId,
    };
  }

  if (entry.type === "FILE_CREATE_FILE" || entry.type === "FILE_UPDATE_FILE") {
    const { scope, fileId, version, status } = entry.payload as {
      scope?: HierarchyScope; fileId?: string; version?: number; status?: string;
    };
    if (!scope || !fileId || status !== "allowed" || !isVisible(runtime, principal, selection, scope) ||
        !can(runtime, principal, "files:read", scope)) return;
    try {
      const file = runtime.files.getFile(fileId, {
        actorId: principal.actorId, companyId: runtime.companyId, enforceScopedRoles: true,
      });
      if (file.deletedAt || buildStatePath(file.scope) !== buildStatePath(scope)) return;
      const created = entry.type === "FILE_CREATE_FILE";
      return {
        scope, title: created ? "File added" : "File updated", subject: file.name,
        detail: created ? "The file became available in this scope." :
          typeof version === "number" ? `Version ${version} was saved.` : "A new version was saved.",
        source: "file", sourceId: fileId, folderId: file.parentFolderId ?? undefined,
      };
    } catch (error) {
      if (error instanceof FileForbiddenError || error instanceof FileNotFoundError) return;
      throw error;
    }
  }

  if (!Object.hasOwn(commitmentOutcomes, entry.type)) return;
  const contract = entry.payload.contract as ExecutableContract | undefined;
  const metadata = contract?.metadata;
  if (!contract || metadata?.coreCommitment !== true || metadata.companyId !== runtime.companyId) return;
  const { workspaceId, projectId } = metadata;
  if (typeof workspaceId !== "string" || (projectId !== undefined && typeof projectId !== "string")) return;
  const scope: HierarchyScope = { level: projectId ? "project" : "workspace", companyId: runtime.companyId, workspaceId, projectId };
  if (!isVisible(runtime, principal, selection, scope)) return;
  const [title, detail] = commitmentOutcomes[entry.type as keyof typeof commitmentOutcomes];
  return {
    scope, title, detail, subject: typeof metadata.title === "string" ? metadata.title : "Commitment",
    source: "commitment", sourceId: contract.id,
  };
}

function pendingChanges(runtime: ManagedCompanyRuntime, principal: Principal, scope: HierarchyScope, through: number) {
  const pending: Array<{ item: ScopeCatchUpItem; entry: LedgerEntry }> = [];
  const head = runtime.ledger.length;
  for (let sequence = through + 1; sequence < head && pending.length <= catchUpPageSize; sequence++) {
    const entry = runtime.ledger.getEntry(sequence);
    if (!entry) continue;
    const description = describe(runtime, principal, scope, entry);
    if (description) pending.push({ entry, item: { ...description, id: entry.hash, timestamp: entry.timestamp } });
  }
  return pending;
}

export function readScopeCatchUp(runtime: ManagedCompanyRuntime, principal: Principal, scope: HierarchyScope): ScopeCatchUpPage {
  const saved = cursor(runtime, principal, scope);
  const pending = saved ? pendingChanges(runtime, principal, scope, saved.sequence) : [];
  return {
    since: saved?.updatedAt ?? null,
    items: pending.slice(0, catchUpPageSize).map(({ item }) => item),
    hasMore: pending.length > catchUpPageSize,
  };
}

/** The caller serializes this with resource mutations and checks current scope authority. */
export async function advanceScopeCatchUp(
  runtime: ManagedCompanyRuntime, principal: Principal, scope: HierarchyScope,
  command: ScopeCatchUpCommand,
) {
  const saved = cursor(runtime, principal, scope);
  if (command.action === "start" && saved) return;
  let through: LedgerEntry;
  if (command.action === "start") {
    through = runtime.ledger.getLatestEntry();
  } else {
    if (saved && saved.hash === command.ids.at(-1)) return;
    const pending = saved ? pendingChanges(runtime, principal, scope, saved.sequence) : [];
    const last = pending[command.ids.length - 1]?.entry;
    if (!last || !command.ids.every((id, index) => id === pending[index]?.item.id)) {
      throw new CoreError("The activity changed. Refresh your catch-up before continuing.", 409);
    }
    through = last;
  }
  await runtime.ledger.appendDurable(cursorEvent, {
    ...scope, actorId: principal.actorId, throughSequence: through.sequence, throughHash: through.hash,
  });
}
