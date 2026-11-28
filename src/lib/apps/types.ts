import { z } from "zod";
import type { Resource, OperationRecord } from "../kernel/types";
import type { CapBACAuthorityToken } from "../identity/types";
import type { HierarchyScope } from "../hierarchy/types";

export type AppTargetScope = "company" | "workspace" | "project";
export type AppLifecycleStatus = "installed" | "active" | "disabled";

export interface AppDefinition {
  id: string;
  name: string;
  version: string;
  author: string;
  icon: string;
  description: string;
  targetScope: AppTargetScope;
  requiredRoles: string[];
  requiredCapabilities: string[];
  componentSource: string;
  status: AppLifecycleStatus;
  integrityHash: string;
  installedAt: string;
  updatedAt: string;
  metadata?: Record<string, unknown>;
}

export const AppDefinitionInputSchema = z.object({
  id: z
    .string()
    .min(2, "App ID must be at least 2 characters")
    .regex(/^[a-zA-Z0-9_-]+$/, "ID must contain alphanumeric chars, dashes, or underscores"),
  name: z.string().min(2, "App name must be at least 2 characters"),
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+.*$/, "Version must follow semver format (e.g. 1.0.0)")
    .default("1.0.0"),
  author: z.string().min(2, "Author must be at least 2 characters"),
  icon: z.string().min(1).default("⚡"),
  description: z.string().default(""),
  targetScope: z.enum(["company", "workspace", "project"]),
  requiredRoles: z.array(z.string()).default([]),
  requiredCapabilities: z.array(z.string()).default([]),
  componentSource: z.string().min(1, "Component source or identifier is required"),
  status: z.enum(["installed", "active", "disabled"]).default("installed"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type AppDefinitionInput = z.input<typeof AppDefinitionInputSchema>;
export type AppDefinitionParsed = z.output<typeof AppDefinitionInputSchema>;

export const AppDefinitionSchema = AppDefinitionInputSchema.extend({
  integrityHash: z.string().min(1, "Integrity hash is required"),
  installedAt: z.string().datetime({ offset: true }).or(z.string().min(10)),
  updatedAt: z.string().datetime({ offset: true }).or(z.string().min(10)),
});

export const DEFAULT_REFERENCE_APPS: Record<string, AppDefinition> = {
  app_crm_pipeline: {
    id: "app_crm_pipeline",
    name: "AI CRM Deal Pipeline",
    version: "1.0.0",
    author: "Econara Core Revenue Systems",
    icon: "📊",
    description:
      "Autonomous bilateral Valueflows CRM pipeline triggering 5W1H actions and capacity reservations upon deal progression.",
    targetScope: "project",
    requiredRoles: ["role:sales", "role:admin", "sales"],
    requiredCapabilities: [
      "crm:create_deal",
      "crm:close_deal",
      "escrow:reserve",
      "supplier_invoice_settlement",
    ],
    componentSource: "CrmPipelinePlugin",
    status: "active",
    integrityHash: "sha256-reference-crm-pipeline",
    installedAt: "2026-11-23T00:00:00.000Z",
    updatedAt: "2026-11-23T00:00:00.000Z",
  },
  app_fleet_dispatch: {
    id: "app_fleet_dispatch",
    name: "Autonomous Fleet Dispatch Terminal",
    version: "1.0.0",
    author: "Atlas Logistics Telematics",
    icon: "🗺️",
    description:
      "Real-time telematics vessel and load dispatch interface with geofence boundaries and automated arrival events.",
    targetScope: "project",
    requiredRoles: ["role:logistics:dispatcher", "role:admin", "dispatcher"],
    requiredCapabilities: [
      "fleet:dispatch_vessel",
      "fleet:update_telematics",
      "route_optimization_dispatch",
    ],
    componentSource: "FleetDispatchPlugin",
    status: "active",
    integrityHash: "sha256-reference-fleet-dispatch",
    installedAt: "2026-11-23T00:00:00.000Z",
    updatedAt: "2026-11-23T00:00:00.000Z",
  },
  app_trading_terminal: {
    id: "app_trading_terminal",
    name: "Sovereign Capacity Trading Terminal",
    version: "1.0.0",
    author: "Sovereign Market Protocols",
    icon: "⚡",
    description:
      "Clean energy (MWh) and GPU compute (H100 hours) autonomous orderbook trading interface.",
    targetScope: "project",
    requiredRoles: ["role:trader", "role:admin", "trader"],
    requiredCapabilities: [
      "trading:submit_order",
      "trading:cancel_order",
      "financial:transfer",
    ],
    componentSource: "TradingTerminalPlugin",
    status: "active",
    integrityHash: "sha256-reference-trading-terminal",
    installedAt: "2026-11-23T00:00:00.000Z",
    updatedAt: "2026-11-23T00:00:00.000Z",
  },
};

export interface EconaraAppContext {
  worldModel: {
    getState<T = unknown>(key: string): T | undefined;
    setState<T = unknown>(key: string, value: T): void;
    deleteState(key: string): void;
    getStateVersion(key: string): number;
    getResource(resourceId: string): Resource | undefined;
    listResources(): Resource[];
    getFootprint(): { readKeys: string[]; writeKeys: string[] };
  };
  executeCapability: (actionName: string, input: unknown) => Promise<OperationRecord>;
  events: {
    subscribe: (eventType: string, handler: (payload: any) => void) => () => void;
    emit: (eventType: string, payload: any) => void;
  };
  user: {
    actorId: string;
    name: string;
    roles: string[];
    trustLevel?: string;
    token?: CapBACAuthorityToken | null;
  };
  scope: HierarchyScope;
  app: {
    id: string;
    name: string;
    version: string;
    status: AppLifecycleStatus;
  };
}
