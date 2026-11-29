import type { AppDefinition } from "@/lib/apps/types";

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

