import { EventEmitter } from "node:events";
import {
  Actor,
  OperationRecord,
  OperationState,
  Resource,
  ApprovalRequest,
} from "../kernel/types";
import { LedgerEntry } from "../crypto/ledger";
import type { PresenceEvent, OCCContentionEvent } from "../multiplayer/types";
import type { HierarchyScope } from "../hierarchy/types";
import type { DeploymentRecord, FileFolder, FileNode } from "../files/types";

export interface FSMTransitionEvent {
  type: "fsm_transition";
  companyId: string;
  operationId: string;
  actionName: string;
  fromState?: OperationState;
  toState: OperationState;
  actor?: Actor;
  timestamp: string;
  reservationId?: string;
  error?: string;
  record?: OperationRecord;
}

export interface LedgerBlockEvent {
  type: "ledger_block";
  companyId: string;
  block: LedgerEntry;
  sequence: number;
  hash: string;
  previousHash: string;
  payloadType: string;
  signature?: string;
  signerPublicKey?: string;
  timestamp: string;
}

export interface GovernanceUpdateEvent {
  type: "governance_update";
  companyId: string;
  approvalId: string;
  operationId: string;
  actionName: string;
  status: "pending" | "approved" | "rejected" | "timed_out";
  requester?: Actor;
  approver?: Actor;
  amount?: number;
  resourceId?: string;
  reason?: string;
  timestamp: string;
  pendingCount: number;
  request?: ApprovalRequest;
}

export interface CapacityUpdateEvent {
  type: "capacity_update";
  companyId: string;
  resourceId: string;
  resourceName: string;
  unit: string;
  totalCapacity: number;
  availableCapacity: number;
  reservedCapacity: number;
  operationType: "register" | "reserve" | "commit" | "release" | "update";
  amount?: number;
  operationId?: string;
  timestamp: string;
  invariantVerified: boolean;
  maxDelta: number;
}

export interface HeartbeatEvent {
  type: "heartbeat";
  timestamp: string;
  uptimeSeconds?: number;
}

export interface TelemetryIngestEvent {
  type: "telemetry_ingested";
  companyId: string;
  connectorId: string;
  connectorName: string;
  protocol: "mqtt" | "websocket" | "webhook" | "telemetry_stream" | "http_push";
  payloadHash: string;
  merkleLeafHash?: string;
  merkleRoot?: string;
  packetCount: number;
  dispatchedAction?: string;
  operationId?: string;
  timestamp: string;
  verified: boolean;
  metadata?: Record<string, unknown>;
}

export interface FileUpdatedEvent {
  type: "file_updated";
  companyId: string;
  fileId?: string;
  folderId?: string;
  action: string;
  actorId: string;
  version?: number;
  scope: HierarchyScope;
  timestamp: string;
  file?: FileNode;
  folder?: FileFolder;
  metadata?: Record<string, unknown>;
}

export interface DeploymentUpdatedEvent {
  type: "deployment_updated";
  companyId: string;
  deployment: DeploymentRecord;
  eventType: string;
  timestamp?: string;
}

export type RuntimeEvent =
  | FSMTransitionEvent
  | LedgerBlockEvent
  | GovernanceUpdateEvent
  | CapacityUpdateEvent
  | HeartbeatEvent
  | TelemetryIngestEvent
  | PresenceEvent
  | OCCContentionEvent
  | FileUpdatedEvent
  | DeploymentUpdatedEvent;

export type RuntimeEventType = RuntimeEvent["type"] | "*";

export class RuntimeEventBus extends EventEmitter {
  constructor() {
    super();
    // Support large numbers of concurrent SSE clients without warning
    this.setMaxListeners(200);
  }

  public emitEvent(event: RuntimeEvent): boolean {
    // Emit typed event
    const specificHandled = this.emit(event.type, event);
    // Also emit wildcard event
    const wildcardHandled = this.emit("*", event);
    return specificHandled || wildcardHandled;
  }

  public emitFSMTransition(event: Omit<FSMTransitionEvent, "type">): boolean {
    return this.emitEvent({ type: "fsm_transition", ...event });
  }

  public emitLedgerBlock(event: Omit<LedgerBlockEvent, "type">): boolean {
    return this.emitEvent({ type: "ledger_block", ...event });
  }

  public emitGovernanceUpdate(event: Omit<GovernanceUpdateEvent, "type">): boolean {
    return this.emitEvent({ type: "governance_update", ...event });
  }

  public emitCapacityUpdate(event: Omit<CapacityUpdateEvent, "type">): boolean {
    return this.emitEvent({ type: "capacity_update", ...event });
  }

  public emitHeartbeat(event?: Partial<HeartbeatEvent>): boolean {
    return this.emitEvent({
      type: "heartbeat",
      timestamp: event?.timestamp || new Date().toISOString(),
      uptimeSeconds: event?.uptimeSeconds || (typeof process !== "undefined" ? Math.floor(process.uptime()) : 0),
    });
  }

  public emitFileUpdated(event: Omit<FileUpdatedEvent, "type">): boolean {
    return this.emitEvent({ type: "file_updated", ...event });
  }

  public emitDeploymentUpdated(event: Omit<DeploymentUpdatedEvent, "type">): boolean {
    return this.emitEvent({
      type: "deployment_updated",
      ...event,
      timestamp: event.timestamp || new Date().toISOString(),
    });
  }

  public onEvent<T extends RuntimeEvent>(
    eventType: T["type"] | "*",
    listener: (event: T) => void
  ): this {
    return this.on(eventType, listener as (...args: any[]) => void);
  }

  public offEvent<T extends RuntimeEvent>(
    eventType: T["type"] | "*",
    listener: (event: T) => void
  ): this {
    return this.off(eventType, listener as (...args: any[]) => void);
  }
}

// Global runtime event bus instance
let globalEventBus: RuntimeEventBus | null = null;

export function getRuntimeEventBus(): RuntimeEventBus {
  if (!globalEventBus) {
    globalEventBus = new RuntimeEventBus();
  }
  return globalEventBus;
}
