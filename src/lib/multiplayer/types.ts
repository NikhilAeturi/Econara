import { z } from "zod";
import type { HierarchyScope } from "../hierarchy/types";

export type ActorType = "human" | "agent" | "system";
export type PresenceStatus = "online" | "idle" | "busy" | "offline";

export interface ActorPresence {
  actorId: string;
  name: string;
  actorType: ActorType;
  status: PresenceStatus;
  scope: HierarchyScope;
  activeChannelId?: string;
  lastHeartbeat: string;
  roles: string[];
  colorIndex: number;
  metadata?: Record<string, unknown>;
}

export const HeartbeatInputSchema = z.object({
  actorId: z.string().min(1, "actorId is required"),
  name: z.string().optional(),
  actorType: z.enum(["human", "agent", "system"]).default("human"),
  status: z.enum(["online", "idle", "busy", "offline"]).default("online"),
  scope: z.object({
    level: z.enum(["company", "workspace", "project"]).optional(),
    companyId: z.string().min(1),
    workspaceId: z.string().optional(),
    projectId: z.string().optional(),
  }),
  activeChannelId: z.string().optional(),
  roles: z.array(z.string()).default([]),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type HeartbeatInput = z.input<typeof HeartbeatInputSchema>;
export type HeartbeatOutput = z.output<typeof HeartbeatInputSchema>;

export type PresenceEventType =
  | "presence_join"
  | "presence_leave"
  | "presence_heartbeat"
  | "presence_roster";

export interface PresenceEvent {
  type: PresenceEventType;
  presence: ActorPresence;
  scope: HierarchyScope;
  roster?: ActorPresence[];
  timestamp: string;
}

export interface OCCContentionEvent {
  type: "occ_contention";
  companyId: string;
  workspaceId?: string;
  projectId?: string;
  conflictingOperationId: string;
  currentOperationId: string;
  conflictingKeys: string[];
  conflictingActors?: {
    primary: string;
    secondary: string;
  };
  resolution: "saga_compensated" | "retry_scheduled" | "aborted";
  compensationStatus?: string;
  readSet?: string[];
  writeSet?: string[];
  timestamp: string;
}

export interface PresenceStats {
  totalOnline: number;
  humans: number;
  agents: number;
  byScope: {
    company: number;
    workspaces: Record<string, number>;
    projects: Record<string, number>;
  };
}
