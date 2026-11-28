import {
  ActorPresence,
  HeartbeatInput,
  HeartbeatInputSchema,
  PresenceEvent,
  PresenceStats,
} from "./types";
import type { HierarchyScope } from "../hierarchy/types";
import { RuntimeEventBus } from "../runtime/events";
import { ScopedHierarchyEventBus } from "../hierarchy/event-bus";

/**
 * Calculates a deterministic color index (0-7) for an actor.
 */
function getDeterministicColor(actorId: string): number {
  let hash = 0;
  for (let i = 0; i < actorId.length; i++) {
    hash = (hash << 5) - hash + actorId.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % 8;
}

export interface PresenceRegistryOptions {
  defaultTtlMs?: number;
  eventBus?: RuntimeEventBus;
  scopedBus?: ScopedHierarchyEventBus;
}

export class PresenceRegistry {
  private readonly roster = new Map<string, ActorPresence>();
  public readonly defaultTtlMs: number;
  private readonly eventBus?: RuntimeEventBus;
  private readonly scopedBus?: ScopedHierarchyEventBus;

  constructor(options: PresenceRegistryOptions = {}) {
    this.defaultTtlMs = options.defaultTtlMs ?? 30_000; // 30s TTL
    this.eventBus = options.eventBus;
    this.scopedBus = options.scopedBus;
  }

  /**
   * Registers or refreshes an actor's presence heartbeat.
   * Emits presence_join if the actor is newly seen or previously expired,
   * otherwise emits presence_heartbeat.
   */
  public registerHeartbeat(rawInput: HeartbeatInput): {
    presence: ActorPresence;
    isNewJoin: boolean;
  } {
    const input = HeartbeatInputSchema.parse(rawInput);
    const now = new Date();
    const nowIso = now.toISOString();

    const existing = this.roster.get(input.actorId);
    const isExpired =
      existing &&
      now.getTime() - new Date(existing.lastHeartbeat).getTime() > this.defaultTtlMs;
    const isNewJoin: boolean = !existing || Boolean(isExpired);

    const level =
      input.scope.level ||
      (input.scope.projectId
        ? "project"
        : input.scope.workspaceId
        ? "workspace"
        : "company");

    const presence: ActorPresence = {
      actorId: input.actorId,
      name:
        input.name ||
        existing?.name ||
        (input.actorType === "agent"
          ? `Agent ${input.actorId.slice(0, 6)}`
          : `Operator ${input.actorId.slice(0, 6)}`),
      actorType: input.actorType,
      status: input.status,
      scope: {
        level,
        companyId: input.scope.companyId,
        workspaceId: input.scope.workspaceId,
        projectId: input.scope.projectId,
      },
      activeChannelId: input.activeChannelId ?? existing?.activeChannelId,
      lastHeartbeat: nowIso,
      roles: input.roles.length > 0 ? input.roles : existing?.roles || ["operator"],
      colorIndex: existing?.colorIndex ?? getDeterministicColor(input.actorId),
      metadata: input.metadata ?? existing?.metadata,
    };

    this.roster.set(input.actorId, presence);

    const eventType = isNewJoin ? "presence_join" : "presence_heartbeat";
    this.broadcastPresenceEvent({
      type: eventType,
      presence,
      scope: presence.scope,
      timestamp: nowIso,
    });

    return { presence, isNewJoin };
  }

  /**
   * Explicitly marks an actor as leaving the platform/scope.
   */
  public leave(actorId: string): boolean {
    const existing = this.roster.get(actorId);
    if (!existing) return false;

    this.roster.delete(actorId);

    const nowIso = new Date().toISOString();
    const presence: ActorPresence = {
      ...existing,
      status: "offline",
      lastHeartbeat: nowIso,
    };

    this.broadcastPresenceEvent({
      type: "presence_leave",
      presence,
      scope: existing.scope,
      timestamp: nowIso,
    });

    return true;
  }

  /**
   * Scans for stale actors exceeding TTL and prunes them from the roster.
   */
  public pruneExpired(ttlMs = this.defaultTtlMs): ActorPresence[] {
    const now = Date.now();
    const pruned: ActorPresence[] = [];

    for (const [actorId, presence] of this.roster.entries()) {
      // Autonomous enterprise agents remain standing in the kernel runtime
      const isCustomTtl = ttlMs !== this.defaultTtlMs;
      const effectiveTtl =
        presence.actorType === "agent" && !isCustomTtl
          ? 24 * 60 * 60 * 1000
          : ttlMs;

      const elapsed = now - new Date(presence.lastHeartbeat).getTime();
      if (elapsed > effectiveTtl) {
        this.roster.delete(actorId);
        pruned.push(presence);

        const nowIso = new Date().toISOString();
        this.broadcastPresenceEvent({
          type: "presence_leave",
          presence: { ...presence, status: "offline", lastHeartbeat: nowIso },
          scope: presence.scope,
          timestamp: nowIso,
        });
      }
    }

    return pruned;
  }

  /**
   * Retrieves active actors matching the given scope.
   */
  public getPresence(scope: HierarchyScope, includeStale = false): ActorPresence[] {
    if (!includeStale) {
      this.pruneExpired();
    }

    const results: ActorPresence[] = [];

    for (const presence of this.roster.values()) {
      if (presence.status === "offline") continue;
      if (presence.scope.companyId !== scope.companyId) continue;

      if (scope.workspaceId && presence.scope.workspaceId !== scope.workspaceId) {
        continue;
      }

      if (scope.projectId && presence.scope.projectId !== scope.projectId) {
        continue;
      }

      results.push(presence);
    }

    return results;
  }

  /**
   * Retrieves active collaborators viewing a specific channel within a project.
   */
  public getChannelPresence(projectId: string, channelId: string): ActorPresence[] {
    this.pruneExpired();
    const results: ActorPresence[] = [];

    for (const presence of this.roster.values()) {
      if (
        presence.status !== "offline" &&
        presence.scope.projectId === projectId &&
        presence.activeChannelId === channelId
      ) {
        results.push(presence);
      }
    }

    return results;
  }

  /**
   * Returns high-level presence statistics.
   */
  public getStats(): PresenceStats {
    this.pruneExpired();

    let humans = 0;
    let agents = 0;
    const workspaces: Record<string, number> = {};
    const projects: Record<string, number> = {};

    for (const presence of this.roster.values()) {
      if (presence.status === "offline") continue;

      if (presence.actorType === "agent") agents++;
      else humans++;

      if (presence.scope.workspaceId) {
        workspaces[presence.scope.workspaceId] =
          (workspaces[presence.scope.workspaceId] || 0) + 1;
      }
      if (presence.scope.projectId) {
        projects[presence.scope.projectId] =
          (projects[presence.scope.projectId] || 0) + 1;
      }
    }

    return {
      totalOnline: humans + agents,
      humans,
      agents,
      byScope: {
        company: humans + agents,
        workspaces,
        projects,
      },
    };
  }

  /**
   * Direct lookup for an actor's presence.
   */
  public getActorPresence(actorId: string): ActorPresence | undefined {
    return this.roster.get(actorId);
  }

  /**
   * Clears all roster entries (used for tests).
   */
  public clear(): void {
    this.roster.clear();
  }

  /**
   * Seeds active autonomous agents to make the enterprise platform immediately multiplayer.
   */
  public seedReferenceAgents(
    companyId: string,
    defaultWorkspaceId = "ws-global-supply",
    defaultProjectId = "proj-asia-express"
  ): void {
    const defaultAgents: Array<{
      actorId: string;
      name: string;
      roles: string[];
      channelId: string;
    }> = [
      {
        actorId: "agent_fleet_dispatcher",
        name: "Autonomous Fleet Dispatcher",
        roles: ["role:dispatcher", "agent", "fleet:manager"],
        channelId: "dispatch-map",
      },
      {
        actorId: "agent_treasury_arbiter",
        name: "Sovereign Treasury Arbiter",
        roles: ["role:treasurer", "agent", "financial:officer"],
        channelId: "trading-terminal",
      },
      {
        actorId: "agent_crm_deal_closer",
        name: "Autonomous Revenue Closer",
        roles: ["role:revenue_lead", "agent", "crm:sales_lead"],
        channelId: "crm-pipeline",
      },
    ];

    for (const agent of defaultAgents) {
      this.registerHeartbeat({
        actorId: agent.actorId,
        name: agent.name,
        actorType: "agent",
        status: "online",
        scope: {
          companyId,
          workspaceId: defaultWorkspaceId,
          projectId: defaultProjectId,
        },
        activeChannelId: agent.channelId,
        roles: agent.roles,
        metadata: {
          autonomousEngine: "Econara Kernel v1.0",
          concurrencyModel: "State Footprint OCC (arXiv:2610.03140)",
        },
      });
    }
  }

  /**
   * Broadcasts presence events across the event buses.
   */
  private broadcastPresenceEvent(event: PresenceEvent): void {
    if (this.eventBus) {
      (this.eventBus as any).emit(event.type, event);
      this.eventBus.emit("presence_update", event);
    }

    if (this.scopedBus) {
      this.scopedBus.emit({
        eventId: `evt-presence-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: event.type as any,
        companyId: event.scope.companyId,
        workspaceId: event.scope.workspaceId,
        projectId: event.scope.projectId,
        payload: {
          presence: event.presence,
          status: event.presence.status,
          channelId: event.presence.activeChannelId,
        },
        timestamp: event.timestamp,
      });
    }
  }
}
