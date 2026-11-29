import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  NotificationSubstrate,
  InMemoryNotificationChannel,
  SSEExecutiveCockpitChannel,
} from "../../src/lib/notifications/notification-engine";
import { IdentityAuthorityEngine } from "../../src/lib/identity/identity-authority-engine";
import { CryptographicLedger } from "../../src/lib/crypto/ledger";
import { RuntimeEventBus } from "../../src/lib/runtime/events";
import { EscalationPolicy, QuietHoursConfig } from "../../src/lib/notifications/types";
import { runtimeService } from "../../src/lib/runtime-service";

describe("Step 11: Notification & Escalation Substrate", () => {
  let ledger: CryptographicLedger;
  let eventBus: RuntimeEventBus;
  let identity: IdentityAuthorityEngine;
  let notifications: NotificationSubstrate;

  beforeEach(() => {
    ledger = new CryptographicLedger();
    eventBus = new RuntimeEventBus();
    identity = new IdentityAuthorityEngine("company-atlas", ledger, eventBus);
    notifications = new NotificationSubstrate("company-atlas", identity, ledger, eventBus);
    notifications.registerChannel(new InMemoryNotificationChannel());

    // Register test actors
    notifications.registerActor({
      id: "actor:human:cfo_sarah",
      type: "human",
      name: "Sarah (CFO)",
      companyId: "company-atlas",
      roles: ["role:finance:treasury_director"],
    });

    notifications.registerActor({
      id: "actor:human:auditor_dan",
      type: "human",
      name: "Dan (Lead Auditor)",
      companyId: "company-atlas",
      roles: ["role:audit:internal_auditor"],
    });

    notifications.registerActor({
      id: "actor:agent:settlement_bot",
      type: "agent",
      name: "SettlementBot-4",
      companyId: "company-atlas",
      roles: ["role:finance:settlement_agent"],
    });
  });

  describe("1. Role Predicate Dynamic Resolution", () => {
    it("should resolve candidate actors using role predicates and wildcard patterns", async () => {
      // 1. Exact role match
      const treasury = await notifications.resolveRecipients({
        companyId: "company-atlas",
        role: "role:finance:treasury_director",
      });
      assert.equal(treasury.length, 1);
      assert.equal(treasury[0].id, "actor:human:cfo_sarah");

      // 2. Wildcard role match ("role:finance:*")
      const allFinance = await notifications.resolveRecipients({
        companyId: "company-atlas",
        role: "role:finance:*",
      });
      assert.equal(allFinance.length, 2);
      const financeIds = allFinance.map((a) => a.id);
      assert.ok(financeIds.includes("actor:human:cfo_sarah"));
      assert.ok(financeIds.includes("actor:agent:settlement_bot"));

      // 3. Filter by actor category (humans only)
      const humansOnly = await notifications.resolveRecipients({
        companyId: "company-atlas",
        role: "role:finance:*",
        actorTypes: ["human"],
      });
      assert.equal(humansOnly.length, 1);
      assert.equal(humansOnly[0].id, "actor:human:cfo_sarah");
    });
  });

  describe("2. Lifecycle Audit Trail (queued -> delivered -> acknowledged -> acted_upon)", () => {
    it("should track complete timestamped status transitions", async () => {
      const notif = await notifications.dispatchNotification({
        companyId: "company-atlas",
        severity: "warning",
        title: "Large Wire Transfer Authorization",
        body: "Wire transfer of $85,000 to Nordea Logistics requires sign-off",
        predicate: { companyId: "company-atlas", role: "role:finance:treasury_director" },
        operationId: "op-wire-8812",
      });

      assert.equal(notif.status, "delivered");
      assert.deepEqual(notif.transitions.map(({ toState }) => toState), ["queued", "delivered"]);
      assert.equal(notif.deliveryReceipts?.[0].status, "delivered");
      assert.equal(notif.resolvedActorIds.length, 1);
      assert.equal(notif.resolvedActorIds[0], "actor:human:cfo_sarah");

      // Acknowledge
      const acked = await notifications.acknowledge(
        notif.id,
        "actor:human:cfo_sarah",
        "Reviewing invoice against bill of lading"
      );
      assert.equal(acked.status, "acknowledged");
      assert.equal(acked.acknowledgedBy, "actor:human:cfo_sarah");
      assert.ok(acked.acknowledgedAt);
      assert.equal(acked.transitions.length, 3);

      // Act upon
      const acted = await notifications.recordActedUpon(notif.id, "actor:human:cfo_sarah", {
        approved: true,
        clearingRef: "CHIPS-991204",
      });
      assert.equal(acted.status, "acted_upon");
      assert.equal(acted.actedUponBy, "actor:human:cfo_sarah");
      assert.ok(acted.actedUponAt);
      assert.equal(acted.transitions.length, 4);
    });

    it("requires an authenticated client adapter for SSE delivery", async () => {
      const withoutChannel = new NotificationSubstrate("company-atlas", identity, ledger, eventBus);
      const predicate = { companyId: "company-atlas", role: "role:finance:*" };
      const recipients = notifications.resolveRecipients(predicate);
      for (const recipient of recipients) withoutChannel.registerActor(recipient);
      let deliveredEvents = 0;
      eventBus.on("notification_dispatched", () => { deliveredEvents++; });

      const request = { companyId: predicate.companyId, severity: "warning" as const,
        title: "Two reviewers", body: "Review requested", predicate };
      const failed = await withoutChannel.dispatchNotification(request);
      assert.equal(failed.status, "failed");
      assert.deepEqual(failed.deliveryReceipts, []);
      const disconnected = new SSEExecutiveCockpitChannel(eventBus);
      assert.equal(await disconnected.isAvailable(), false);
      assert.equal((await disconnected.deliver(failed, recipients[0])).status, "failed");
      assert.equal(deliveredEvents, 0);

      withoutChannel.registerChannel(new SSEExecutiveCockpitChannel(eventBus, {
        isAvailable: async () => true,
        accept: async (_notification, recipient) => recipient.id === recipients[0].id,
      }));
      const partial = await withoutChannel.dispatchNotification({ ...request, title: "Partially reachable reviewers" });
      assert.equal(partial.status, "sent");
      assert.deepEqual(partial.deliveryReceipts?.map(({ status }) => status), ["delivered", "failed"]);
      assert.equal(deliveredEvents, 1);
    });
  });

  describe("3. Multi-Tier Autonomous Escalation", () => {
    it("should autonomously escalate to Tier 1 when Tier 0 times out unacknowledged", async () => {
      const escalationPolicy: EscalationPolicy = {
        id: "policy-treasury-escalation",
        name: "Treasury Approval Escalation",
        companyId: "company-atlas",
        triggerConditions: {
          minSeverity: "warning",
          eventTypes: ["governance_update"],
        },
        tiers: [
          {
            tierNumber: 0,
            timeoutSeconds: 0, // Instant timeout for test
            target: { companyId: "company-atlas", role: "role:finance:settlement_agent" },
            channels: ["in_memory"],
          },
          {
            tierNumber: 1,
            timeoutSeconds: 300,
            target: { companyId: "company-atlas", role: "role:finance:treasury_director" },
            channels: ["in_memory", "sse_cockpit"],
          },
        ],
      };

      notifications.registerEscalationPolicy(escalationPolicy);

      const notif = await notifications.dispatchNotification({
        companyId: "company-atlas",
        policyId: "policy-treasury-escalation",
        severity: "warning",
        title: "Escalation Policy Test",
        body: "Multi-tier escalation test",
        predicate: { companyId: "company-atlas", role: "role:finance:settlement_agent" },
      });

      assert.equal(notif.currentTierIndex, 0);
      assert.equal(notif.resolvedActorIds[0], "actor:agent:settlement_bot");

      // Process timeouts
      const escalatedAt = Date.parse(notif.createdAt) + 600_000;
      const result = await notifications.processEscalationTimeouts(escalatedAt);
      assert.equal(result.escalatedCount, 1);

      const updated = notifications.getNotification(notif.id)!;
      assert.equal(updated.currentTierIndex, 1);
      assert.equal(updated.status, "escalated");
      assert.equal(updated.tierStartedAt, new Date(escalatedAt).toISOString());
      assert.equal(updated.resolvedActorIds[0], "actor:human:cfo_sarah");
      assert.ok(updated.transitions.some((t) => t.toState === "escalated"));
      assert.equal((await notifications.processEscalationTimeouts(escalatedAt + 299_999)).timedOutCount, 0);
      assert.equal((await notifications.processEscalationTimeouts(escalatedAt + 300_000)).timedOutCount, 1);
    });
  });

  describe("4. Quiet Hours Filtering with Severity Bypass", () => {
    it("should buffer non-critical alerts during quiet hours while passing critical/emergency alerts", async () => {
      // Set quiet hours spanning all 24 hours (0 to 24)
      notifications.setQuietHours("company-atlas", {
        enabled: true,
        timezone: "UTC",
        startHour: 0,
        endHour: 24,
        bypassSeverities: ["critical", "emergency"],
      });

      // 1. Info / warning alert: should be buffered (queued)
      const warningNotif = await notifications.dispatchNotification({
        companyId: "company-atlas",
        severity: "warning",
        title: "Routine System Warning",
        body: "Minor telemetry drift detected",
        predicate: { companyId: "company-atlas", role: "role:finance:treasury_director" },
      });
      assert.equal(warningNotif.status, "queued");

      // 2. Critical alert: must bypass quiet hours and be delivered immediately
      const criticalNotif = await notifications.dispatchNotification({
        companyId: "company-atlas",
        severity: "critical",
        title: "Critical Resource Invariant Breach",
        body: "Conservation law failure on USD Escrow",
        predicate: { companyId: "company-atlas", role: "role:finance:treasury_director" },
      });
      assert.equal(criticalNotif.status, "delivered");

      const releasedAt = Date.parse(warningNotif.createdAt) + 600_000;
      await notifications.processEscalationTimeouts(releasedAt);
      assert.equal(notifications.getNotification(warningNotif.id)?.status, "queued");
      notifications.setQuietHours("company-atlas", {
        enabled: false, timezone: "UTC", startHour: 0, endHour: 24, bypassSeverities: [],
      });
      await notifications.processEscalationTimeouts(releasedAt);
      assert.equal(notifications.getNotification(warningNotif.id)?.status, "delivered");
      assert.equal(notifications.getNotification(warningNotif.id)?.tierStartedAt, new Date(releasedAt).toISOString());
    });
  });

  describe("5. Sliding-Window Storm Throttling", () => {
    it("should throttle duplicate recurring warnings within 60-second window", async () => {
      const first = await notifications.dispatchNotification({
        companyId: "company-atlas",
        severity: "warning",
        title: "Repeated Sensor Ping Error",
        body: "Sensor 42 disconnected",
        operationId: "op-sensor-42",
        predicate: { companyId: "company-atlas", role: "role:finance:treasury_director" },
      });

      const second = await notifications.dispatchNotification({
        companyId: "company-atlas",
        severity: "warning",
        title: "Repeated Sensor Ping Error",
        body: "Sensor 42 disconnected",
        operationId: "op-sensor-42",
        predicate: { companyId: "company-atlas", role: "role:finance:treasury_director" },
      });

      // Second identical alert is throttled and returns existing
      assert.equal(first.id, second.id);
      assert.equal(notifications.listNotifications().length, 1);
    });

    it("should never throttle critical or emergency alerts", async () => {
      const c1 = await notifications.dispatchNotification({
        companyId: "company-atlas",
        severity: "critical",
        title: "Emergency Reactor Overheat",
        body: "Immediate shutoff required",
        predicate: { companyId: "company-atlas", role: "role:finance:treasury_director" },
      });

      const c2 = await notifications.dispatchNotification({
        companyId: "company-atlas",
        severity: "critical",
        title: "Emergency Reactor Overheat",
        body: "Immediate shutoff required",
        predicate: { companyId: "company-atlas", role: "role:finance:treasury_director" },
      });

      // Both critical alerts must be delivered independently
      assert.notEqual(c1.id, c2.id);
      assert.equal(notifications.listNotifications({ severity: "critical" }).length, 2);
    });
  });

  describe("6. EventBus Automatic Event Dispatching", () => {
    it("should automatically dispatch escalation alert when governance_update event is emitted", async () => {
      const initialCount = notifications.listNotifications().length;

      // Emit pending governance approval on EventBus
      eventBus.emitGovernanceUpdate({
        companyId: "company-atlas",
        approvalId: "appr-wire-99",
        operationId: "op-settle-99",
        actionName: "supplier_invoice_settlement",
        status: "pending",
        amount: 84250,
        pendingCount: 1,
        timestamp: new Date().toISOString(),
      });

      // Allow async event delivery
      await new Promise((r) => setTimeout(r, 20));

      // Notification must have been dispatched
      const updatedList = notifications.listNotifications();
      assert.ok(updatedList.length > initialCount);

      const dispatched = updatedList.find((n) => n.operationId === "op-settle-99");
      assert.ok(dispatched);
      assert.match(dispatched.title, /Governance Approval Required/);
    });
  });

  describe("7. EconaraRuntimeService Substrate Integration", () => {
    it("should expose NotificationSubstrate on runtimeService singleton", () => {
      assert.ok(runtimeService.notifications);
      const list = runtimeService.listNotifications();
      assert.ok(Array.isArray(list));
    });
  });
});
