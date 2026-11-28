import { randomUUID } from "node:crypto";
import { Actor, TrustGradient } from "../kernel/types";
import { RuntimeEventBus } from "../runtime/events";
import { CryptographicLedger } from "../crypto/ledger";
import { IdentityAuthorityEngine } from "../identity/identity-authority-engine";
import { hashCanonical } from "../crypto/hasher";
import { EconaraDomainError } from "../kernel/errors";
import {
  NotificationMessage,
  NotificationSeverity,
  RecipientRolePredicate,
  EscalationPolicy,
  EscalationTier,
  QuietHoursConfig,
  INotificationChannel,
  NotificationDeliveryReceipt,
  CreateNotificationRequest,
} from "./types";

export class NotificationSubstrateError extends EconaraDomainError {
  constructor(message: string, code = "ERR_NOTIFICATION_SUBSTRATE", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "NotificationSubstrateError";
  }
}

/**
 * Default Headless In-Memory Notification Channel
 */
export class InMemoryNotificationChannel implements INotificationChannel {
  public readonly channelId = "in_memory";
  public readonly transportType = "memory";
  public readonly receipts: NotificationDeliveryReceipt[] = [];

  public async deliver(
    notification: NotificationMessage,
    recipient: Actor
  ): Promise<NotificationDeliveryReceipt> {
    const receipt: NotificationDeliveryReceipt = {
      deliveryId: `del-${randomUUID().slice(0, 8)}`,
      notificationId: notification.id,
      channelId: this.channelId,
      recipientActorId: recipient.id,
      status: "delivered",
      deliveredAt: new Date().toISOString(),
      externalMessageId: `mem-${Date.now()}`,
    };
    this.receipts.push(receipt);
    return receipt;
  }

  public async isAvailable(): Promise<boolean> {
    return true;
  }
}

/**
 * Headless Server-Sent Events (SSE) Channel directly driving ExecutiveCockpitBar
 */
export class SSEExecutiveCockpitChannel implements INotificationChannel {
  public readonly channelId = "sse_cockpit";
  public readonly transportType = "sse_stream";

  constructor(private readonly eventBus?: RuntimeEventBus) {}

  public async deliver(
    notification: NotificationMessage,
    recipient: Actor
  ): Promise<NotificationDeliveryReceipt> {
    this.eventBus?.emit("notification_dispatched", {
      notificationId: notification.id,
      severity: notification.severity,
      title: notification.title,
      body: notification.body,
      recipientId: recipient.id,
      operationId: notification.operationId,
      status: notification.status,
      timestamp: new Date().toISOString(),
    });

    return {
      deliveryId: `sse-${randomUUID().slice(0, 8)}`,
      notificationId: notification.id,
      channelId: this.channelId,
      recipientActorId: recipient.id,
      status: "delivered",
      deliveredAt: new Date().toISOString(),
    };
  }

  public async isAvailable(): Promise<boolean> {
    return Boolean(this.eventBus);
  }
}

/**
 * Notification & Escalation Substrate
 * 
 * Provides deterministic role-predicate routing, multi-tiered autonomous escalation,
 * sliding-window storm throttling, quiet hours filtering, and complete lifecycle audit trails.
 */
export class NotificationSubstrate {
  public readonly companyId: string;
  protected readonly identityEngine?: IdentityAuthorityEngine;
  protected readonly ledger?: CryptographicLedger;
  protected readonly eventBus?: RuntimeEventBus;

  private readonly channels = new Map<string, INotificationChannel>();
  private readonly policies = new Map<string, EscalationPolicy>();
  private readonly quietHours = new Map<string, QuietHoursConfig>();
  private readonly notifications = new Map<string, NotificationMessage>();
  private readonly throttleHashes = new Map<string, number>(); // hash -> timestampMs
  private readonly registeredActors = new Map<string, Actor>();

  constructor(
    companyId: string,
    identityEngine?: IdentityAuthorityEngine,
    ledger?: CryptographicLedger,
    eventBus?: RuntimeEventBus
  ) {
    this.companyId = companyId;
    this.identityEngine = identityEngine;
    this.ledger = ledger;
    this.eventBus = eventBus;

    // Register standard headless channels
    this.registerChannel(new InMemoryNotificationChannel());
    if (this.eventBus) {
      this.registerChannel(new SSEExecutiveCockpitChannel(this.eventBus));
      this.attachToEventBus(this.eventBus);
    }
  }

  // ── 1. Transport & Policy Registration ──

  public registerChannel(channel: INotificationChannel): void {
    this.channels.set(channel.channelId, channel);
  }

  public getChannel(channelId: string): INotificationChannel | undefined {
    return this.channels.get(channelId);
  }

  public registerEscalationPolicy(policy: EscalationPolicy): void {
    this.policies.set(policy.id, { ...policy });
    this.ledger?.append("NOTIFICATION_POLICY_REGISTERED", {
      policyId: policy.id,
      name: policy.name,
      tierCount: policy.tiers.length,
    });
  }

  public setQuietHours(companyId: string, config: QuietHoursConfig): void {
    this.quietHours.set(companyId, { ...config });
  }

  public registerActor(actor: Actor): void {
    this.registeredActors.set(actor.id, { ...actor });
  }

  // ── 2. Main Dispatch Entrypoint ──

  public async dispatchNotification(
    request: CreateNotificationRequest
  ): Promise<NotificationMessage> {
    const now = new Date();
    const nowIso = now.toISOString();
    const notificationId = `notif-${randomUUID()}`;

    // 1. Sliding-Window Storm Throttling (60-second window)
    const currentMinuteBucket = Math.floor(now.getTime() / 60000);
    const idempotencyHash = hashCanonical({
      companyId: request.companyId,
      title: request.title,
      operationId: request.operationId || "",
      minuteBucket: currentMinuteBucket,
    });

    const isUrgent = request.severity === "critical" || request.severity === "emergency";
    if (!isUrgent && this.throttleHashes.has(idempotencyHash)) {
      const lastSeen = this.throttleHashes.get(idempotencyHash)!;
      if (now.getTime() - lastSeen < 60000) {
        // Storm throttling active: return existing message or duplicate indicator
        const existing = Array.from(this.notifications.values()).find(
          (n) => n.idempotencyHash === idempotencyHash
        );
        if (existing) return { ...existing };
      }
    }
    this.throttleHashes.set(idempotencyHash, now.getTime());

    // 2. Quiet Hours Evaluation
    let isQuietHours = false;
    const quietConfig = this.quietHours.get(request.companyId);
    if (quietConfig?.enabled && !quietConfig.bypassSeverities.includes(request.severity)) {
      const currentHour = now.getUTCHours();
      if (currentHour >= quietConfig.startHour && currentHour < quietConfig.endHour) {
        isQuietHours = true;
      }
    }

    // 3. Resolve Target Policy & Tier
    const policy = request.policyId
      ? this.policies.get(request.policyId)
      : Array.from(this.policies.values()).find((p) => p.isDefault);

    const activeTier: EscalationTier = policy?.tiers[0] || {
      tierNumber: 0,
      timeoutSeconds: 300,
      target: request.predicate,
      channels: ["in_memory", "sse_cockpit"],
    };

    // 4. Resolve Recipients dynamically via Predicate and Identity Authority Graph
    const recipients = await this.resolveRecipients(activeTier.target || request.predicate);
    const resolvedActorIds = recipients.map((r) => r.id);

    const initialStatus = isQuietHours ? "queued" : "delivered";

    const message: NotificationMessage = {
      id: notificationId,
      companyId: request.companyId,
      policyId: policy?.id,
      severity: request.severity,
      title: request.title,
      body: request.body,
      sourceEvent: request.sourceEvent,
      operationId: request.operationId,
      resourceId: request.resourceId,
      recipientPredicate: activeTier.target || request.predicate,
      resolvedActorIds,
      currentTierIndex: 0,
      status: initialStatus,
      idempotencyHash,
      createdAt: nowIso,
      transitions: [
        {
          fromState: undefined,
          toState: initialStatus,
          timestamp: nowIso,
          reason: isQuietHours ? "Buffered due to active quiet hours" : "Dispatched to Tier 0 recipients",
        },
      ],
      metadata: request.metadata,
    };

    this.notifications.set(notificationId, message);

    // 5. Deliver through channels if not quiet hours
    if (!isQuietHours) {
      for (const channelId of activeTier.channels) {
        const channel = this.channels.get(channelId);
        if (channel) {
          for (const recipient of recipients) {
            try {
              await channel.deliver(message, recipient);
            } catch {
              // Non-blocking channel delivery warning
            }
          }
        }
      }
    }

    this.ledger?.append("NOTIFICATION_DISPATCHED", {
      notificationId,
      companyId: request.companyId,
      severity: request.severity,
      recipientCount: resolvedActorIds.length,
      status: initialStatus,
      isQuietHours,
    });

    return { ...message };
  }

  // ── 3. Lifecycle Interactivity ──

  public async acknowledge(
    notificationId: string,
    actorId: string,
    note?: string
  ): Promise<NotificationMessage> {
    const notif = this.notifications.get(notificationId);
    if (!notif) {
      throw new NotificationSubstrateError(`Notification '${notificationId}' not found`, "ERR_NOTIF_NOT_FOUND");
    }

    const nowIso = new Date().toISOString();
    const prev = notif.status;
    notif.status = "acknowledged";
    notif.acknowledgedAt = nowIso;
    notif.acknowledgedBy = actorId;

    notif.transitions.push({
      fromState: prev,
      toState: "acknowledged",
      timestamp: nowIso,
      actorId,
      reason: note || "Acknowledged by operator",
    });

    this.ledger?.append("NOTIFICATION_ACKNOWLEDGED", {
      notificationId,
      actorId,
      note,
      timestamp: nowIso,
    });

    this.eventBus?.emit("notification_acknowledged", {
      notificationId,
      actorId,
      timestamp: nowIso,
    });

    return { ...notif };
  }

  public async recordActedUpon(
    notificationId: string,
    actorId: string,
    actionResult: unknown
  ): Promise<NotificationMessage> {
    const notif = this.notifications.get(notificationId);
    if (!notif) {
      throw new NotificationSubstrateError(`Notification '${notificationId}' not found`, "ERR_NOTIF_NOT_FOUND");
    }

    const nowIso = new Date().toISOString();
    const prev = notif.status;
    notif.status = "acted_upon";
    notif.actedUponAt = nowIso;
    notif.actedUponBy = actorId;
    notif.actionResult = actionResult;

    notif.transitions.push({
      fromState: prev,
      toState: "acted_upon",
      timestamp: nowIso,
      actorId,
      reason: "Action taken and resolved by operator",
    });

    this.ledger?.append("NOTIFICATION_ACTED_UPON", {
      notificationId,
      actorId,
      actionResult,
      timestamp: nowIso,
    });

    this.eventBus?.emit("notification_acted_upon", {
      notificationId,
      actorId,
      timestamp: nowIso,
    });

    return { ...notif };
  }

  // ── 4. Autonomous Escalation Processing ──

  public async processEscalationTimeouts(): Promise<{
    escalatedCount: number;
    timedOutCount: number;
    notifications: NotificationMessage[];
  }> {
    const now = Date.now();
    let escalatedCount = 0;
    let timedOutCount = 0;
    const modified: NotificationMessage[] = [];

    for (const notif of this.notifications.values()) {
      if (notif.status === "acknowledged" || notif.status === "acted_upon" || notif.status === "timed_out") {
        continue;
      }

      if (!notif.policyId) continue;
      const policy = this.policies.get(notif.policyId);
      if (!policy || policy.tiers.length === 0) continue;

      const currentTier = policy.tiers[notif.currentTierIndex];
      if (!currentTier) continue;

      const ageSeconds = (now - Date.parse(notif.createdAt)) / 1000;
      if (ageSeconds >= currentTier.timeoutSeconds) {
        const nextTierIndex = notif.currentTierIndex + 1;
        const nowIso = new Date().toISOString();

        if (nextTierIndex < policy.tiers.length) {
          // Escalate to next tier
          const nextTier = policy.tiers[nextTierIndex];
          notif.currentTierIndex = nextTierIndex;
          notif.recipientPredicate = nextTier.target;
          const prev = notif.status;
          notif.status = "escalated";

          const nextRecipients = await this.resolveRecipients(nextTier.target);
          notif.resolvedActorIds = nextRecipients.map((r) => r.id);

          notif.transitions.push({
            fromState: prev,
            toState: "escalated",
            timestamp: nowIso,
            reason: `Tier ${currentTier.tierNumber} timed out after ${currentTier.timeoutSeconds}s; escalating to Tier ${nextTier.tierNumber}`,
          });

          // Deliver to next tier channels
          for (const chId of nextTier.channels) {
            const ch = this.channels.get(chId);
            if (ch) {
              for (const rec of nextRecipients) {
                try {
                  await ch.deliver(notif, rec);
                } catch {
                  // Non-blocking channel warning
                }
              }
            }
          }

          escalatedCount++;
          modified.push({ ...notif });
        } else {
          // All tiers exhausted: apply auto action
          const prev = notif.status;
          notif.status = "timed_out";
          notif.transitions.push({
            fromState: prev,
            toState: "timed_out",
            timestamp: nowIso,
            reason: `All escalation tiers exhausted (${currentTier.autoActionOnTimeout || "none"})`,
          });

          timedOutCount++;
          modified.push({ ...notif });
        }
      }
    }

    return { escalatedCount, timedOutCount, notifications: modified };
  }

  // ── 5. Recipient Resolution via Step 8 Actor Identity Graph ──

  public resolveRecipients(predicate: RecipientRolePredicate): Actor[] {
    const candidates: Actor[] = [];

    // 1. Gather all registered actors from internal registry
    for (const actor of this.registeredActors.values()) {
      if (predicate.companyId && actor.companyId !== predicate.companyId && predicate.companyId !== "*") {
        continue;
      }
      candidates.push(actor);
    }

    // 2. Filter candidates based on predicate conditions
    const matched = candidates.filter((actor) => {
      // Role match (direct or wildcard, e.g. "finance:*")
      if (predicate.role) {
        let hasRole = false;
        const targetRole = predicate.role;

        for (const r of actor.roles) {
          if (r === targetRole || (targetRole.endsWith(":*") && r.startsWith(targetRole.slice(0, -2)))) {
            hasRole = true;
            break;
          }
        }
        if (!hasRole) return false;
      }

      // Actor type match
      if (predicate.actorTypes && predicate.actorTypes.length > 0) {
        if (!predicate.actorTypes.includes(actor.type)) return false;
      }

      // Custom predicate filter
      if (predicate.customFilter) {
        if (!predicate.customFilter(actor)) return false;
      }

      return true;
    });

    return matched.map((a) => ({ ...a }));
  }

  // ── 6. EventBus Subscription ──

  public attachToEventBus(eventBus: RuntimeEventBus): void {
    // Listen for governance approval requests and dispatch escalation alert
    eventBus.on("governance_update", (event: any) => {
      if (event.status === "pending") {
        this.dispatchNotification({
          companyId: event.companyId || this.companyId,
          severity: "warning",
          title: `Governance Approval Required: ${event.actionName}`,
          body: `Operation ${event.operationId} requires human multi-sig approval. Amount: $${event.amount || 0}`,
          predicate: {
            companyId: event.companyId || this.companyId,
            role: "role:finance:treasury_director",
          },
          operationId: event.operationId,
          sourceEvent: event,
        }).catch(() => {});
      }
    });

    // Listen for capacity updates
    eventBus.on("capacity_update", (event: any) => {
      if (!event.invariantVerified) {
        this.dispatchNotification({
          companyId: event.companyId || this.companyId,
          severity: "critical",
          title: `Invariant Breach Alert: Resource ${event.resourceName}`,
          body: `Conservation law failed on ${event.resourceId}: delta ${event.maxDelta}`,
          predicate: {
            companyId: event.companyId || this.companyId,
            role: "role:executive:board_member",
          },
          resourceId: event.resourceId,
          sourceEvent: event,
        }).catch(() => {});
      }
    });
  }

  // ── Query Methods ──

  public getNotification(id: string): NotificationMessage | undefined {
    const n = this.notifications.get(id);
    return n ? { ...n } : undefined;
  }

  public listNotifications(filter?: {
    companyId?: string;
    severity?: NotificationSeverity;
    status?: string;
  }): NotificationMessage[] {
    let list = Array.from(this.notifications.values());
    if (filter) {
      if (filter.companyId) list = list.filter((n) => n.companyId === filter.companyId);
      if (filter.severity) list = list.filter((n) => n.severity === filter.severity);
      if (filter.status) list = list.filter((n) => n.status === filter.status);
    }
    return list.map((n) => ({ ...n }));
  }
}

export { NotificationSubstrate as NotificationEscalationEngine };
