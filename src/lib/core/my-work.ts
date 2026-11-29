import { scopeParams } from "../hierarchy/scope-links";
import { scopeContains } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { can, type Principal } from "./authority";
import { commitmentActionState, commitmentEvidenceAnchors, eligibleCommitmentEvidence, scopeIsActive, usableKeys } from "./commitment-access";
import { handoffHref } from "./handoff-types";
import { commitmentScope } from "./inbox-deadlines";
import type { MyWorkItem, MyWorkKind } from "./my-work-types";
import { canReadResourceOperation, resourceOperationActions } from "./resource-access";
import { resourceWorkflowDefinition } from "./resource-workflow";
import { canRecoverWorkflow } from "./workflow-access";

const priority: Record<MyWorkKind, number> = { approval: 1, recovery: 2, handoff: 3, commitment: 4, reservation: 5 };
const dayMs = 86_400_000;

function recordHref(path: string, scope: HierarchyScope, key: string, id: string) {
  const query = scopeParams(scope);
  query.set(key, id);
  return `${path}?${query}`;
}

export function listMyWork(
  runtime: ManagedCompanyRuntime, principal: Principal, selection: HierarchyScope, rollup: boolean, now = Date.now(),
): MyWorkItem[] {
  const withinSelection = (scope: HierarchyScope) => scopeContains(selection, scope) && (rollup || selection.level === scope.level);
  const inScope = (scope: HierarchyScope) => withinSelection(scope) && can(runtime, principal, "core:view", scope);
  const items: MyWorkItem[] = [];
  const operations = runtime.resourceOperations.list();
  for (const operation of operations) {
    const { id, scope, resourceName, reason, createdAt } = operation;
    if (!withinSelection(scope) || !canReadResourceOperation(runtime, principal, operation)) continue;
    const controls = resourceOperationActions(runtime, principal, operation);
    const canFinalize = controls.canComplete && !operation.workflowId && operation.requester.id === principal.actorId;
    if (!controls.canReview && !canFinalize) continue;
    const kind = controls.canReview ? "approval" : "reservation";
    items.push({
      id: `${kind}:${id}`, kind, scope, title: resourceName, detail: reason,
      action: controls.canReview ? "Review request" : operation.destination
        ? scopeIsActive(runtime, operation.destination) ? "Complete transfer" : "Release capacity"
        : "Record capacity use",
      href: recordHref("/operations", scope, "operationId", id),
      createdAt: controls.canReview ? createdAt : operation.updatedAt,
    });
  }

  const recoverable = runtime.workflows.listExecutions((run) =>
    Boolean(run.scope && withinSelection(run.scope) && canRecoverWorkflow(runtime, principal, run) &&
      runtime.resourceWorkflow.canAdvance(run)));
  for (const run of recoverable) {
    if (!run.scope) continue;
    const title = run.workflowName === resourceWorkflowDefinition.name ? resourceWorkflowDefinition.displayName
      : runtime.resourceWorkflow.published(run.workflowName)?.displayName ?? run.workflowName;
    items.push({
      id: `recovery:${run.workflowId}`, kind: "recovery", scope: run.scope, title,
      action: "Recover workflow", href: recordHref("/automations", run.scope, "workflowId", run.workflowId),
      createdAt: run.lastRecovery?.requestedAt ?? run.startedAt,
    });
  }

  const company: HierarchyScope = { level: "company", companyId: selection.companyId };
  for (const handoff of runtime.teamHandoffs.listVisible(principal, company, "assigned", "open")) {
    if (!withinSelection(handoff.scope)) continue;
    items.push({
      id: `handoff:${handoff.id}`, kind: "handoff", scope: handoff.scope, title: handoff.nextStep,
      action: "Open handoff", detail: `Assigned by ${handoff.author.name}`,
      href: handoffHref(handoff), createdAt: handoff.createdAt,
    });
  }

  const signingKeys = usableKeys(runtime.identity.getActor(principal.actorId));
  const anchored = commitmentEvidenceAnchors(runtime);
  const fulfilled = operations.filter((operation) =>
    operation.status === "fulfilled" && !operation.destination && operation.requester.id === principal.actorId);
  for (const contract of runtime.contracts.listContracts()) {
    const scope = commitmentScope(runtime.companyId, contract);
    const term = contract.commitments[0];
    if (!scope || !term || !inScope(scope) || !contract.parties.some(({ actorId }) => actorId === principal.actorId)) continue;
    const liveTerms = Date.parse(term.dueDate) > now;
    // Expiration is enforced by the commitment service. Keep this read projection current between sweeps.
    if (!liveTerms && ["draft", "proposed", "countersigned", "active"].includes(contract.state)) continue;
    const { member, party, canActivate, canReissue, pending, proposalSigner } = commitmentActionState(runtime, principal, scope, contract);
    let action: string;
    let dueAt = liveTerms ? term.dueDate : undefined;
    let createdAt = contract.createdAt;
    if (pending && proposalSigner) {
      const change = pending.kind === "amendment" ? "amendment" : "termination";
      action = pending.state === "draft" ? `Sign ${change} proposal` : `Countersign ${change}`;
      if (pending.kind === "amendment") dueAt = pending.terms.dueDate;
      createdAt = pending.createdAt;
    } else if (party) action = party.role === "proposer" ? "Sign and send commitment" : "Countersign commitment";
    else if (canActivate) action = "Activate commitment";
    else if (canReissue) action = "Reissue commitment draft";
    else if (member && contract.state === "active") {
      const metrics = contract.slaTerms.filter((rule) => rule.evidenceType === "counterparty_observation");
      const observations = metrics.length > 0 ? runtime.contracts.observations(contract) : [];
      const needsMeasurement = metrics.some(({ metric }) => !observations.some((observed) => observed.metric === metric));
      if (member.role === "counterparty" && needsMeasurement && signingKeys.length) action = "Sign service measurements";
      else if (!needsMeasurement && eligibleCommitmentEvidence(contract, scope, principal.actorId, fulfilled, anchored).length) {
        action = "Submit fulfillment proof";
      } else continue;
    } else continue;

    items.push({
      id: `commitment:${contract.id}`, kind: "commitment", scope,
      title: typeof contract.metadata?.title === "string" ? contract.metadata.title : "Commitment",
      action, href: recordHref("/commitments", scope, "commitmentId", contract.id), dueAt, createdAt,
    });
  }

  const due = (item: MyWorkItem) => item.dueAt ? Date.parse(item.dueAt) : Number.MAX_SAFE_INTEGER;
  const rank = (item: MyWorkItem) => due(item) <= now + dayMs ? 0 : priority[item.kind];
  return items.sort((left, right) => rank(left) - rank(right) || due(left) - due(right) ||
    left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
}
