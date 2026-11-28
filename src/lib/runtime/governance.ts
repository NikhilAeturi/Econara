import { randomUUID } from "node:crypto";
import {
  Actor,
  OperationContract,
  ApprovalRequest,
  GovernanceDecision,
} from "../kernel/types";
import { UnauthorizedError } from "../kernel/errors";
import { RuntimeEventBus } from "./events";

export class GovernanceEngine {
  public readonly companyId: string;
  private approvalQueue = new Map<string, ApprovalRequest>(); // operationId -> ApprovalRequest
  private spendingLimits = new Map<string, number>(); // role/actorId -> max amount
  private eventBus?: RuntimeEventBus;

  constructor(companyId: string, eventBus?: RuntimeEventBus) {
    this.companyId = companyId;
    this.eventBus = eventBus;
  }

  public setEventBus(eventBus: RuntimeEventBus): void {
    this.eventBus = eventBus;
  }

  public setSpendingLimit(identifier: string, limit: number): void {
    this.spendingLimits.set(identifier, limit);
  }

  public evaluateRequest(
    contract: OperationContract,
    input: any,
    actor: Actor
  ): GovernanceDecision {
    const policy = contract.policy;

    // 1. Role verification for requester
    if (
      policy.whoMayRequest?.requiredRoles &&
      policy.whoMayRequest.requiredRoles.length > 0
    ) {
      const hasRole = policy.whoMayRequest.requiredRoles.some((r) =>
        actor.roles.includes(r)
      );
      if (!hasRole) {
        return {
          allowed: false,
          requiresApproval: false,
          reason: `Actor "${actor.name}" lacks required role: ${policy.whoMayRequest.requiredRoles.join(", ")}`,
        };
      }
    }

    // 2. Custom policy trigger check
    if (
      policy.requiresHumanApproval &&
      policy.requiresHumanApproval(input, actor)
    ) {
      return {
        allowed: true,
        requiresApproval: true,
        reason: "Explicit policy rule triggered human approval requirement.",
        ruleTriggered: "requiresHumanApproval",
      };
    }

    // 3. Autonomous spending limit check
    let threshold = policy.whoMayRequest?.maxAutonomousAmount;
    if (threshold === undefined) {
      // Check actor-specific or role-specific limits registered in engine
      for (const role of actor.roles) {
        if (this.spendingLimits.has(role)) {
          threshold = Math.max(threshold ?? 0, this.spendingLimits.get(role)!);
        }
      }
      if (this.spendingLimits.has(actor.id)) {
        threshold = this.spendingLimits.get(actor.id);
      }
    }

    if (threshold !== undefined) {
      const amount =
        typeof input?.amount === "number"
          ? input.amount
          : typeof input?.budget === "number"
          ? input.budget
          : undefined;

      if (amount !== undefined && amount > threshold) {
        return {
          allowed: true,
          requiresApproval: true,
          reason: `Requested amount (${amount}) exceeds autonomous threshold (${threshold}).`,
          ruleTriggered: "spending_limit_exceeded",
        };
      }
    }

    return { allowed: true, requiresApproval: false };
  }

  public submitApproval(params: {
    operationId: string;
    requester: Actor;
    actionName: string;
    input: unknown;
    timeoutMs?: number;
    amount?: number;
    resourceId?: string;
    reason?: string;
  }): ApprovalRequest {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const expiresAt = params.timeoutMs
      ? new Date(Date.now() + params.timeoutMs).toISOString()
      : undefined;

    const request: ApprovalRequest = {
      id,
      operationId: params.operationId,
      companyId: this.companyId,
      actionName: params.actionName,
      requester: params.requester,
      input: params.input,
      status: "pending",
      createdAt,
      expiresAt,
      amount: params.amount,
      resourceId: params.resourceId,
      reason: params.reason,
    };

    this.approvalQueue.set(params.operationId, request);

    if (this.eventBus) {
      this.eventBus.emitGovernanceUpdate({
        companyId: this.companyId,
        approvalId: id,
        operationId: params.operationId,
        actionName: params.actionName,
        status: "pending",
        requester: params.requester,
        amount: params.amount,
        resourceId: params.resourceId,
        reason: params.reason,
        timestamp: createdAt,
        pendingCount: this.listPending().length,
        request,
      });
    }

    return request;
  }

  public validateAndApprove(
    operationId: string,
    approver: Actor,
    contract: OperationContract
  ): ApprovalRequest {
    const request = this.approvalQueue.get(operationId);
    if (!request) {
      throw new Error(`Approval request for operation "${operationId}" not found.`);
    }
    if (request.status !== "pending") {
      throw new Error(`Approval request is already in status "${request.status}".`);
    }

    // Enforce Separation of Duties (SoD): Requester cannot self-approve!
    if (request.requester.id === approver.id) {
      throw new UnauthorizedError(
        `Separation of duties violation: Requester "${approver.name}" cannot approve their own operation.`,
        {
          actorId: approver.id,
          actorRoles: approver.roles,
          actionName: contract.name,
        }
      );
    }

    // Role check for approval
    if (
      contract.policy.whoMayApprove?.requiredRoles &&
      contract.policy.whoMayApprove.requiredRoles.length > 0
    ) {
      const hasRole = contract.policy.whoMayApprove.requiredRoles.some((r) =>
        approver.roles.includes(r)
      );
      if (!hasRole) {
        throw new UnauthorizedError(
          `Approver "${approver.name}" lacks required role for approval.`,
          {
            actorId: approver.id,
            actorRoles: approver.roles,
            requiredRoles: contract.policy.whoMayApprove.requiredRoles,
            actionName: contract.name,
          }
        );
      }
    }

    request.status = "approved";
    request.approvedBy = approver;
    request.decidedAt = new Date().toISOString();

    if (this.eventBus) {
      this.eventBus.emitGovernanceUpdate({
        companyId: this.companyId,
        approvalId: request.id,
        operationId: request.operationId,
        actionName: request.actionName,
        status: "approved",
        requester: request.requester,
        approver,
        amount: request.amount,
        resourceId: request.resourceId,
        reason: request.decisionReason,
        timestamp: request.decidedAt,
        pendingCount: this.listPending().length,
        request,
      });
    }

    return request;
  }

  public validateAndReject(
    operationId: string,
    rejector: Actor,
    reason: string
  ): ApprovalRequest {
    const request = this.approvalQueue.get(operationId);
    if (!request) {
      throw new Error(`Approval request for operation "${operationId}" not found.`);
    }
    if (request.status !== "pending") {
      throw new Error(
        `Approval request cannot be rejected in status "${request.status}".`
      );
    }

    request.status = "rejected";
    request.rejectedBy = rejector;
    request.decisionReason = reason;
    request.decidedAt = new Date().toISOString();

    if (this.eventBus) {
      this.eventBus.emitGovernanceUpdate({
        companyId: this.companyId,
        approvalId: request.id,
        operationId: request.operationId,
        actionName: request.actionName,
        status: "rejected",
        requester: request.requester,
        approver: rejector,
        amount: request.amount,
        resourceId: request.resourceId,
        reason,
        timestamp: request.decidedAt,
        pendingCount: this.listPending().length,
        request,
      });
    }

    return request;
  }

  public getApproval(operationId: string): ApprovalRequest | undefined {
    return this.approvalQueue.get(operationId);
  }

  public listPending(filter?: { actionName?: string }): ApprovalRequest[] {
    let pending = Array.from(this.approvalQueue.values()).filter(
      (r) => r.status === "pending"
    );
    if (filter?.actionName) {
      pending = pending.filter((r) => r.actionName === filter.actionName);
    }
    return pending;
  }

  public checkTimeouts(): ApprovalRequest[] {
    const now = Date.now();
    const timedOut: ApprovalRequest[] = [];
    for (const req of this.approvalQueue.values()) {
      if (
        req.status === "pending" &&
        req.expiresAt &&
        new Date(req.expiresAt).getTime() < now
      ) {
        req.status = "timed_out";
        req.decidedAt = new Date().toISOString();
        req.decisionReason = "Approval request timed out.";
        timedOut.push(req);

        if (this.eventBus) {
          this.eventBus.emitGovernanceUpdate({
            companyId: this.companyId,
            approvalId: req.id,
            operationId: req.operationId,
            actionName: req.actionName,
            status: "timed_out",
            requester: req.requester,
            amount: req.amount,
            resourceId: req.resourceId,
            reason: req.decisionReason,
            timestamp: req.decidedAt,
            pendingCount: this.listPending().length,
            request: req,
          });
        }
      }
    }
    return timedOut;
  }
}
