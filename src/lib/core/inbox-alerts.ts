import { canReadResourceOperation } from "./resource-access";
import { hashCanonical } from "../crypto/hasher";
import { scopeContains } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { can, type Principal } from "./authority";
import { deadlineRelevant } from "./inbox-deadlines";
import type { CoreInboxAlert } from "./inbox-types";
import { resourceWorkflowDefinition } from "./resource-workflow";

export function listCoreInboxAlerts(
  runtime: ManagedCompanyRuntime, actor: Principal, scope: HierarchyScope, rollup: boolean,
): CoreInboxAlert[] {
  const inScope = (candidate: HierarchyScope) => scopeContains(scope, candidate) &&
    (rollup || candidate.level === scope.level) && can(runtime, actor, "core:view", candidate);
  const isManager = (candidate: HierarchyScope) => actor.category === "human" && can(runtime, actor, "core:manage", candidate);
  const escalationRecipient = (candidate: HierarchyScope) => isManager(candidate) ||
    (actor.category === "human" && runtime.inboxDeadlines.policy(candidate).policy.escalateTo === "reviewers" && can(runtime, actor, "core:approve", candidate));
  const readAt = (id: string) => runtime.inboxAcknowledgments.get(actor.actorId, id);
  const alerts: CoreInboxAlert[] = [];
  const visibleRuns = runtime.workflows.listExecutions((run) =>
    Boolean(run.scope && inScope(run.scope) && (run.launchedBy?.id === actor.actorId || isManager(run.scope))));

  for (const run of visibleRuns) {
    if (!run.scope) continue;
    const title = run.workflowName === resourceWorkflowDefinition.name ? resourceWorkflowDefinition.displayName : runtime.resourceWorkflow.published(run.workflowName)?.displayName ?? run.workflowName;
    if (run.state === "completed" && run.lastRecovery && run.completedAt) {
      const id = `workflow_recovered:${hashCanonical([run.workflowId, run.completedAt])}`;
      alerts.push({
        id, kind: "workflow_recovered", scope: run.scope, title, workflowId: run.workflowId,
        createdAt: run.completedAt, acknowledgedAt: readAt(id), resolved: true,
      });
    } else if (run.state === "failed" || run.state === "compensated" || (run.state === "paused" && run.error)) {
      const failure = Object.values(run.tasks).filter(({ status }) => status === "failed" || status === "compensation_failed")
        .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))[0];
      const createdAt = failure?.completedAt ?? run.lastRecovery?.requestedAt ?? run.completedAt ?? run.startedAt;
      const id = `workflow_failed:${hashCanonical([run.workflowId, createdAt, failure?.attemptCount ?? 0, run.interruptedDuring ?? null])}`;
      alerts.push({
        id, kind: "workflow_failed", scope: run.scope, title, workflowId: run.workflowId,
        createdAt, acknowledgedAt: readAt(id), resolved: run.state === "compensated", detail: run.error,
      });
    }
  }

  const latestNotice = new Map<string, CoreInboxAlert>();
  const byPriority = runtime.inboxDeadlines.list()
    .sort((a, b) => b.effectiveAt.localeCompare(a.effectiveAt) || b.recordedAt.localeCompare(a.recordedAt) || b.id.localeCompare(a.id));
  for (const event of byPriority) {
    if (!inScope(event.scope)) continue;
    const key = JSON.stringify([event.contractId, event.termId]);
    if (latestNotice.has(key)) continue;
    const contract = runtime.contracts.getContract(event.contractId);
    if (!contract) continue;
    const proposed = contract.parties.some(({ role, signedAt }) => role === "proposer" && signedAt);
    const party = contract.parties.some(({ role, actorId }) => actorId === actor.actorId && (proposed || role === "proposer"));
    if (!party && (event.phase !== "commitment_escalated" || !escalationRecipient(event.scope))) continue;
    const term = contract.commitments.find(({ id }) => id === event.termId);
    if (term && term.dueDate !== event.dueDate) continue;
    latestNotice.set(key, {
      id: event.id, kind: event.phase, scope: event.scope, contractId: event.contractId,
      title: typeof contract.metadata?.title === "string" ? contract.metadata.title : "Commitment",
      createdAt: event.recordedAt, dueDate: event.dueDate, acknowledgedAt: readAt(event.id),
      resolved: !term || !deadlineRelevant(contract, term),
    });
  }

  for (const event of runtime.inboxDeadlines.listEscalations()) {
    if (!inScope(event.scope) || !escalationRecipient(event.scope)) continue;
    const base = { id: event.id, scope: event.scope, createdAt: event.createdAt, acknowledgedAt: readAt(event.id) };
    if (event.kind === "approval_escalated") {
      const op = runtime.resourceOperations.get(event.sourceId);
      if (op && canReadResourceOperation(runtime, actor, op)) alerts.push({ ...base, kind: event.kind, operationId: op.id,
        title: op.resourceName, resolved: op.status !== "requested" });
    } else {
      const run = runtime.workflows.getExecution(event.sourceId);
      if (run) alerts.push({ ...base, kind: event.kind, workflowId: run.workflowId, title: run.workflowName,
        resolved: run.state !== "failed" && !(run.state === "paused" && run.error) });
    }
  }
  for (const event of runtime.inboxDeadlines.listAnomalies()) {
    if (inScope(event.scope) && isManager(event.scope)) alerts.push({ ...event, kind: "metric_anomaly",
      title: "Unusual " + event.metric, detail: `${event.observed} in five minutes; upper threshold ${event.upper.toFixed(2)}.`,
      acknowledgedAt: readAt(event.id), resolved: true });
  }
  alerts.push(...latestNotice.values());
  return alerts.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}
