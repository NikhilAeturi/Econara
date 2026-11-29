import { Actor, ActorType, TrustGradient } from "../kernel/types";
import type { RuntimeEvent } from "../runtime/events";

export type NotificationSeverity = "info" | "warning" | "critical" | "emergency";

export type NotificationLifecycleState =
  | "queued"
  | "sent"
  | "delivered"
  | "acknowledged"
  | "acted_upon"
  | "escalated"
  | "timed_out"
  | "failed";

export interface RecipientRolePredicate {
  companyId: string;
  role?: string;
  minTrustLevel?: TrustGradient;
  actorTypes?: ActorType[];
  department?: string;
  customFilter?: (actor: Actor) => boolean;
}

export interface EscalationTier {
  tierNumber: number;
  timeoutSeconds: number;
  target: RecipientRolePredicate;
  channels: string[];                // e.g. ["sse_cockpit", "in_memory", "pagerduty"]
  autoActionOnTimeout?: "escalate" | "reject_operation" | "fail_safe_hold";
}

export interface EscalationPolicy {
  id: string;
  name: string;
  companyId: string;
  triggerConditions: {
    minSeverity: NotificationSeverity;
    eventTypes: string[];
    actionNames?: string[];
  };
  tiers: EscalationTier[];
  isDefault?: boolean;
}

export interface QuietHoursConfig {
  enabled: boolean;
  timezone: string;                  // e.g. "UTC", "America/New_York"
  startHour: number;                 // 0-23
  endHour: number;                   // 0-23
  bypassSeverities: NotificationSeverity[]; // e.g. ["critical", "emergency"]
}

export interface NotificationStatusTransition {
  fromState?: NotificationLifecycleState;
  toState: NotificationLifecycleState;
  timestamp: string;
  actorId?: string;
  channelId?: string;
  reason?: string;
}

export interface NotificationMessage {
  id: string;
  companyId: string;
  policyId?: string;
  severity: NotificationSeverity;
  title: string;
  body: string;
  sourceEvent?: RuntimeEvent | unknown;
  operationId?: string;
  resourceId?: string;
  recipientPredicate: RecipientRolePredicate;
  resolvedActorIds: string[];
  currentTierIndex: number;
  tierStartedAt?: string;
  status: NotificationLifecycleState;
  idempotencyHash: string;           // RFC 8785 canonical hash of (companyId + title + operationId + hour)
  createdAt: string;
  expiresAt?: string;
  acknowledgedAt?: string;
  acknowledgedBy?: string;
  actedUponAt?: string;
  actedUponBy?: string;
  actionResult?: unknown;
  transitions: NotificationStatusTransition[];
  deliveryReceipts?: NotificationDeliveryReceipt[];
  metadata?: Record<string, unknown>;
}

export interface NotificationDeliveryReceipt {
  deliveryId: string;
  notificationId: string;
  channelId: string;
  recipientActorId: string;
  status: "delivered" | "failed" | "buffered";
  deliveredAt: string;
  externalMessageId?: string;
  error?: string;
}

export interface INotificationChannel {
  readonly channelId: string;
  readonly transportType: string;
  deliver(
    notification: NotificationMessage,
    recipient: Actor
  ): Promise<NotificationDeliveryReceipt>;
  isAvailable(): Promise<boolean>;
}

export interface CreateNotificationRequest {
  companyId: string;
  severity: NotificationSeverity;
  title: string;
  body: string;
  predicate: RecipientRolePredicate;
  operationId?: string;
  resourceId?: string;
  sourceEvent?: unknown;
  policyId?: string;
  metadata?: Record<string, unknown>;
}
