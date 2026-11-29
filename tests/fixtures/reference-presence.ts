import type { PresenceRegistry } from "@/lib/multiplayer/presence-registry";

export function seedReferenceAgents(registry: PresenceRegistry, companyId: string, defaultWorkspaceId: string, defaultProjectId: string) {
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
    registry.registerHeartbeat({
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
