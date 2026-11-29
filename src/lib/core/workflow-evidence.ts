import { verifySignature } from "../crypto/keys";
import { buildStatePath } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { WorkflowExecutionRecord, WorkflowState } from "../workflows/types";
import { verifyResourceReceipt } from "./resource-operations";
import type { ResourceOperationEvent, ResourceReceipt } from "./resource-types";

export type WorkflowCheckpointEvidence = {
  sequence: number;
  hash: string;
  timestamp: string;
  state: WorkflowState;
  completedTasks: string[];
  waitingReason?: string;
  interruptedDuring?: WorkflowExecutionRecord["interruptedDuring"];
  lastRecovery?: WorkflowExecutionRecord["lastRecovery"];
};

export interface WorkflowEvidence {
  version: 1;
  companyId: string;
  workflowId: string;
  workflowName: string;
  workflowVersion: string;
  definition?: { finish: "inspect" | "reserve" | "fulfill"; checks: string[] };
  scope: HierarchyScope;
  state: WorkflowState;
  launchedBy: { id: string; name: string };
  signerPublicKey: string;
  ledgerHead: { sequence: number; hash: string };
  checkpoints: WorkflowCheckpointEvidence[];
  receipts: ResourceReceipt[];
  signature: string;
}

export function verifyWorkflowEvidence(value: unknown, trustedPublicKey: string): value is WorkflowEvidence {
  try {
    const { signature, ...evidence } = value as WorkflowEvidence;
    if (evidence.version !== 1 || evidence.signerPublicKey !== trustedPublicKey ||
        evidence.companyId !== evidence.scope.companyId || !verifySignature(evidence, signature, trustedPublicKey)) return false;

    const last = evidence.checkpoints.at(-1);
    if (!last || last.state !== evidence.state || last.sequence > evidence.ledgerHead.sequence ||
        (last.sequence === evidence.ledgerHead.sequence && last.hash !== evidence.ledgerHead.hash)) return false;
    if (evidence.checkpoints.some((checkpoint, index) =>
      index > 0 && checkpoint.sequence <= evidence.checkpoints[index - 1].sequence)) return false;

    let previousSequence = evidence.checkpoints[0].sequence;
    let operationId: string | undefined;
    let approved = false;
    let fulfilled = false;
    for (const receipt of evidence.receipts) {
      if (!verifyResourceReceipt(receipt, trustedPublicKey)) return false;
      const { entry } = receipt;
      const { operation, transition, actor } = entry.payload.event as ResourceOperationEvent;
      if (operation.workflowId !== evidence.workflowId || operation.scope.companyId !== evidence.companyId ||
          buildStatePath(operation.scope) !== buildStatePath(evidence.scope) ||
          operation.requester.id !== evidence.launchedBy.id ||
          entry.sequence <= previousSequence || entry.sequence > evidence.ledgerHead.sequence ||
          (entry.sequence === evidence.ledgerHead.sequence && entry.hash !== evidence.ledgerHead.hash)) return false;

      if (operationId === undefined) {
        if (transition !== "request" || actor.id !== evidence.launchedBy.id) return false;
        operationId = operation.id;
      } else if (operation.id !== operationId || transition === "request") return false;

      if (transition === "approve") {
        if (actor.id === operation.requester.id || actor.id !== operation.approver?.id) return false;
        approved = true;
      }
      if (transition === "fulfill") fulfilled = approved && operation.status === "fulfilled";
      previousSequence = entry.sequence;
    }
    if (evidence.state !== "completed") return true;
    if (evidence.workflowName === "resource-fulfillment") return fulfilled;
    if (!evidence.workflowName.startsWith("scoped-")) return true;
    const definition = evidence.definition;
    if (!definition || !definition.checks.every(name => last.completedTasks.includes(name))) return false;
    if (definition.finish === "inspect") return definition.checks.length > 0 && evidence.receipts.length === 0;
    if (!last.completedTasks.includes("await-approval") || !approved) return false;
    return definition.finish === "reserve" || (definition.finish === "fulfill" && fulfilled);
  } catch {
    return false;
  }
}
