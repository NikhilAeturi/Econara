import { seedReferenceAgents } from "../fixtures/reference-presence";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { PresenceRegistry } from "../../src/lib/multiplayer/presence-registry";
import { OCCAlertEngine } from "../../src/lib/multiplayer/occ-alerter";
import { RuntimeEventBus } from "../../src/lib/runtime/events";
import { ScopedHierarchyEventBus } from "../../src/lib/hierarchy/event-bus";
import { checkFootprintDisjoint } from "../../src/lib/runtime/state-footprint";
import type { PresenceEvent, OCCContentionEvent } from "../../src/lib/multiplayer/types";

describe("Phase 5: Real-Time Multiplayer Presence & OCC Alerting", () => {
  let eventBus: RuntimeEventBus;
  let scopedBus: ScopedHierarchyEventBus;
  let registry: PresenceRegistry;
  let occEngine: OCCAlertEngine;

  beforeEach(() => {
    eventBus = new RuntimeEventBus();
    scopedBus = new ScopedHierarchyEventBus(eventBus);
    registry = new PresenceRegistry({
      defaultTtlMs: 200, // 200ms for fast testing
      eventBus,
      scopedBus,
    });
    occEngine = new OCCAlertEngine({
      maxHistory: 50,
      eventBus,
      scopedBus,
    });
  });

  // ── 1. Presence Heartbeat & Lifecycle ──

  describe("1. Presence Registration & Heartbeat Lifecycle", () => {
    it("registers initial heartbeat as new join and emits presence_join event", () => {
      const capturedEvents: PresenceEvent[] = [];
      eventBus.on("presence_update", (evt: PresenceEvent) => {
        capturedEvents.push(evt);
      });

      const { presence, isNewJoin } = registry.registerHeartbeat({
        actorId: "actor-alice",
        name: "Alice Operator",
        actorType: "human",
        status: "online",
        scope: {
          level: "project",
          companyId: "company-atlas",
          workspaceId: "ws-ops",
          projectId: "proj-logistics",
        },
        activeChannelId: "mission-control",
        roles: ["operator", "role:admin"],
      });

      assert.equal(isNewJoin, true);
      assert.equal(presence.actorId, "actor-alice");
      assert.equal(presence.name, "Alice Operator");
      assert.equal(presence.actorType, "human");
      assert.equal(presence.status, "online");
      assert.equal(presence.scope.projectId, "proj-logistics");
      assert.equal(presence.activeChannelId, "mission-control");
      assert.equal(typeof presence.colorIndex, "number");

      assert.equal(capturedEvents.length, 1);
      assert.equal(capturedEvents[0].type, "presence_join");
      assert.equal(capturedEvents[0].presence.actorId, "actor-alice");
    });

    it("subsequent heartbeats within TTL update timestamp and emit presence_heartbeat", async () => {
      registry.registerHeartbeat({
        actorId: "actor-bob",
        name: "Bob Dispatcher",
        actorType: "human",
        scope: {
          level: "project",
          companyId: "company-atlas",
          workspaceId: "ws-ops",
          projectId: "proj-logistics",
        },
        activeChannelId: "dispatch-map",
      });

      const capturedEvents: PresenceEvent[] = [];
      eventBus.on("presence_update", (evt: PresenceEvent) => {
        capturedEvents.push(evt);
      });

      const { presence, isNewJoin } = registry.registerHeartbeat({
        actorId: "actor-bob",
        name: "Bob Dispatcher",
        status: "busy",
        scope: {
          level: "project",
          companyId: "company-atlas",
          workspaceId: "ws-ops",
          projectId: "proj-logistics",
        },
        activeChannelId: "trading-terminal",
      });

      assert.equal(isNewJoin, false);
      assert.equal(presence.status, "busy");
      assert.equal(presence.activeChannelId, "trading-terminal");

      assert.equal(capturedEvents.length, 1);
      assert.equal(capturedEvents[0].type, "presence_heartbeat");
    });

    it("explicit departure removes actor and emits presence_leave", () => {
      registry.registerHeartbeat({
        actorId: "actor-charlie",
        name: "Charlie",
        scope: {
          level: "company",
          companyId: "company-atlas",
        },
      });

      const capturedEvents: PresenceEvent[] = [];
      eventBus.on("presence_update", (evt: PresenceEvent) => {
        capturedEvents.push(evt);
      });

      const removed = registry.leave("actor-charlie");
      assert.equal(removed, true);

      // Verify no longer present
      const active = registry.getPresence({ level: "company", companyId: "company-atlas" });
      assert.equal(active.find((a) => a.actorId === "actor-charlie"), undefined);

      assert.equal(capturedEvents.length, 1);
      assert.equal(capturedEvents[0].type, "presence_leave");
      assert.equal(capturedEvents[0].presence.actorId, "actor-charlie");
      assert.equal(capturedEvents[0].presence.status, "offline");

      // Repeated leave returns false
      assert.equal(registry.leave("actor-charlie"), false);
    });

    it("prunes expired heartbeats exceeding TTL and emits presence_leave", async () => {
      registry.registerHeartbeat({
        actorId: "actor-stale",
        name: "Stale Actor",
        scope: {
          level: "company",
          companyId: "company-atlas",
        },
      });

      // Wait beyond the 200ms TTL
      await new Promise((r) => setTimeout(r, 250));

      const capturedEvents: PresenceEvent[] = [];
      eventBus.on("presence_update", (evt: PresenceEvent) => {
        capturedEvents.push(evt);
      });

      const pruned = registry.pruneExpired(200);
      assert.equal(pruned.length, 1);
      assert.equal(pruned[0].actorId, "actor-stale");

      assert.equal(capturedEvents.length, 1);
      assert.equal(capturedEvents[0].type, "presence_leave");

      // getPresence should return empty
      const active = registry.getPresence({ level: "company", companyId: "company-atlas" });
      assert.equal(active.length, 0);
    });
  });

  // ── 2. Scoped Hierarchy Presence Filtering ──

  describe("2. Scoped Hierarchy Presence Filtering", () => {
    beforeEach(() => {
      // Seed actors across different scopes
      registry.registerHeartbeat({
        actorId: "exec-1",
        name: "CEO",
        actorType: "human",
        scope: { level: "company", companyId: "company-atlas" },
      });

      registry.registerHeartbeat({
        actorId: "ws1-op",
        name: "Fleet Ops Lead",
        actorType: "human",
        scope: { level: "workspace", companyId: "company-atlas", workspaceId: "ws-fleet" },
      });

      registry.registerHeartbeat({
        actorId: "proj1-op",
        name: "Asia Route Manager",
        actorType: "human",
        scope: {
          level: "project",
          companyId: "company-atlas",
          workspaceId: "ws-fleet",
          projectId: "proj-asia",
        },
        activeChannelId: "dispatch-map",
      });

      registry.registerHeartbeat({
        actorId: "proj1-trader",
        name: "Fuel Hedger",
        actorType: "human",
        scope: {
          level: "project",
          companyId: "company-atlas",
          workspaceId: "ws-fleet",
          projectId: "proj-asia",
        },
        activeChannelId: "trading-terminal",
      });

      registry.registerHeartbeat({
        actorId: "other-company-user",
        name: "External Auditor",
        actorType: "human",
        scope: { level: "company", companyId: "company-external" },
      });
    });

    it("filters presence by company scope cleanly", () => {
      const atlasActors = registry.getPresence({ level: "company", companyId: "company-atlas" });
      assert.equal(atlasActors.length, 4);

      const externalActors = registry.getPresence({ level: "company", companyId: "company-external" });
      assert.equal(externalActors.length, 1);
      assert.equal(externalActors[0].actorId, "other-company-user");
    });

    it("filters presence by workspace scope cleanly", () => {
      const fleetActors = registry.getPresence({
        level: "workspace",
        companyId: "company-atlas",
        workspaceId: "ws-fleet",
      });
      assert.equal(fleetActors.length, 3);
      assert.equal(fleetActors.some((a) => a.actorId === "exec-1"), false);
    });

    it("filters presence by project scope cleanly", () => {
      const projActors = registry.getPresence({
        level: "project",
        companyId: "company-atlas",
        workspaceId: "ws-fleet",
        projectId: "proj-asia",
      });
      assert.equal(projActors.length, 2);
      assert.equal(projActors.some((a) => a.actorId === "proj1-op"), true);
      assert.equal(projActors.some((a) => a.actorId === "proj1-trader"), true);
    });

    it("filters channel presence within a project", () => {
      const dispatchActors = registry.getChannelPresence("proj-asia", "dispatch-map");
      assert.equal(dispatchActors.length, 1);
      assert.equal(dispatchActors[0].actorId, "proj1-op");

      const tradingActors = registry.getChannelPresence("proj-asia", "trading-terminal");
      assert.equal(tradingActors.length, 1);
      assert.equal(tradingActors[0].actorId, "proj1-trader");
    });
  });

  // ── 3. Autonomous Agents & Presence Stats ──

  describe("3. Autonomous Agent Presence & Roster Stats", () => {
    it("accurately distinguishes human operators from autonomous agents", () => {
      registry.registerHeartbeat({
        actorId: "human-1",
        name: "Sarah Connors",
        actorType: "human",
        scope: { level: "company", companyId: "company-atlas" },
      });

      registry.registerHeartbeat({
        actorId: "agent-1",
        name: "Autonomous Fuel Hedger",
        actorType: "agent",
        scope: { level: "company", companyId: "company-atlas" },
      });

      const stats = registry.getStats();
      assert.equal(stats.totalOnline, 2);
      assert.equal(stats.humans, 1);
      assert.equal(stats.agents, 1);
    });

    it("seeds reference autonomous enterprise agents", () => {
      seedReferenceAgents(registry, "company-atlas", "ws-fleet", "proj-asia");

      const stats = registry.getStats();
      assert.equal(stats.agents >= 3, true);

      const fleetAgent = registry.getActorPresence("agent_fleet_dispatcher");
      assert.ok(fleetAgent);
      assert.equal(fleetAgent.actorType, "agent");
      assert.equal(fleetAgent.activeChannelId, "dispatch-map");

      const treasuryAgent = registry.getActorPresence("agent_treasury_arbiter");
      assert.ok(treasuryAgent);
      assert.equal(treasuryAgent.activeChannelId, "trading-terminal");

      const crmAgent = registry.getActorPresence("agent_crm_deal_closer");
      assert.ok(crmAgent);
      assert.equal(crmAgent.activeChannelId, "crm-pipeline");
    });
  });

  // ── 4. Optimistic Concurrency Contention Engine ──

  describe("4. Optimistic Concurrency Contention Alert Engine (arXiv:2610.03140)", () => {
    it("detects Bernstein disjointness violation on concurrent state footprints", () => {
      // Operation A writes to resource capacity
      const footprintA = {
        readKeys: ["res:index"],
        writeKeys: ["res:compute:h100_cluster"],
      };

      // Operation B reads and writes to that exact same resource
      const footprintB = {
        readKeys: ["res:compute:h100_cluster"],
        writeKeys: ["res:compute:h100_cluster:reservations"],
      };

      const conflictCheck = checkFootprintDisjoint(footprintA, footprintB);
      assert.equal(conflictCheck.isDisjoint, false);
      assert.deepEqual(conflictCheck.conflicts, ["res:compute:h100_cluster"]);
    });

    it("records contention event, maintains sliding history, and broadcasts alerts", () => {
      const capturedEvents: OCCContentionEvent[] = [];
      eventBus.on("occ_contention", (evt: OCCContentionEvent) => {
        capturedEvents.push(evt);
      });

      const contention = occEngine.recordContention({
        companyId: "company-atlas",
        workspaceId: "ws-ops",
        projectId: "proj-compute",
        conflictingOperationId: "op-human-dispatch",
        currentOperationId: "op-agent-hedging",
        conflictingKeys: ["res:compute:h100_cluster"],
        conflictingActors: {
          primary: "Operator Sarah",
          secondary: "Autonomous Hedging Agent",
        },
        resolution: "saga_compensated",
        compensationStatus: "Backward Saga compensation applied: state footprint isolated & reconciled.",
      });

      assert.equal(contention.type, "occ_contention");
      assert.equal(contention.conflictingOperationId, "op-human-dispatch");
      assert.equal(contention.resolution, "saga_compensated");

      // Verify event bus delivery
      assert.equal(capturedEvents.length, 1);
      assert.equal(capturedEvents[0].conflictingKeys[0], "res:compute:h100_cluster");

      // Verify sliding history retrieval
      const history = occEngine.getRecentContentions({
        level: "project",
        companyId: "company-atlas",
        workspaceId: "ws-ops",
        projectId: "proj-compute",
      });
      assert.equal(history.length, 1);
      assert.equal(history[0].currentOperationId, "op-agent-hedging");
    });

    it("enforces maxHistory sliding window limit without memory leaks", () => {
      const smallOcc = new OCCAlertEngine({ maxHistory: 3 });

      for (let i = 1; i <= 5; i++) {
        smallOcc.recordContention({
          companyId: "company-atlas",
          conflictingOperationId: `op-${i}`,
          currentOperationId: `curr-${i}`,
          conflictingKeys: [`key-${i}`],
          resolution: "saga_compensated",
        });
      }

      const all = smallOcc.getRecentContentions();
      assert.equal(all.length, 3);
      assert.equal(all[0].conflictingOperationId, "op-5");
      assert.equal(all[2].conflictingOperationId, "op-3");
    });
  });

  // ── 5. Scoped Event Bus Multiplexing ──

  describe("5. Scoped Event Bus Multiplexing", () => {
    it("delivers scoped presence and occ events strictly to relevant scope subscribers", () => {
      const projAsiaEvents: any[] = [];
      const wsFleetEvents: any[] = [];

      scopedBus.subscribe(
        { level: "project", companyId: "company-atlas", workspaceId: "ws-fleet", projectId: "proj-asia" },
        (e) => projAsiaEvents.push(e)
      );

      scopedBus.subscribe(
        { level: "workspace", companyId: "company-atlas", workspaceId: "ws-fleet" },
        (e) => wsFleetEvents.push(e)
      );

      // 1. Emit project-scoped presence
      registry.registerHeartbeat({
        actorId: "actor-asia-lead",
        name: "Asia Lead",
        scope: {
          level: "project",
          companyId: "company-atlas",
          workspaceId: "ws-fleet",
          projectId: "proj-asia",
        },
      });

      assert.equal(projAsiaEvents.length, 1);
      assert.equal(wsFleetEvents.length, 1);

      // 2. Emit another project in the same workspace
      registry.registerHeartbeat({
        actorId: "actor-europe-lead",
        name: "Europe Lead",
        scope: {
          level: "project",
          companyId: "company-atlas",
          workspaceId: "ws-fleet",
          projectId: "proj-europe",
        },
      });

      // proj-asia subscriber should NOT receive proj-europe event
      assert.equal(projAsiaEvents.length, 1);
      // but workspace subscriber receives all child project events
      assert.equal(wsFleetEvents.length, 2);
    });
  });
});
