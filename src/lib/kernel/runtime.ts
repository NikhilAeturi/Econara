import { randomUUID } from "crypto";
import {
  Actor,
  Resource,
  ResourceReservation,
  OperationContract,
  OperationRecord,
  OperationState,
  EvidenceRecord,
  ExecutionContext,
} from "./types";

/**
 * CompanyActionRuntime
 * 
 * The deterministic kernel and gatekeeper for autonomous business operations.
 * Enforces invariants, semantic resource reservations (concurrency protection),
 * policy gates (human-in-the-loop approvals), execution, and verifiable evidence generation.
 */
export class CompanyActionRuntime {
  public companyId: string;
  private actions = new Map<string, OperationContract>();
  private resources = new Map<string, Resource>();
  private reservations = new Map<string, ResourceReservation>();
  private operations = new Map<string, OperationRecord>();
  private idempotencyIndex = new Map<string, string>(); // idempotencyKey -> operationId

  constructor(companyId: string) {
    this.companyId = companyId;
  }

  // ── Resource Management ──
  public registerResource(resource: Omit<Resource, "companyId" | "reservedCapacity" | "updatedAt">): Resource {
    const fullResource: Resource = {
      ...resource,
      companyId: this.companyId,
      reservedCapacity: 0,
      updatedAt: new Date().toISOString(),
    };
    this.resources.set(resource.id, fullResource);
    return fullResource;
  }

  public getResource(id: string): Resource | undefined {
    return this.resources.get(id);
  }

  public listResources(): Resource[] {
    return Array.from(this.resources.values());
  }

  // ── Action Registration ──
  public registerAction(contract: OperationContract): void {
    if (this.actions.has(contract.name)) {
      throw new Error(`Action "${contract.name}" is already registered in company "${this.companyId}".`);
    }
    this.actions.set(contract.name, contract);
  }

  public getAction(name: string): OperationContract | undefined {
    return this.actions.get(name);
  }

  public listActions(): OperationContract[] {
    return Array.from(this.actions.values());
  }

  // ── Operation Execution Lifecycle ──

  /**
   * Proposes and executes a Business Action through the kernel's deterministic state machine.
   */
  public async requestOperation<TInput, TOutput>(params: {
    actionName: string;
    actor: Actor;
    input: TInput;
    idempotencyKey?: string;
  }): Promise<OperationRecord> {
    const { actionName, actor, input } = params;
    const contract = this.actions.get(actionName);
    if (!contract) {
      throw new Error(`Action "${actionName}" not found in company capability registry.`);
    }

    // Check Idempotency
    const idempotencyKey = params.idempotencyKey || randomUUID();
    const existingOpId = this.idempotencyIndex.get(idempotencyKey);
    if (existingOpId) {
      const existing = this.operations.get(existingOpId);
      if (existing) return existing;
    }

    const opId = randomUUID();
    this.idempotencyIndex.set(idempotencyKey, opId);

    // 1. Validate Schema
    let parsedInput: TInput;
    try {
      parsedInput = contract.schema.parse(input);
    } catch (err: any) {
      const record: OperationRecord = {
        id: opId,
        companyId: this.companyId,
        actionName,
        version: contract.version,
        actor,
        state: "rejected",
        input,
        error: `Input schema validation failed: ${err.message}`,
        idempotencyKey,
        evidence: [],
        events: [{ timestamp: new Date().toISOString(), name: "schema_validation_failed", data: { error: err.message } }],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      this.operations.set(opId, record);
      return record;
    }

    // Initialize Record
    const record: OperationRecord = {
      id: opId,
      companyId: this.companyId,
      actionName,
      version: contract.version,
      actor,
      state: "proposed",
      input: parsedInput,
      idempotencyKey,
      evidence: [],
      events: [{ timestamp: new Date().toISOString(), name: "operation_proposed", data: { actor: actor.name } }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.operations.set(opId, record);

    // 2. Validate Preconditions
    if (contract.preconditions && contract.preconditions.length > 0) {
      for (const pre of contract.preconditions) {
        const passed = await pre.check(parsedInput, actor);
        if (!passed) {
          record.state = "rejected";
          record.error = `Precondition "${pre.name}" not satisfied.`;
          record.events.push({
            timestamp: new Date().toISOString(),
            name: "precondition_failed",
            data: { precondition: pre.name },
          });
          record.updatedAt = new Date().toISOString();
          return record;
        }
      }
    }

    // 3. Evaluate Policy & Authority
    const requiresApproval = this.checkRequiresApproval(contract, parsedInput, actor);

    if (requiresApproval) {
      record.state = "pending_approval";
      record.events.push({
        timestamp: new Date().toISOString(),
        name: "pending_human_approval",
        data: { reason: "Policy threshold exceeded or explicit approval rule triggered." },
      });
      record.updatedAt = new Date().toISOString();
      return record;
    }

    // If auto-authorized, proceed directly to resource reservation and execution
    return this.proceedWithExecution(record, contract);
  }

  /**
   * Manually approve an operation that paused in "pending_approval".
   */
  public async approveOperation(operationId: string, approver: Actor): Promise<OperationRecord> {
    const record = this.operations.get(operationId);
    if (!record) throw new Error(`Operation "${operationId}" not found.`);
    if (record.state !== "pending_approval") {
      throw new Error(`Operation is in state "${record.state}", cannot be approved.`);
    }

    const contract = this.actions.get(record.actionName);
    if (!contract) throw new Error(`Action "${record.actionName}" not found.`);

    // Verify approver role if policy dictates
    if (contract.policy.whoMayApprove?.requiredRoles) {
      const hasRole = contract.policy.whoMayApprove.requiredRoles.some((r) => approver.roles.includes(r));
      if (!hasRole) {
        throw new Error(`Approver "${approver.name}" lacks required role for approval.`);
      }
    }

    record.approvedBy = approver;
    record.events.push({
      timestamp: new Date().toISOString(),
      name: "human_approval_granted",
      data: { approverId: approver.id, approverName: approver.name },
    });

    return this.proceedWithExecution(record, contract);
  }

  /**
   * Reject an operation waiting in "pending_approval".
   */
  public rejectOperation(operationId: string, rejector: Actor, reason: string): OperationRecord {
    const record = this.operations.get(operationId);
    if (!record) throw new Error(`Operation "${operationId}" not found.`);
    if (record.state !== "pending_approval" && record.state !== "proposed") {
      throw new Error(`Operation cannot be rejected in state "${record.state}".`);
    }

    record.state = "rejected";
    record.error = reason;
    record.events.push({
      timestamp: new Date().toISOString(),
      name: "operation_rejected",
      data: { rejector: rejector.name, reason },
    });
    record.updatedAt = new Date().toISOString();
    return record;
  }

  // ── Core Internal Transition to Execution & Settlement ──
  private async proceedWithExecution(
    record: OperationRecord,
    contract: OperationContract
  ): Promise<OperationRecord> {
    record.state = "authorized";
    record.events.push({ timestamp: new Date().toISOString(), name: "operation_authorized", data: {} });

    // 4. Semantic Resource Reservation (Prevents Race-Condition Double-Spending)
    let reservation: ResourceReservation | null = null;
    if (contract.reservation) {
      const resRequest = contract.reservation(record.input);
      if (resRequest) {
        const resource = this.resources.get(resRequest.resourceId);
        if (!resource) {
          record.state = "rejected";
          record.error = `Requested resource "${resRequest.resourceId}" does not exist.`;
          record.updatedAt = new Date().toISOString();
          return record;
        }

        // Check capacity
        if (resource.availableCapacity < resRequest.amount) {
          record.state = "rejected";
          record.error = `Insufficient capacity on resource "${resource.name}". Available: ${resource.availableCapacity} ${resource.unit}, Requested: ${resRequest.amount} ${resource.unit}`;
          record.events.push({
            timestamp: new Date().toISOString(),
            name: "reservation_capacity_exceeded",
            data: { requested: resRequest.amount, available: resource.availableCapacity },
          });
          record.updatedAt = new Date().toISOString();
          return record;
        }

        // Lock resource
        resource.availableCapacity -= resRequest.amount;
        resource.reservedCapacity += resRequest.amount;
        resource.updatedAt = new Date().toISOString();

        reservation = {
          id: randomUUID(),
          resourceId: resource.id,
          operationId: record.id,
          amount: resRequest.amount,
          status: "locked",
          createdAt: new Date().toISOString(),
        };
        this.reservations.set(reservation.id, reservation);
        record.reservationId = reservation.id;
        record.state = "reserved";
        record.events.push({
          timestamp: new Date().toISOString(),
          name: "resource_locked",
          data: { resourceId: resource.id, amount: resRequest.amount },
        });
      }
    }

    // 5. Execution Phase
    record.state = "executing";
    record.events.push({ timestamp: new Date().toISOString(), name: "execution_started", data: {} });
    record.updatedAt = new Date().toISOString();

    const ctx: ExecutionContext = {
      operationId: record.id,
      companyId: this.companyId,
      actor: record.actor,
      idempotencyKey: record.idempotencyKey,
      recordEvent: (name, data) => {
        record.events.push({ timestamp: new Date().toISOString(), name, data });
      },
      attachEvidence: (evidence) => {
        const fullEvidence: EvidenceRecord = {
          ...evidence,
          id: randomUUID(),
          operationId: record.id,
          timestamp: new Date().toISOString(),
        };
        record.evidence.push(fullEvidence);
        record.events.push({
          timestamp: new Date().toISOString(),
          name: "evidence_recorded",
          data: { evidenceId: fullEvidence.id, type: fullEvidence.type },
        });
      },
    };

    let output: any;
    try {
      output = await contract.execute(record.input, ctx);
      record.output = output;
      record.state = "externally_confirmed";
      record.events.push({ timestamp: new Date().toISOString(), name: "execution_succeeded", data: {} });
    } catch (execErr: any) {
      // Execution Failed - Run Compensation / Release Locks
      record.state = "failed";
      record.error = execErr.message || String(execErr);
      record.events.push({
        timestamp: new Date().toISOString(),
        name: "execution_failed",
        data: { error: record.error },
      });

      // Release Resource Reservation if locked
      if (reservation && reservation.status === "locked") {
        const resource = this.resources.get(reservation.resourceId);
        if (resource) {
          resource.availableCapacity += reservation.amount;
          resource.reservedCapacity -= reservation.amount;
          resource.updatedAt = new Date().toISOString();
        }
        reservation.status = "released";
      }

      // Execute Compensation Plan (Saga rollback) if defined
      if (contract.compensate) {
        try {
          record.events.push({ timestamp: new Date().toISOString(), name: "compensation_started", data: {} });
          await contract.compensate(record.input, null, ctx);
          record.state = "compensated";
          record.events.push({ timestamp: new Date().toISOString(), name: "compensation_completed", data: {} });
        } catch (compErr: any) {
          record.events.push({
            timestamp: new Date().toISOString(),
            name: "compensation_failed",
            data: { error: compErr.message },
          });
        }
      }

      record.updatedAt = new Date().toISOString();
      return record;
    }

    // 6. Verification Phase
    let isVerified = true;
    if (contract.verify) {
      try {
        isVerified = await contract.verify(output, ctx);
      } catch (verifyErr: any) {
        isVerified = false;
        record.error = `Verification exception: ${verifyErr.message}`;
      }
    }

    if (isVerified) {
      // Commit Resource (Deduct permanently from total)
      if (reservation && reservation.status === "locked") {
        const resource = this.resources.get(reservation.resourceId);
        if (resource) {
          resource.totalCapacity -= reservation.amount;
          resource.reservedCapacity -= reservation.amount;
          resource.updatedAt = new Date().toISOString();
        }
        reservation.status = "committed";
      }
      record.state = "verified";
      record.events.push({
        timestamp: new Date().toISOString(),
        name: "operation_verified_and_settled",
        data: {},
      });
    } else {
      record.state = "failed";
      record.error = record.error || "Fulfillment proof verification failed.";
      record.events.push({
        timestamp: new Date().toISOString(),
        name: "verification_failed",
        data: { reason: record.error },
      });

      // Release resource on verification failure
      if (reservation && reservation.status === "locked") {
        const resource = this.resources.get(reservation.resourceId);
        if (resource) {
          resource.availableCapacity += reservation.amount;
          resource.reservedCapacity -= reservation.amount;
          resource.updatedAt = new Date().toISOString();
        }
        reservation.status = "released";
      }
    }

    record.updatedAt = new Date().toISOString();
    return record;
  }

  // ── Helper: Policy Evaluation ──
  private checkRequiresApproval(contract: OperationContract, input: any, actor: Actor): boolean {
    const policy = contract.policy;

    // Check custom trigger
    if (policy.requiresHumanApproval && policy.requiresHumanApproval(input, actor)) {
      return true;
    }

    // Check spending limit threshold
    if (policy.whoMayRequest?.maxAutonomousAmount !== undefined) {
      // If action has a numerical amount, check it against maxAutonomousAmount
      const amount = typeof input.amount === "number" ? input.amount : (input.budget as number);
      if (typeof amount === "number" && amount > policy.whoMayRequest.maxAutonomousAmount) {
        return true;
      }
    }

    return false;
  }

  // ── Query APIs ──
  public getOperation(id: string): OperationRecord | undefined {
    return this.operations.get(id);
  }

  public listOperations(filter?: { state?: OperationState; actionName?: string }): OperationRecord[] {
    let ops = Array.from(this.operations.values());
    if (filter?.state) ops = ops.filter((o) => o.state === filter.state);
    if (filter?.actionName) ops = ops.filter((o) => o.actionName === filter.actionName);
    return ops.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
}
