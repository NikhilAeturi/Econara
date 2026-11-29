import { IndustryBlueprint } from "./types";

export const INDUSTRY_BLUEPRINTS: Record<string, IndustryBlueprint> = {
  transportation: {
    id: "transportation",
    name: "Transportation & Freight Logistics",
    category: "transportation",
    description: "Resource types and role definitions for fleet logistics.",
    recommendedPlan: "enterprise",
    defaultRegulatoryFields: ["dotNumber", "mcNumber", "scacCode", "ein", "fmcsaSafetyRating"],
    units: [
      { symbol: "trucks", name: "Commercial Class-8 Motor Vehicles", dimension: "count", isFractional: false },
      { symbol: "hours", name: "Driver Hours-of-Service", dimension: "time", isFractional: true },
      { symbol: "gallons", name: "Diesel Fuel Gallons", dimension: "volume", isFractional: true },
      { symbol: "loads", name: "Dispatched Freight Shipments", dimension: "count", isFractional: false },
    ],
    resourceTypes: [
      { type: "fleet_capacity", name: "Fleet Vehicle Capacity", description: "Tractor units available for dispatch", allowedUnits: ["trucks"], defaultUnit: "trucks" },
      { type: "driver_capacity", name: "Driver Shift Capacity", description: "Weekly HOS-compliant driver hours", allowedUnits: ["hours"], defaultUnit: "hours" },
      { type: "fuel_reserve", name: "Diesel Fuel Stock", description: "Bulk yard and fleet card fuel reserves", allowedUnits: ["gallons"], defaultUnit: "gallons" },
    ],
    roles: [
      {
        roleId: "role:transport:dispatch_director",
        displayName: "Fleet Dispatch Director",
        description: "Autonomous routing, load assignment, and waybill commitment authorization",
        inheritsFrom: [],
        permittedActions: ["logistics:*", "fleet:*", "edi:*", "escrow:reserve"],
        maxAutonomousLimit: 25000,
      },
      {
        roleId: "role:transport:compliance_officer",
        displayName: "FMCSA Compliance Officer",
        description: "HOS monitoring, vehicle safety inspection, and insurance attestation",
        inheritsFrom: [],
        permittedActions: ["compliance:*", "telematics:*", "audit:*"],
      },
      {
        roleId: "role:transport:driver_operator",
        displayName: "Commercial Motor Vehicle Driver",
        description: "Mobile POD signature, ePOD upload, and telematics ping reporting",
        inheritsFrom: [],
        permittedActions: ["pod:upload", "telemetry:ping"],
      },
    ],
  },

  ai_compute: {
    id: "ai_compute",
    name: "AI Cloud Compute & Cluster Infrastructure",
    category: "ai_compute",
    description: "Resource types and role definitions for compute infrastructure.",
    recommendedPlan: "enterprise",
    defaultRegulatoryFields: ["ein", "dunsNumber"],
    units: [
      { symbol: "gpu_hours", name: "H100/H200 SXM GPU Hours", dimension: "compute", isFractional: true },
      { symbol: "vcpus", name: "Virtual CPU Cores", dimension: "compute", isFractional: false },
      { symbol: "terabytes", name: "High-Bandwidth Network Egress", dimension: "compute", isFractional: true },
    ],
    resourceTypes: [
      { type: "accelerator_capacity", name: "Tensor Accelerator Capacity", description: "Dense GPU computing slots", allowedUnits: ["gpu_hours"], defaultUnit: "gpu_hours" },
      { type: "cluster_nodes", name: "Kubernetes Worker Nodes", description: "InfiniBand linked compute nodes", allowedUnits: ["vcpus"], defaultUnit: "vcpus" },
    ],
    roles: [
      {
        roleId: "role:compute:cluster_scheduler",
        displayName: "Autonomous Cluster Scheduler",
        description: "Job scheduling, spot instance bidding, and dynamic GPU allocation",
        inheritsFrom: [],
        permittedActions: ["compute:*", "resources:reserve", "telemetry:*"],
        maxAutonomousLimit: 50000,
      },
      {
        roleId: "role:compute:devops_architect",
        displayName: "DevOps & Infrastructure Architect",
        description: "Cluster configuration, BYOC container sandboxing, and node provisioning",
        inheritsFrom: [],
        permittedActions: ["*"],
      },
    ],
  },

  maritime: {
    id: "maritime",
    name: "Maritime Ocean Shipping & Container Line",
    category: "maritime",
    description: "Resource types and role definitions for maritime operations.",
    recommendedPlan: "enterprise",
    defaultRegulatoryFields: ["imoNumber", "ein", "scacCode"],
    units: [
      { symbol: "teus", name: "Twenty-Foot Equivalent Units", dimension: "count", isFractional: false },
      { symbol: "bunker_tons", name: "Very Low Sulfur Fuel Oil (VLSFO)", dimension: "mass", isFractional: true },
    ],
    resourceTypes: [
      { type: "vessel_slots", name: "Vessel Container Berthing Slots", description: "TEU capacity on container vessels", allowedUnits: ["teus"], defaultUnit: "teus" },
      { type: "bunker_fuel", name: "Marine Bunker Fuel Stock", description: "Bunker fuel inventory", allowedUnits: ["bunker_tons"], defaultUnit: "bunker_tons" },
    ],
    roles: [
      {
        roleId: "role:maritime:line_operator",
        displayName: "Ocean Line Voyage Manager",
        description: "Voyage chartering, port rotations, and stowage planning",
        inheritsFrom: [],
        permittedActions: ["maritime:*", "customs:*", "escrow:*"],
      },
    ],
  },

  general_enterprise: {
    id: "general_enterprise",
    name: "Autonomous Universal Enterprise",
    category: "general_enterprise",
    description: "Role definitions for general company operations.",
    recommendedPlan: "growth",
    defaultRegulatoryFields: ["ein", "dunsNumber"],
    roles: [
      {
        roleId: "role:enterprise:operator",
        displayName: "Enterprise Operations Manager",
        description: "General project and operational management",
        inheritsFrom: [],
        permittedActions: ["projects:*", "operations:*", "resources:*"],
      },
    ],
  },
};
