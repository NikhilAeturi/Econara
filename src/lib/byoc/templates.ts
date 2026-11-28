import { BYOCModuleInput } from "./types";

export interface BYOCTemplate extends BYOCModuleInput {
  id: string;
  categoryLabel: string;
}

export const BYOC_DOMAIN_TEMPLATES: BYOCTemplate[] = [
  {
    id: "tpl_dynamic_freight_pricing",
    categoryLabel: "Dynamic Pricing",
    name: "Spot Container Freight Surge Pricing Engine",
    category: "pricing",
    description: "Computes dynamic ocean freight container pricing based on spot fuel indices and port congestion factors.",
    author: "system:econara-pricing",
    version: "1.0.0",
    actionName: "calculate_spot_freight_price",
    requiredRoles: ["pricing_analyst", "logistics_officer"],
    minTrustLevel: "medium",
    timeoutMs: 3000,
    footprintKeys: {
      readKeys: ["indices/fuel_bunker", "port/rotterdam/congestion_factor"],
      writeKeys: ["quotes/spot_freight"],
    },
    sourceCode: `
module.exports = async function(input, ctx) {
  const baseRate = Number(input.baseRateUsd) || 1500;
  const teuCount = Number(input.teuCount) || 1;
  const congestionMultiplier = Number(input.congestionFactor) || 1.15;
  const fuelSurcharge = Number(input.fuelSurchargeUsd) || 220;

  // Compute spot quote with non-linear surge
  const totalQuoteUsd = Math.round(((baseRate * congestionMultiplier) + fuelSurcharge) * teuCount * 100) / 100;

  // Persist state in execution context
  ctx.setState("last_quote_generated", {
    route: input.routeId || "ASIA-EU-01",
    teuCount,
    totalQuoteUsd,
    timestamp: new Date().toISOString()
  });

  ctx.recordEvent("quote_calculated", { totalQuoteUsd, teuCount });

  return {
    routeId: input.routeId || "ASIA-EU-01",
    teuCount,
    baseRateUsd: baseRate,
    surgeMultiplier: congestionMultiplier,
    totalQuoteUsd,
    currency: "USD",
    effectiveWindowHours: 24
  };
};
`.trim(),
  },
  {
    id: "tpl_compute_cluster_dispatch",
    categoryLabel: "Operational Dispatch",
    name: "Sovereign AI Compute Cluster Dispatcher",
    category: "dispatch",
    description: "Evaluates pending GPU batch training workloads and dispatches H100 clusters according to thermal efficiency constraints.",
    author: "system:econara-compute",
    version: "1.0.0",
    actionName: "dispatch_compute_cluster",
    requiredRoles: ["compute_operator", "systems_engineer"],
    minTrustLevel: "medium",
    timeoutMs: 3000,
    footprintKeys: {
      readKeys: ["telematics/cluster_h100/pue", "inventory/gpu_slots"],
      writeKeys: ["leases/active_training_jobs"],
    },
    reservationRule: {
      resourceId: "res-compute-h100",
      amountField: "gpuHours",
    },
    sourceCode: `
module.exports = async function(input, ctx) {
  const gpuHours = Number(input.gpuHours) || 8;
  const clusterRegion = input.clusterRegion || "eu-north-nordic";
  const jobId = input.jobId || "job-" + Math.floor(Math.random() * 100000);

  // Record operational event
  ctx.recordEvent("compute_dispatch_initiated", { jobId, gpuHours, clusterRegion });

  const assignedNode = "node-h100-sxm5-" + Math.floor(Math.random() * 64 + 1);
  ctx.setState("jobs/" + jobId, {
    status: "DISPATCHED",
    assignedNode,
    allocatedGpuHours: gpuHours,
    startedAt: new Date().toISOString()
  });

  return {
    jobId,
    status: "DISPATCHED",
    assignedNode,
    clusterRegion,
    allocatedGpuHours: gpuHours,
    pueFactor: 1.08,
    proofOfReservation: "H100-RES-" + jobId
  };
};
`.trim(),
  },
  {
    id: "tpl_clean_energy_compliance",
    categoryLabel: "Compliance & Invariants",
    name: "Clean Energy ESG Emissions Invariant Validator",
    category: "compliance",
    description: "Validates renewable energy guarantees of origin and enforces net-zero invariant thresholds for tenant operations.",
    author: "system:econara-compliance",
    version: "1.0.0",
    actionName: "validate_clean_energy_compliance",
    requiredRoles: ["compliance_officer", "esg_auditor"],
    minTrustLevel: "high",
    timeoutMs: 3000,
    footprintKeys: {
      readKeys: ["energy/grid_mix", "telematics/solar_generation_mwh"],
      writeKeys: ["compliance/esg_receipts"],
    },
    sourceCode: `
module.exports = async function(input, ctx) {
  const mwhConsumed = Number(input.mwhConsumed) || 50;
  const renewableRatio = Number(input.renewableRatio) || 0.95;
  const carbonOffsetKg = Number(input.carbonOffsetKg) || 1500;

  const isCompliant = renewableRatio >= 0.90 && carbonOffsetKg >= (mwhConsumed * 20);

  ctx.attachEvidence({
    type: "esg_attestation",
    standard: "GHG_PROTOCOL_SCOPE_2",
    mwhConsumed,
    renewableRatio,
    compliant: isCompliant
  });

  return {
    facilityId: input.facilityId || "FACILITY-ALPHA",
    mwhConsumed,
    renewableRatio,
    isCompliant,
    attestationHash: "ESG-" + Math.floor(Math.random() * 9999999),
    verifiedAt: new Date().toISOString()
  };
};
`.trim(),
  },
  {
    id: "tpl_autonomous_micro_settlement",
    categoryLabel: "Autonomous Agent",
    name: "Autonomous Intercompany Micro-Settlement Bot",
    category: "agent",
    description: "Evaluates completed bilateral milestone receipts and executes atomic escrow settlements between peer nodes.",
    author: "system:econara-settlement",
    version: "1.0.0",
    actionName: "settle_bilateral_milestone",
    requiredRoles: ["settlement_agent", "finance_director"],
    minTrustLevel: "high",
    timeoutMs: 3000,
    footprintKeys: {
      readKeys: ["boc/contracts/milestones", "escrow/locked_usd"],
      writeKeys: ["escrow/settled_disbursements"],
    },
    reservationRule: {
      resourceId: "res-usd-cash",
      amountField: "settlementAmountUsd",
    },
    sourceCode: `
module.exports = async function(input, ctx) {
  const contractId = input.contractId || "BOC-2026-001";
  const milestoneId = input.milestoneId || "M1-COMPLETION";
  const settlementAmountUsd = Number(input.settlementAmountUsd) || 1000;

  ctx.recordEvent("milestone_settlement_executed", {
    contractId,
    milestoneId,
    settlementAmountUsd
  });

  ctx.setState("settlements/" + contractId + "/" + milestoneId, {
    status: "SETTLED",
    settledAmountUsd: settlementAmountUsd,
    settledAt: new Date().toISOString()
  });

  return {
    contractId,
    milestoneId,
    settledAmountUsd: settlementAmountUsd,
    status: "SETTLED",
    settlementReceipt: "RCPT-" + contractId + "-" + milestoneId,
    timestamp: new Date().toISOString()
  };
};
`.trim(),
  },
];
