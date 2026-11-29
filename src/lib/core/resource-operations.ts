import { randomUUID } from "node:crypto";
import { hashCanonical } from "../crypto/hasher";
import { signPayload, verifySignature, type KeyPair } from "../crypto/keys";
import { CryptographicLedger, type LedgerEntry } from "../crypto/ledger";
import { HierarchyEngine } from "../hierarchy/hierarchy-engine";
import { buildStatePath } from "../hierarchy/state-paths";
import { CONSERVATION_EPSILON } from "../runtime/invariants";
import type { HierarchyScope } from "../hierarchy/types";
import type { ResourceDecision, ResourceOperation, ResourceOperationEvent, ResourceReceipt } from "./resource-types";
import { CoreError, type Principal } from "./authority";

const type = "CORE_RESOURCE_OPERATION";
interface StoredEvent {
  event: ResourceOperationEvent;
  publicKey: string;
  signature: string;
}

export function resourceOperationHoldAmount(availableCapacity: number, requestedAmount: number): number | undefined {
  if (requestedAmount - availableCapacity > CONSERVATION_EPSILON) return;
  return Math.min(requestedAmount, availableCapacity);
}

export function verifyResourceReceipt(receipt: ResourceReceipt, trustedPublicKey: string): boolean {
  try {
    const { entry } = receipt;
    const { event, publicKey, signature } = entry.payload as unknown as StoredEvent;
    return entry.type === type && receipt.algorithm === "Ed25519" &&
      trustedPublicKey === publicKey && receipt.publicKey === publicKey && receipt.signature === signature &&
      event.sequence === entry.sequence && event.previousHash === entry.previousHash && event.timestamp === entry.timestamp &&
      hashCanonical(entry.payload) === entry.payloadHash &&
      CryptographicLedger.computeEntryHash(entry.previousHash, entry.sequence, entry.timestamp, entry.type, entry.payloadHash) === entry.hash &&
      verifySignature(event, signature, trustedPublicKey);
  } catch {
    return false;
  }
}

export class ResourceOperations {
  private readonly operations = new Map<string, ResourceOperation>();
  private readonly eventsByOperation = new Map<string, number[]>();
  private readonly commands = new Map<string, { digest: string; operationId: string }>();

  private mutation: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly hierarchy: HierarchyEngine,
    private readonly ledger: CryptographicLedger,
    private readonly signingKey: () => KeyPair,
  ) {}

  public transact<T>(change: () => T | Promise<T>): Promise<T> {
    const result = this.mutation.then(async () => {
      await this.ledger.whenDurable();
      return change();
    });
    this.mutation = result.catch(() => undefined);
    return result;
  }

  public async whenIdle(): Promise<void> {
    await this.mutation;
    await this.ledger.whenDurable();
  }

  public clear(): void {
    this.operations.clear();
    this.eventsByOperation.clear();
    this.commands.clear();
  }

  public get(id: string): ResourceOperation | undefined {
    const operation = this.operations.get(id);
    return operation ? structuredClone(operation) : undefined;
  }

  public getByCommand(actorId: string, idempotencyKey: string): ResourceOperation | undefined {
    const command = this.commands.get(`${actorId}:${idempotencyKey}`);
    return command ? this.get(command.operationId) : undefined;
  }

  public list(): ResourceOperation[] {
    return Array.from(this.operations.values(), (operation) => structuredClone(operation));
  }

  public receipts(id: string): ResourceReceipt[] {
    return (this.eventsByOperation.get(id) ?? []).map((sequence) => {
      const entry = this.ledger.getEntry(sequence)!;
      const { publicKey, signature } = entry.payload as unknown as StoredEvent;
      return { entry, algorithm: "Ed25519", publicKey, signature };
    });
  }

  public replay(entry: LedgerEntry): void {
    if (entry.type !== type) return;
    const { event, publicKey, signature } = entry.payload as unknown as StoredEvent;
    const receipt = { entry, publicKey, signature, algorithm: "Ed25519" as const };
    if (event.operation.scope.companyId !== this.hierarchy.companyId || !verifyResourceReceipt(receipt, this.signingKey().publicKey)) {
      throw new Error("Resource operation evidence failed verification during recovery.");
    }
    const recovered = structuredClone(event);
    this.applyCapacity(recovered);
    this.record(recovered, entry.sequence);
  }

  private command(
    actor: Principal, idempotencyKey: string, input: unknown
  ): { digest: string; duplicate?: ResourceOperation } {
    const digest = hashCanonical(input);
    const existing = this.commands.get(`${actor.actorId}:${idempotencyKey}`);
    if (existing && existing.digest !== digest) {
      throw new CoreError("This request key was already used for a different command.", 409);
    }
    return { digest, duplicate: existing ? this.get(existing.operationId) : undefined };
  }

  public async request(params: {
    actor: Principal; scope: HierarchyScope; destination?: HierarchyScope; resourceId: string;
    amount: number; reason: string; idempotencyKey: string; delegationId?: string; workflowId?: string;
  }): Promise<ResourceOperation> {
    const { actor, scope, destination, resourceId, amount, reason, idempotencyKey, workflowId } = params;
    const command = this.command(actor, idempotencyKey, { delegationId: params.delegationId, scope, destination: destination ?? null, resourceId, amount, reason, workflowId });
    if (command.duplicate) return command.duplicate;
    const resource = this.hierarchy.getScopedResource(scope, resourceId);
    if (!resource) throw new CoreError("This resource is unavailable in the selected scope.", 404);
    if (destination && buildStatePath(scope) === buildStatePath(destination)) {
      throw new CoreError("Choose a different destination.", 400);
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > resource.totalCapacity) {
      throw new CoreError("Enter an amount within this scope’s total capacity.", 409);
    }
    const timestamp = new Date().toISOString();
    return this.persist({
      id: randomUUID(), scope, ...(destination ? { destination } : {}), ...(workflowId ? { workflowId } : {}),
      ...(params.delegationId ? { delegationId: params.delegationId } : {}), resourceId, resourceName: resource.resourceName, unit: resource.unit,
      amount, reason, requester: { id: actor.actorId, name: actor.name },
      status: "requested", createdAt: timestamp, updatedAt: timestamp,
    }, "request", actor, idempotencyKey, command.digest, workflowId);
  }

  public async decide(params: {
    actor: Principal; operationId: string; transition: ResourceDecision; note?: string; idempotencyKey: string;
    triggeredByWorkflow?: string;
  }): Promise<ResourceOperation> {
    const { actor, operationId, transition, note, idempotencyKey, triggeredByWorkflow } = params;
    const command = this.command(actor, idempotencyKey, { operationId, transition, note: note ?? null, triggeredByWorkflow });
    if (command.duplicate) return command.duplicate;
    const operation = this.get(operationId);
    if (!operation) throw new CoreError("Operation not found.", 404);
    if (triggeredByWorkflow && operation.workflowId !== triggeredByWorkflow) {
      throw new CoreError("The operation does not belong to this workflow.", 409);
    }
    const isReviewer = transition === "approve" || transition === "reject";
    if (isReviewer && (actor.category !== "human" || actor.actorId === operation.requester.id)) {
      throw new CoreError("A separate human reviewer must make this decision.", 403);
    }
    if (transition === "withdraw" && actor.actorId !== operation.requester.id) {
      throw new CoreError("Only the requester can withdraw this request.", 403);
    }
    const expected = isReviewer || transition === "withdraw" ? "requested" : "reserved";
    if (operation.status !== expected) throw new CoreError("This operation has already moved to a different state.", 409);
    const status = { approve: "reserved", reject: "rejected", release: "released", fulfill: "fulfilled", withdraw: "withdrawn" } as const;
    const { note: _lastNote, ...previous } = operation;
    return this.persist({
      ...previous, ...(note ? { note } : {}), status: status[transition], updatedAt: new Date().toISOString(),
      ...(transition === "approve" ? { approver: { id: actor.actorId, name: actor.name } } : {}),
    }, transition, actor, idempotencyKey, command.digest, triggeredByWorkflow);
  }

  private applyCapacity(event: ResourceOperationEvent): void {
    const operation = event.operation;
    const { id, scope, resourceId, amount, reservedAmount } = operation;
    if (event.transition === "approve") {
      const allocation = this.hierarchy.getScopedResource(scope, resourceId);
      if (allocation && resourceOperationHoldAmount(allocation.availableCapacity, amount) === undefined) {
        throw new CoreError("The requested capacity is no longer available in this scope.", 409);
      }
      const hold = this.hierarchy.reserveScopedCapacity({ scope, resourceId, amount, operationId: id, reservationId: id });
      if (reservedAmount !== undefined && hold.amount !== reservedAmount) throw new Error("Recovered reservation amount does not match its receipt.");
      operation.reservedAmount = hold.amount;
    } else if (event.transition === "release") {
      this.hierarchy.releaseScopedCapacity({ scope, resourceId, reservationId: id, amount: reservedAmount! });
    } else if (event.transition === "fulfill") {
      this.hierarchy.quotaEngine.fulfillScopedCapacity({
        scope, resourceId, reservationId: id, destination: operation.destination, timestamp: event.timestamp,
      });
    }
  }

  private record(event: ResourceOperationEvent, sequence: number): void {
    const operation = structuredClone(event.operation);
    this.operations.set(operation.id, operation);
    const history = this.eventsByOperation.get(operation.id) ?? [];
    history.push(sequence);
    this.eventsByOperation.set(operation.id, history);
    this.commands.set(`${event.actor.id}:${event.idempotencyKey}`, { digest: event.commandDigest, operationId: operation.id });
  }

  private async persist(
    operation: ResourceOperation,
    transition: ResourceOperationEvent["transition"],
    actor: Principal,
    idempotencyKey: string,
    commandDigest: string,
    triggeredByWorkflow?: string,
  ) {
    const key = this.signingKey();
    const event: ResourceOperationEvent = {
      operation, transition, actor: { id: actor.actorId, name: actor.name },
      idempotencyKey, commandDigest, timestamp: operation.updatedAt, sequence: 0, previousHash: "",
      ...(triggeredByWorkflow ? { triggeredByWorkflow } : {}),
    };
    // The capacity change, signed event and queued WAL block share one synchronous mutation.
    this.applyCapacity(event);
    const last = this.ledger.getLatestEntry()!;
    event.sequence = last.sequence + 1;
    event.previousHash = last.hash;
    const signature = signPayload(event, key.privateKey);
    const durable = this.ledger.appendDurable(type, {
      ...operation.scope, event, publicKey: key.publicKey, signature,
    }, event.timestamp);
    this.record(event, event.sequence);
    await durable;
    return structuredClone(operation);
  }
}
