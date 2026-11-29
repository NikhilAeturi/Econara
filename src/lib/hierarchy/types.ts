import { z } from "zod";
import { ResourceCapacities } from "../runtime/invariants";

export type HierarchyScopeLevel = "company" | "workspace" | "project";

export interface HierarchyScope {
  level: HierarchyScopeLevel;
  companyId: string;
  workspaceId?: string;
  projectId?: string;
}

export type EntityStatus = "active" | "standby" | "completed" | "archived" | "suspended";
export type ProjectHealth = "healthy" | "warning" | "idle";

// ── Company Data Model ──

export interface Company {
  id: string;
  name: string;
  currencyUnit: string;
  rootPublicKeyHex: string;
  status: EntityStatus;
  createdAt: string;
  updatedAt: string;
  metadata?: Record<string, unknown>;
}

export const CompanySchema = z.object({
  id: z.string().min(1).regex(/^[a-zA-Z0-9_-]+$/, "Company ID must contain only alphanumeric characters, dashes, or underscores"),
  name: z.string().min(1),
  currencyUnit: z.string().length(3),
  rootPublicKeyHex: z.string().min(32),
  status: z.enum(["active", "standby", "completed", "archived", "suspended"]).default("active"),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface CreateCompanyInput {
  id: string;
  name: string;
  currencyUnit?: string;
  rootPublicKeyHex?: string;
  metadata?: Record<string, unknown>;
}

// ── Workspace Data Model ──

export interface Workspace {
  id: string;
  companyId: string;
  name: string;
  slug: string;
  description: string;
  status: EntityStatus;
  installedApps: string[];
  createdAt: string;
  updatedAt: string;
  metadata?: Record<string, unknown>;
}

export const WorkspaceSchema = z.object({
  id: z.string().min(1).regex(/^[a-zA-Z0-9_-]+$/, "Workspace ID must contain only alphanumeric characters, dashes, or underscores"),
  companyId: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1).regex(/^[a-z0-9-]+$/, "Slug must contain only lowercase alphanumeric characters and dashes"),
  description: z.string().default(""),
  status: z.enum(["active", "standby", "completed", "archived", "suspended"]).default("active"),
  installedApps: z.array(z.string()).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface CreateWorkspaceInput {
  id?: string;
  name: string;
  slug?: string;
  description?: string;
  installedApps?: string[];
  metadata?: Record<string, unknown>;
}

export interface UpdateWorkspaceInput {
  name?: string;
  description?: string;
  status?: EntityStatus;
  installedApps?: string[];
  metadata?: Record<string, unknown>;
}

// ── Project & Channel Data Model ──

export interface ProjectChannelConfig {
  id: string;
  name: string;
  type: "standard_primitive" | "byoc_app";
  slug: string;
  enabled: boolean;
  order: number;
  config?: Record<string, unknown>;
}

export const ProjectChannelConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(["standard_primitive", "byoc_app"]),
  slug: z.string().min(1),
  enabled: z.boolean().default(true),
  order: z.number().int().nonnegative().default(0),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const DEFAULT_PROJECT_CHANNELS: ProjectChannelConfig[] = [
  {
    id: "ch-mission-control",
    name: "Mission Control",
    type: "standard_primitive",
    slug: "mission-control",
    enabled: true,
    order: 0,
  },
  {
    id: "ch-resources-budget",
    name: "Resources & Budget",
    type: "standard_primitive",
    slug: "resources-budget",
    enabled: true,
    order: 1,
  },
  {
    id: "ch-agent-operations",
    name: "Agent Operations",
    type: "standard_primitive",
    slug: "agent-operations",
    enabled: true,
    order: 2,
  },
  {
    id: "ch-commitments-slas",
    name: "Commitments & SLAs",
    type: "standard_primitive",
    slug: "commitments-slas",
    enabled: true,
    order: 3,
  },
  {
    id: "ch-files",
    name: "Files",
    type: "standard_primitive",
    slug: "files",
    enabled: true,
    order: 4,
  },
  {
    id: "ch-team-access",
    name: "Team & Access",
    type: "standard_primitive",
    slug: "team-access",
    enabled: true,
    order: 5,
  },
  {
    id: "ch-channel-settings",
    name: "Channel Settings",
    type: "standard_primitive",
    slug: "channel-settings",
    enabled: true,
    order: 6,
  },
];

export interface Project {
  id: string;
  workspaceId: string;
  companyId: string;
  name: string;
  slug: string;
  description: string;
  status: EntityStatus;
  health: ProjectHealth;
  channels: ProjectChannelConfig[];
  createdAt: string;
  updatedAt: string;
  metadata?: Record<string, unknown>;
}

export const ProjectSchema = z.object({
  id: z.string().min(1).regex(/^[a-zA-Z0-9_-]+$/, "Project ID must contain only alphanumeric characters, dashes, or underscores"),
  workspaceId: z.string().min(1),
  companyId: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1).regex(/^[a-z0-9-]+$/, "Slug must contain only lowercase alphanumeric characters and dashes"),
  description: z.string().default(""),
  status: z.enum(["active", "standby", "completed", "archived", "suspended"]).default("active"),
  health: z.enum(["healthy", "warning", "idle"]).default("healthy"),
  channels: z.array(ProjectChannelConfigSchema).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface CreateProjectInput {
  id?: string;
  workspaceId: string;
  name: string;
  slug?: string;
  description?: string;
  channels?: ProjectChannelConfig[];
  metadata?: Record<string, unknown>;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  status?: EntityStatus;
  health?: ProjectHealth;
  channels?: ProjectChannelConfig[];
  metadata?: Record<string, unknown>;
}

// ── Scoped Resource Quotas & Allocations ──

export interface ScopedResourceAllocation extends ResourceCapacities {
  allocationId: string;
  resourceId: string;
  resourceName: string;
  unit: string;
  scope: HierarchyScope;
  parentScope: HierarchyScope;
  allocatedCapacity: number; // Historical/configured capacity carve-out
  allocatedToChildren: number; // Amount carved out to children
  allocatedAt: string;
  updatedAt: string;
}

export interface AllocateQuotaParams {
  parentScope: HierarchyScope;
  targetScope: HierarchyScope;
  resourceId: string;
  amount: number;
}

export interface ReclaimQuotaParams {
  parentScope: HierarchyScope;
  targetScope: HierarchyScope;
  resourceId: string;
  amount: number;
}

export interface ReserveScopedCapacityParams {
  scope: HierarchyScope;
  resourceId: string;
  amount: number;
  operationId: string;
  reason?: string;
  reservationId?: string;
}

export interface ReleaseScopedCapacityParams {
  scope: HierarchyScope;
  resourceId: string;
  reservationId: string;
  amount: number;
}

// ── Scoped Role Bindings & CapBAC Attenuation ──

export interface ScopedRoleBinding {
  bindingId: string;
  actorId: string;
  scope: HierarchyScope;
  roleId: string;
  assignedAt: string;
  assignedBy?: string;
  validUntil?: string;
  maxAutonomousLimit?: number;
  permittedActions?: string[];
  deniedActions?: string[];
}

export interface BindRoleParams {
  actorId: string;
  scope: HierarchyScope;
  roleId: string;
  assignedBy?: string;
  validUntil?: string;
  maxAutonomousLimit?: number;
  permittedActions?: string[];
  deniedActions?: string[];
}

export interface AttenuationCheckResult {
  isValid: boolean;
  reason?: string;
  violatingActions?: string[];
  exceededLimit?: {
    proposed: number;
    parentMax: number;
  };
}

// ── Container Event Streams ──

export interface ScopedHierarchyEvent {
  eventId: string;
  type: string;
  companyId: string;
  workspaceId?: string;
  projectId?: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export interface EventScopeFilter {
  level?: "company" | "workspace" | "project";
  companyId?: string;
  workspaceId?: string;
  projectId?: string;
  eventTypes?: string[];
}
