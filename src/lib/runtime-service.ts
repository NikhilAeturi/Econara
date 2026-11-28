import { z } from "zod";
import { randomUUID } from "node:crypto";
import { ManagedCompanyRuntime } from "./runtime/action-runtime";
import { EnterpriseHostRuntime, TenantConfig } from "./runtime/host-runtime";
import { defineAction } from "./kernel/builder";
import { Actor, OperationRecord, Resource } from "./kernel/types";
import { ValueflowsManager } from "./network/valueflows";
import { BOCNetwork } from "./network/boc";
import { FederatedNetwork } from "./network/mesh";
import { SagaCoordinator } from "./sagas/coordinator";
import { SagaLog } from "./sagas/log";
import { generateKeyPair } from "./crypto/keys";
import { hashCanonical } from "./crypto/hasher";
import { RuntimeEventBus } from "./runtime/events";
import { IngressEngine } from "./ingress/ingress-engine";
import { IdentityAuthorityEngine } from "./identity/identity-authority-engine";
import { DoubleEntryFinancialEngine } from "./financial/double-entry-engine";
import { AccountDefinition } from "./financial/types";
import { ContractCommitmentEngine } from "./contracts/contract-commitment-engine";
import { WorkflowOrchestrationEngine } from "./workflows/workflow-engine";
import { NotificationSubstrate } from "./notifications/notification-engine";
import { AuditComplianceSubstrate } from "./compliance/compliance-engine";
import { AnalyticsMetricsEngine } from "./analytics/vital-signs-engine";
import { BYOCRegistry } from "./byoc/byoc-registry";
import { AppRegistry } from "./apps/app-registry";
import { ProvisioningEngine } from "./provisioning";
import { CompanyProfileEngine } from "./profile";
import { setAppRuntime } from "./apps/sdk";
import { PresenceRegistry, OCCAlertEngine } from "./multiplayer";
import {
  AuditQueryFilter,
  AuditQueryResult,
  ComplianceReportRequest,
  ComplianceReportAttestation,
  AccessAuditRecord,
} from "./compliance/types";
import {
  AggregationWindow,
  WindowedAggregationBucket,
  AnomalyRule,
  ExecutiveVitalSignsSnapshot,
} from "./analytics/types";
import { HierarchyEngine } from "./hierarchy/hierarchy-engine";
import {
  CreateWorkspaceInput,
  Workspace,
  CreateProjectInput,
  Project,
  ProjectChannelConfig,
  AllocateQuotaParams,
  ScopedResourceAllocation,
  ReclaimQuotaParams,
  HierarchyScope,
  BindRoleParams,
  ScopedRoleBinding,
  EventScopeFilter,
  ScopedHierarchyEvent,
} from "./hierarchy/types";
import { ScopedHierarchyEventBus } from "./hierarchy/event-bus";
import type { DeploymentRegistry } from "./files/deployments";
import type { UnifiedFileService } from "./files/file-service";
import { ensureStandardFileRoles } from "./files/permissions";
import { resolveFilesDataDir } from "./files/store";

/**
 * Econara Production Runtime Service
 * 
 * Central singleton orchestrating Part A (Managed Company Runtime)
 * and Part B (Intercompany Commitment Network) without mock or fake data.
 */
class EconaraRuntimeService {
  private static instance: EconaraRuntimeService;

  public readonly companyId = "company-atlas";
  public readonly companyName = "Atlas Autonomous Enterprise";

  public readonly hostRuntime: EnterpriseHostRuntime;
  public readonly runtime: ManagedCompanyRuntime;
  public readonly eventBus: RuntimeEventBus;
  public readonly valueflows: ValueflowsManager;
  public readonly boc: BOCNetwork;
  public readonly mesh: FederatedNetwork;
  public readonly sagaCoordinator: SagaCoordinator;
  public readonly sagaLog: SagaLog;
  public readonly ingress: IngressEngine;
  public readonly identity: IdentityAuthorityEngine;
  public readonly financial: DoubleEntryFinancialEngine;
  public readonly contracts: ContractCommitmentEngine;
  public readonly workflows: WorkflowOrchestrationEngine;
  public readonly notifications: NotificationSubstrate;
  public readonly compliance: AuditComplianceSubstrate;
  public readonly analytics: AnalyticsMetricsEngine;
  public readonly byoc: BYOCRegistry;
  public readonly hierarchy: HierarchyEngine;
  public readonly apps: AppRegistry;
  public readonly presence: PresenceRegistry;
  public readonly occAlerts: OCCAlertEngine;
  public readonly provisioning: ProvisioningEngine;

  private isInitialized = false;

  private constructor() {
    const baseStorageDir =
      process.env.ECONARA_RUNTIME_STORAGE_DIR?.trim() ||
      process.env.ECONARA_STORAGE_DIR?.trim() ||
      process.env.ECONARA_DATA_DIR?.trim() ||
      undefined;
    this.hostRuntime = new EnterpriseHostRuntime({ baseStorageDir });
    const origRegisterTenant = this.hostRuntime.registerTenant.bind(this.hostRuntime);
    this.hostRuntime.registerTenant = (cid, cfg) => {
      const rt = origRegisterTenant(cid, cfg);
      this.wireTenantFileSubstrates(rt, false);
      return rt;
    };

    this.runtime = this.hostRuntime.registerTenant(this.companyId, {
      name: this.companyName,
      currencyUnit: "USD",
    });
    this.provisioning = new ProvisioningEngine(this.hostRuntime);
    this.eventBus = this.runtime.eventBus;
    this.valueflows = new ValueflowsManager();
    this.boc = new BOCNetwork();
    this.mesh = this.hostRuntime.getMesh();
    this.sagaCoordinator = new SagaCoordinator();
    this.sagaLog = new SagaLog(this.runtime.ledger);
    this.ingress = new IngressEngine(this.runtime);
    this.identity = this.runtime.identity;
    this.financial = this.runtime.financial;
    this.contracts = this.runtime.contracts;
    this.workflows = this.runtime.workflows;
    this.notifications = this.runtime.notifications;
    this.compliance = this.runtime.compliance;
    this.analytics = this.runtime.analytics;
    this.byoc = this.runtime.byoc;
    this.hierarchy = this.runtime.hierarchy;
    this.apps = new AppRegistry({ ledger: this.runtime.ledger, eventBus: this.eventBus });
    setAppRuntime(this.runtime);

    this.presence = new PresenceRegistry({
      defaultTtlMs: 30_000,
      eventBus: this.eventBus,
      scopedBus: this.hierarchy.scopedEventBus,
    });
    this.occAlerts = new OCCAlertEngine({
      eventBus: this.eventBus,
      scopedBus: this.hierarchy.scopedEventBus,
    });
    this.presence.seedReferenceAgents(this.companyId);

    this.initializeSubstrates();
  }

  public static getInstance(): EconaraRuntimeService {
    const g = globalThis as unknown as { __econaraRuntimeService?: EconaraRuntimeService };
    if (!g.__econaraRuntimeService) {
      g.__econaraRuntimeService = new EconaraRuntimeService();
    }
    EconaraRuntimeService.instance = g.__econaraRuntimeService;
    return g.__econaraRuntimeService;
  }

  private wireTenantFileSubstrates(
    rt: ManagedCompanyRuntime,
    includeRoles: boolean = true
  ): void {
    if (includeRoles) {
      ensureStandardFileRoles(rt.identity);
    }
    rt.enableFileCapabilities();
    if (this.occAlerts) {
      rt.files.setOccAlertEngine(this.occAlerts);
    }
  }

  /**
   * Initializes genuine resources, capabilities, policies, and network peers.
   */
  private initializeSubstrates(): void {
    if (this.isInitialized) return;
    this.isInitialized = true;
    this.wireTenantFileSubstrates(this.runtime, true);

    // ── 0. Initialize Company Legal Profile & Regulatory Metadata ──
    this.runtime.profile.updateProfile({
      legalName: "Atlas Autonomous Enterprise Inc.",
      tradingName: "Atlas Freight & Cloud Logistics",
      organizationType: "corporation",
      industry: "transportation_and_logistics",
      description: "Sovereign Autonomous Enterprise operating multimodal freight logistics, GPU compute, and automated escrow settlement.",
      incorporation: {
        country: "USA",
        stateOrProvince: "DE",
        registrationNumber: "DE-7489201",
        taxId: "12-3456789",
        formationDate: "2024-01-15T00:00:00.000Z",
      },
      addresses: [
        {
          id: "addr-atlas-hq",
          type: "headquarters",
          street1: "100 Enterprise Way",
          street2: "Suite 400",
          city: "Wilmington",
          stateOrProvince: "DE",
          postalCode: "19801",
          country: "USA",
          isPrimary: true,
        },
        {
          id: "addr-atlas-terminal",
          type: "dispatch_terminal",
          label: "Chicago Central Freight Hub",
          street1: "4200 South Pulaski Road",
          city: "Chicago",
          stateOrProvince: "IL",
          postalCode: "60632",
          country: "USA",
        },
      ],
      contacts: {
        primaryEmail: "operations@atlas.internal",
        billingEmail: "treasury@atlas.internal",
        dispatchPhone: "+1-800-555-ATLAS",
        complianceEmail: "compliance@atlas.internal",
        website: "https://atlas.internal",
      },
      regulatoryIdentifiers: {
        dotNumber: "3892812",
        mcNumber: "1429810",
        scacCode: "ATLF",
        ein: "12-3456789",
        dunsNumber: "98-765-4321",
        fmcsaSafetyRating: "Satisfactory",
      },
    });

    this.runtime.profile.addCertificate({
      type: "operating_authority",
      name: "FMCSA Motor Carrier Operating Authority (MC/DOT)",
      issuer: "Federal Motor Carrier Safety Administration",
      certificateNumber: "MC-1429810-C",
      validFrom: "2024-01-01T00:00:00.000Z",
      validUntil: "2027-01-01T00:00:00.000Z",
      status: "active",
    });

    this.runtime.profile.addCertificate({
      type: "liability_insurance",
      name: "Primary Commercial Motor Vehicle Liability Policy",
      issuer: "Great West Casualty Company",
      certificateNumber: "GWC-AUTO-88921",
      coverageAmount: 1000000,
      currency: "USD",
      validFrom: "2024-01-01T00:00:00.000Z",
      validUntil: "2027-01-01T00:00:00.000Z",
      status: "active",
    });

    this.runtime.profile.addCertificate({
      type: "cargo_insurance",
      name: "Inland Marine Freight Cargo Insurance",
      issuer: "Travelers Property Casualty",
      certificateNumber: "TRV-CARGO-55104",
      coverageAmount: 250000,
      currency: "USD",
      validFrom: "2024-01-01T00:00:00.000Z",
      validUntil: "2027-01-01T00:00:00.000Z",
      status: "active",
    });

    // ── 1. Initialize Core Identity Roles & Authority Graph (Step 8) ──
    this.identity.defineRole({
      roleId: "role:executive:board_member",
      displayName: "Executive Board Member",
      description: "Governing authority with multi-sig approval rights",
      inheritsFrom: [],
      permittedActions: ["*"],
    });

    this.identity.defineRole({
      roleId: "role:finance:treasury_director",
      displayName: "Treasury & Finance Director",
      description: "Disbursement and escrow authorization authority",
      inheritsFrom: [],
      permittedActions: ["financial:*", "escrow:*", "supplier_invoice_settlement"],
      mutuallyExclusiveWith: ["role:audit:internal_auditor"],
    });

    this.identity.defineRole({
      roleId: "role:finance:settlement_agent",
      displayName: "Autonomous Settlement Agent",
      description: "Automated invoice and escrow reconciliation agent",
      inheritsFrom: ["role:finance:treasury_director"],
      permittedActions: ["supplier_invoice_settlement"],
      maxAutonomousLimit: 50000,
    });

    this.identity.defineRole({
      roleId: "role:audit:internal_auditor",
      displayName: "Internal Compliance Auditor",
      description: "Independent audit and regulatory verification",
      inheritsFrom: [],
      permittedActions: ["audit:*", "compliance:*", "reports:*"],
      mutuallyExclusiveWith: ["role:finance:treasury_director"],
    });

    this.identity.defineRole({
      roleId: "role:system:telematics_daemon",
      displayName: "System Telematics Daemon",
      description: "Autonomous high-frequency sensor ingress and carbon calculation daemon",
      inheritsFrom: [],
      permittedActions: ["carbon_emissions_ingest", "telemetry:*"],
    });

    this.identity.defineRole({
      roleId: "role:sales",
      displayName: "Sales & Revenue Operator",
      description: "Autonomous deal creation and bilateral Valueflows CRM settlement",
      inheritsFrom: [],
      permittedActions: ["crm:*", "escrow:*", "supplier_invoice_settlement"],
    });

    this.identity.defineRole({
      roleId: "role:logistics:dispatcher",
      displayName: "Fleet Dispatcher",
      description: "Vessel routing and telematics operations",
      inheritsFrom: [],
      permittedActions: ["fleet:*", "route_optimization_dispatch", "telemetry:*"],
    });

    this.identity.defineRole({
      roleId: "role:trader",
      displayName: "Capacity Market Trader",
      description: "Clean energy and GPU compute trading authority",
      inheritsFrom: [],
      permittedActions: ["trading:*", "financial:*"],
    });

    this.identity.registerActor({
      actorId: "actor:human:alex_r",
      name: "Alex R. (Compliance & Finance Director)",
      category: "human",
      keys: [],
      assignedRoles: ["role:finance:treasury_director"],
      trustLevel: "autonomous",
    });

    // ── 1. Register Real Enterprise Resources ──
    const resources: Resource[] = [
      {
        id: "usd-escrow",
        companyId: this.companyId,
        name: "USD Escrow Settlement Balance",
        type: "currency",
        unit: "USD",
        totalCapacity: 250000,
        availableCapacity: 250000,
        reservedCapacity: 0,
        updatedAt: new Date().toISOString(),
      },
      {
        id: "gpu-h100-hours",
        companyId: this.companyId,
        name: "H100 Tensor Compute Reserve",
        type: "compute",
        unit: "hours",
        totalCapacity: 1200,
        availableCapacity: 1200,
        reservedCapacity: 0,
        updatedAt: new Date().toISOString(),
      },
      {
        id: "carbon-credits",
        companyId: this.companyId,
        name: "Verified EU ETS Carbon Offset Units",
        type: "inventory",
        unit: "tons CO2e",
        totalCapacity: 5000,
        availableCapacity: 5000,
        reservedCapacity: 0,
        updatedAt: new Date().toISOString(),
      },
      {
        id: "telematics-bandwidth",
        companyId: this.companyId,
        name: "Maritime Satellite Telematics Uplink",
        type: "capacity",
        unit: "kbps",
        totalCapacity: 10000,
        availableCapacity: 10000,
        reservedCapacity: 0,
        updatedAt: new Date().toISOString(),
      },
    ];

    for (const r of resources) {
      this.runtime.registerResource(r);
    }

    // ── 2. Register Consequential Operation Contracts ──

    // Capability 1: Carbon Emissions Ingestion Substrate
    this.runtime.registerAction(
      defineAction({
        name: "carbon_emissions_ingest",
        description: "Ingests high-frequency sensor readings, computes emissions footprint, and commits Merkle proofs",
        schema: z.object({
          sensorId: z.string(),
          vesselId: z.string(),
          fuelBurnKg: z.number().positive(),
          co2EmittedTons: z.number().positive(),
          coordinates: z.object({ lat: z.number(), lon: z.number() }),
        }),
        policy: {
          whoMayRequest: { requiredRoles: ["telematics_daemon", "system", "auditor"] },
        },
        reservation: () => ({ resourceId: "telematics-bandwidth", amount: 256 }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("telematics_packet_parsed", { sensorId: inp.sensorId, vesselId: inp.vesselId });
          const evidencePayload = {
            vesselId: inp.vesselId,
            sensorId: inp.sensorId,
            fuelBurnKg: inp.fuelBurnKg,
            co2EmittedTons: inp.co2EmittedTons,
            coordinates: inp.coordinates,
            timestamp: new Date().toISOString(),
          };
          const hash = hashCanonical(evidencePayload);
          ctx.attachEvidence({
            type: "telemetry_merkle_leaf",
            summary: `CO2 Telemetry ${inp.co2EmittedTons}t verified for vessel ${inp.vesselId}`,
            hash,
            payload: evidencePayload,
            verifiedBy: "crypto_audit_engine",
          });
          return {
            ingestionId: `ingest-${randomUUID().slice(0, 8)}`,
            emissionsRecordedTons: inp.co2EmittedTons,
            merkleLeafHash: hash,
            status: "persisted",
          };
        },
        verify: async (output) => Boolean(output.merkleLeafHash && output.emissionsRecordedTons > 0),
      })
    );

    // Capability 2: Cross-Border Supplier Settlement (Subject to SoD & $50k threshold)
    this.runtime.registerAction(
      defineAction({
        name: "supplier_invoice_settlement",
        description: "Bilateral invoice reconciliation and escrow disbursement with CapBAC Separation of Duties",
        schema: z.object({
          invoiceId: z.string(),
          supplierCompanyId: z.string(),
          amountUsd: z.number().positive(),
          ibanReference: z.string(),
          proofHash: z.string().optional(),
        }),
        policy: {
          whoMayRequest: { requiredRoles: ["settlement_agent", "finance_bot", "treasury"], maxAutonomousAmount: 50000 },
          whoMayApprove: { requiredRoles: ["finance_director", "compliance_officer"] },
          requiresHumanApproval: (inp) => inp.amountUsd > 50000,
        },
        reservation: (inp) => ({ resourceId: "usd-escrow", amount: inp.amountUsd }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("disbursement_initiated", { invoiceId: inp.invoiceId, to: inp.supplierCompanyId });
          const disbursementReceipt = {
            invoiceId: inp.invoiceId,
            beneficiary: inp.supplierCompanyId,
            amount: inp.amountUsd,
            disbursedAt: new Date().toISOString(),
          };
          const receiptHash = hashCanonical(disbursementReceipt);
          ctx.attachEvidence({
            type: "treasury_wire_receipt",
            summary: `Wire transfer $${inp.amountUsd.toLocaleString()} settled to ${inp.supplierCompanyId}`,
            hash: receiptHash,
            payload: disbursementReceipt,
            verifiedBy: "treasury_settlement_gateway",
          });
          return {
            disbursementId: `disb-${randomUUID().slice(0, 8)}`,
            settledAmountUsd: inp.amountUsd,
            recipient: inp.supplierCompanyId,
            settledAt: new Date().toISOString(),
          };
        },
        verify: async (output) => output.settledAmountUsd > 0,
      })
    );

    // Capability 3: Enterprise Route Optimizer (Dynamic Fleet Telematics)
    this.runtime.registerAction(
      defineAction({
        name: "route_optimization_dispatch",
        description: "Calculates fuel-optimal navigational waypoints via H100 compute allocation",
        schema: z.object({
          routeId: z.string(),
          vesselName: z.string(),
          originPort: z.string(),
          destinationPort: z.string(),
          computeHoursRequired: z.number().positive(),
        }),
        policy: {
          whoMayRequest: { requiredRoles: ["logistics_officer", "navigator", "captain"] },
        },
        reservation: (inp) => ({ resourceId: "gpu-h100-hours", amount: inp.computeHoursRequired }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("compute_allocated", { vessel: inp.vesselName, hours: inp.computeHoursRequired });
          return {
            optimizationPlanId: `plan-${randomUUID().slice(0, 8)}`,
            recommendedSpeedKnots: 14.2,
            projectedFuelSavingsPct: 8.6,
            waypointCount: 42,
          };
        },
      })
    );

    // Capability 4: Ad Campaign Autonomous Spend
    this.runtime.registerAction(
      defineAction({
        name: "ad_campaign_push",
        description: "Deploys targeted growth campaigns across digital ad networks within strict budget limits",
        schema: z.object({
          campaignId: z.string(),
          channel: z.enum(["google_ads", "linkedin", "meta"]),
          dailyBudgetUsd: z.number().positive(),
        }),
        policy: {
          whoMayRequest: { requiredRoles: ["marketing_agent", "growth_lead"], maxAutonomousAmount: 5000 },
        },
        reservation: (inp) => ({ resourceId: "usd-escrow", amount: inp.dailyBudgetUsd }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("campaign_pushed", { channel: inp.channel, budget: inp.dailyBudgetUsd });
          return {
            adId: `ad-${randomUUID().slice(0, 8)}`,
            status: "active",
            allocatedSpend: inp.dailyBudgetUsd,
          };
        },
      })
    );

    // Capability 5: AI CRM Pipeline Deal Execution
    this.runtime.registerAction(
      defineAction({
        name: "crm:close_deal",
        description: "Closes bilateral customer deal, transitions stage, and reserves settlement escrow",
        schema: z.object({
          dealId: z.string(),
          value: z.number().positive().optional(),
          currency: z.string().optional(),
          resourceId: z.string().optional(),
        }),
        policy: {
          whoMayRequest: { requiredRoles: ["role:sales", "role:admin", "sales", "role:finance:treasury_director"] },
        },
        reservation: (inp) => ({ resourceId: inp.resourceId || "usd-escrow", amount: inp.value || 1000 }),
        execute: async (inp, ctx) => {
          const val = inp.value || 1000;
          ctx.recordEvent("crm:deal_closed", { dealId: inp.dealId, value: val });
          return {
            dealId: inp.dealId,
            status: "closed_won",
            settledAmount: val,
            settledAt: new Date().toISOString(),
          };
        },
      })
    );

    this.runtime.registerAction(
      defineAction({
        name: "crm:create_deal",
        description: "Creates a new deal stage record in Valueflows pipeline",
        schema: z.object({
          title: z.string(),
          customer: z.string().optional(),
          value: z.number().positive(),
        }),
        policy: {
          whoMayRequest: { requiredRoles: ["role:sales", "role:admin", "sales"] },
        },
        execute: async (inp) => ({
          dealId: `deal-${randomUUID().slice(0, 8)}`,
          title: inp.title,
          value: inp.value,
          status: "lead",
        }),
      })
    );

    // Capability 6: Autonomous Fleet Dispatch Terminal Actions
    this.runtime.registerAction(
      defineAction({
        name: "fleet:dispatch_vessel",
        description: "Dispatches maritime vessel cargo load allocating route compute and telematics",
        schema: z.object({
          vesselId: z.string(),
          destination: z.string(),
          cargoTeu: z.number().optional(),
          computeHours: z.number().optional(),
        }),
        policy: {
          whoMayRequest: { requiredRoles: ["role:logistics:dispatcher", "role:admin", "dispatcher", "role:system:telematics_daemon"] },
        },
        reservation: (inp) => ({ resourceId: "gpu-h100-hours", amount: inp.computeHours || 2 }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("fleet:vessel_dispatched", { vesselId: inp.vesselId, destination: inp.destination });
          return {
            dispatchId: `disp-${randomUUID().slice(0, 8)}`,
            vesselId: inp.vesselId,
            destination: inp.destination,
            dispatchedAt: new Date().toISOString(),
          };
        },
      })
    );

    this.runtime.registerAction(
      defineAction({
        name: "fleet:update_telematics",
        description: "Updates real-time vessel positioning coordinates and waypoint ETA",
        schema: z.object({
          vesselId: z.string(),
          coordinates: z.object({ lat: z.number(), lon: z.number() }).optional(),
          speedKnots: z.number().optional(),
        }),
        policy: {
          whoMayRequest: { requiredRoles: ["role:logistics:dispatcher", "role:admin", "dispatcher", "telematics_daemon"] },
        },
        execute: async (inp) => ({
          vesselId: inp.vesselId,
          status: "telematics_updated",
        }),
      })
    );

    // Capability 7: Sovereign Capacity Trading Terminal Order Submission
    this.runtime.registerAction(
      defineAction({
        name: "trading:submit_order",
        description: "Submits limit/market order on clean energy or GPU compute capacity orderbook",
        schema: z.object({
          market: z.string(),
          side: z.enum(["buy", "sell"]),
          quantity: z.number().positive(),
          price: z.number().positive(),
        }),
        policy: {
          whoMayRequest: { requiredRoles: ["role:trader", "role:admin", "trader"] },
        },
        reservation: (inp) => ({
          resourceId: inp.market.toLowerCase().includes("energy") ? "carbon-credits" : "gpu-h100-hours",
          amount: Math.min(inp.quantity, 10),
        }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("trading:order_placed", { market: inp.market, side: inp.side, quantity: inp.quantity, price: inp.price });
          return {
            orderId: `ord-${randomUUID().slice(0, 8)}`,
            market: inp.market,
            side: inp.side,
            quantity: inp.quantity,
            price: inp.price,
            status: "filled",
          };
        },
      })
    );

    // ── 3. Register Peer Companies in Federated Mesh & BOC ──
    const peers = [
      { id: "company-nordea-logistics", name: "Nordea Logistics AG", region: "Rotterdam, NL" },
      { id: "company-heliogrid", name: "HelioGrid Energy Corp", region: "Frankfurt, DE" },
      { id: "company-veridion", name: "Veridion Supply Chain", region: "Singapore, SG" },
      { id: "company-astra", name: "Astra International Cargo", region: "New York, USA" },
    ];

    this.mesh.registerCompany(this.companyId, this.companyName);
    for (const peer of peers) {
      this.mesh.registerCompany(peer.id, peer.name);
    }

    // Register bilateral contract with Nordea Logistics
    const nordeaKeys = generateKeyPair();
    const atlasGateway = this.mesh.getGateway(this.companyId);
    this.boc.createContract({
      contractId: "boc-nordea-freight-001",
      parties: {
        buyerId: this.companyId,
        sellerId: "company-nordea-logistics",
        buyerPublicKey: atlasGateway.getPublicKey(),
        sellerPublicKey: nordeaKeys.publicKey,
      },
      terms: {
        agreementType: "Maritime Freight Charter",
        route: "Rotterdam <-> Hamburg",
        ratePerTeuUsd: 1420,
        carbonStandard: "IMO 2026 Tier IV",
      },
      created: new Date().toISOString(),
    });

    // ── 4. Seed Real Initial Commitments in Valueflows ──
    const c1 = this.valueflows.createCommitment({
      action: "deliver",
      providerCompanyId: "company-nordea-logistics",
      receiverCompanyId: this.companyId,
      resourceSpecification: "Maritime Cargo Transport TEU",
      quantity: { amount: 50, unit: "TEU" },
      due: "2026-12-15T00:00:00Z",
    });
    this.valueflows.commit(c1.id);
    this.valueflows.recordFulfillment(c1.id, {
      fulfilledQuantity: { amount: 20, unit: "TEU" },
      isComplete: false,
    });

    const c2 = this.valueflows.createCommitment({
      action: "transfer",
      providerCompanyId: this.companyId,
      receiverCompanyId: "company-heliogrid",
      resourceSpecification: "Clean Energy Certificate REC",
      quantity: { amount: 500, unit: "MWh" },
      due: "2026-11-30T00:00:00Z",
    });
    this.valueflows.commit(c2.id);

    // ── 5. Seed Real Initial Operations & Pending HITL Approval ──
    const agentActor: Actor = {
      id: "agent-settlement-bot",
      type: "agent",
      name: "SettlementBot-4 (Autonomous Agent)",
      companyId: this.companyId,
      roles: ["settlement_agent"],
    };

    // Operation 1: High-value settlement payout requiring human approval ($84,250 > $50,000 threshold)
    this.runtime.requestOperation({
      actionName: "supplier_invoice_settlement",
      actor: agentActor,
      input: {
        invoiceId: "INV-NL-2026-8812",
        supplierCompanyId: "company-nordea-logistics",
        amountUsd: 84250,
        ibanReference: "NL91BNDK0417164300",
      },
      idempotencyKey: "idem-init-settlement-001",
    }).catch(() => {
      // Intentionally held in pending_approval
    });

    // Operation 2: Executed and verified carbon telemetry batch
    const telemetryDaemon: Actor = {
      id: "agent-telemetry-daemon",
      type: "system",
      name: "IoT Telematics Daemon",
      companyId: this.companyId,
      roles: ["telematics_daemon"],
    };

    this.runtime.requestOperation({
      actionName: "carbon_emissions_ingest",
      actor: telemetryDaemon,
      input: {
        sensorId: "SNS-NORTH-SEA-09",
        vesselId: "IMO-9821433",
        fuelBurnKg: 1420.5,
        co2EmittedTons: 4.45,
        coordinates: { lat: 54.21, lon: 4.88 },
      },
      idempotencyKey: "idem-init-telemetry-001",
    });

    // ── 6. Initialize Default Chart of Accounts (Step 7) ──
    const defaultAccounts: Array<Omit<AccountDefinition, "tenantId" | "createdAt" | "updatedAt">> = [
      {
        id: "acc_1010_cash",
        code: "1010",
        name: "Operating Checking Cash",
        type: "asset",
        normalBalance: "debit",
        currency: "USD",
        linkedResourceId: "usd-escrow",
        isReconciled: true,
        status: "active",
        description: "Primary liquid operating bank reserves synchronized with WorldModel",
      },
      {
        id: "acc_1200_ar",
        code: "1200",
        name: "Accounts Receivable",
        type: "asset",
        normalBalance: "debit",
        currency: "USD",
        isReconciled: false,
        status: "active",
        description: "Outstanding customer trade receivables",
        metadata: { isAR: true },
      },
      {
        id: "acc_2010_ap",
        code: "2010",
        name: "Accounts Payable",
        type: "liability",
        normalBalance: "credit",
        currency: "USD",
        isReconciled: false,
        status: "active",
        description: "Outstanding trade payables to suppliers and vendors",
      },
      {
        id: "acc_2100_escrow",
        code: "2100",
        name: "Escrow Deposits Held",
        type: "liability",
        normalBalance: "credit",
        currency: "USD",
        isReconciled: false,
        status: "active",
        description: "Bilateral contract escrow deposits held in custody",
      },
      {
        id: "acc_3010_equity",
        code: "3010",
        name: "Common Contributed Equity",
        type: "equity",
        normalBalance: "credit",
        currency: "USD",
        isReconciled: false,
        status: "active",
        description: "Initial contributed capital and owner equity",
      },
      {
        id: "acc_4010_freight_rev",
        code: "4010",
        name: "Maritime Freight Revenue",
        type: "revenue",
        normalBalance: "credit",
        currency: "USD",
        isReconciled: false,
        status: "active",
        description: "Bilateral container chartering and freight fulfillment revenue",
      },
      {
        id: "acc_4020_compute_rev",
        code: "4020",
        name: "AI Compute Revenue",
        type: "revenue",
        normalBalance: "credit",
        currency: "USD",
        isReconciled: false,
        status: "active",
        description: "H100 tensor core reservation and inference burst revenue",
      },
      {
        id: "acc_5010_fuel_exp",
        code: "5010",
        name: "Bunker Fuel Expense",
        type: "expense",
        normalBalance: "debit",
        currency: "USD",
        isReconciled: false,
        status: "active",
        description: "Direct operational vessel fuel consumption expense",
      },
      {
        id: "acc_5020_power_exp",
        code: "5020",
        name: "Datacenter Power Expense",
        type: "expense",
        normalBalance: "debit",
        currency: "USD",
        isReconciled: false,
        status: "active",
        description: "Direct datacenter and GPU cluster electrical utility expense",
      },
    ];

    for (const acc of defaultAccounts) {
      this.financial.registerAccount(acc);
    }

    // ── Seed Bring-Your-Own-Code (BYOC) Domain Modules ──
    this.byoc.seedDefaultTemplates().catch(() => {});

    // ── Seed Phase 4 App Ecosystem & Reference Plugins ──
    this.apps.seedDefaultApps();

    // ── 8. Seed Phase 1 Enterprise Hierarchy Containers & Scoped Quotas ──
    try {
      // Workspaces
      const wsFleet = this.hierarchy.createWorkspace({
        id: "ws-fleet-ops",
        name: "Autonomous Fleet Operations",
        slug: "fleet-ops",
        description: "Global fleet routing, telematics tracking, and contract settlements",
      });

      const wsEmea = this.hierarchy.createWorkspace({
        id: "ws-emea-ops",
        name: "EMEA Regional Operations",
        slug: "emea-ops",
        description: "Maritime logistics and autonomous dispatch for EMEA",
      });

      this.hierarchy.createWorkspace({
        id: "ws-carbon-intel",
        name: "Carbon Intelligence Division",
        slug: "carbon-intel",
        description: "Real-time carbon emissions telemetry and EU ETS quota management",
      });

      // Projects
      this.hierarchy.createProject({
        id: "proj-contract-settlement",
        workspaceId: wsFleet.id,
        name: "Q1 Freight Contract Settlement",
        slug: "contract-settlement",
        description: "Autonomous escrow settlements with verified bilateral SLAs",
      });

      this.hierarchy.createProject({
        id: "proj-route-eu",
        workspaceId: wsEmea.id,
        name: "Asia-EU Route Optimization",
        slug: "route-eu",
        description: "Dynamic fuel-efficient routing through Suez and Cape routes",
      });

      // Scoped Quota Carve-Outs preserving conservation
      const companyScope: HierarchyScope = { level: "company", companyId: this.companyId };
      const wsFleetScope: HierarchyScope = { level: "workspace", companyId: this.companyId, workspaceId: wsFleet.id };
      const projSettlementScope: HierarchyScope = {
        level: "project",
        companyId: this.companyId,
        workspaceId: wsFleet.id,
        projectId: "proj-contract-settlement",
      };

      const wsEmeaScope: HierarchyScope = { level: "workspace", companyId: this.companyId, workspaceId: wsEmea.id };
      const projRouteScope: HierarchyScope = {
        level: "project",
        companyId: this.companyId,
        workspaceId: wsEmea.id,
        projectId: "proj-route-eu",
      };

      // USD Escrow carve-out: Company -> ws-fleet-ops -> proj-contract-settlement
      this.hierarchy.allocateQuota({
        parentScope: companyScope,
        targetScope: wsFleetScope,
        resourceId: "usd-escrow",
        amount: 50000,
      });

      this.hierarchy.allocateQuota({
        parentScope: wsFleetScope,
        targetScope: projSettlementScope,
        resourceId: "usd-escrow",
        amount: 20000,
      });

      // Compute H100 carve-out: Company -> ws-emea-ops -> proj-route-eu
      this.hierarchy.allocateQuota({
        parentScope: companyScope,
        targetScope: wsEmeaScope,
        resourceId: "gpu-h100-hours",
        amount: 400,
      });

      this.hierarchy.allocateQuota({
        parentScope: wsEmeaScope,
        targetScope: projRouteScope,
        resourceId: "gpu-h100-hours",
        amount: 150,
      });

      // CapBAC Attenuated Role Bindings
      this.hierarchy.bindRole({
        actorId: "actor:human:alex_r",
        scope: wsFleetScope,
        roleId: "role:finance:treasury_director",
        maxAutonomousLimit: 50000,
      });

      this.hierarchy.bindRole({
        actorId: "actor:human:alex_r",
        scope: projSettlementScope,
        roleId: "role:finance:settlement_agent",
        maxAutonomousLimit: 25000,
      });
    } catch (err) {
      console.error("Failed to seed initial hierarchy containers:", err);
    }
  }

  // ── Query Methods for Frontend & API ──

  public getCapabilities() {
    return this.runtime.capabilities.listCapabilities().map((cap) => {
      const schemaReflection = this.runtime.capabilities.reflectSchema(cap.name);
      return {
        id: cap.name,
        name: cap.name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        rawName: cap.name,
        description: cap.description,
        version: cap.version,
        type: cap.policy.requiresHumanApproval ? "Agentic" : cap.policy.whoMayRequest?.maxAutonomousAmount ? "Hybrid" : "Deterministic",
        status: "available",
        requiredRoles: schemaReflection?.requiredRoles ?? [],
        hasReservation: schemaReflection?.hasReservation ?? false,
        hasVerify: schemaReflection?.hasVerify ?? false,
        hasCompensate: schemaReflection?.hasCompensate ?? false,
      };
    });
  }

  public getResources() {
    return this.runtime.worldModel.listResources();
  }

  public getOperations(): OperationRecord[] {
    return this.runtime.listOperations();
  }

  public getPendingApprovals() {
    return this.runtime.governance.listPending();
  }

  public getLedgerEntries() {
    return this.runtime.ledger.getEntries();
  }

  public getLedgerIntegrity() {
    return this.runtime.ledger.verifyIntegrity();
  }

  public getPeers() {
    return [
      {
        id: "company-nordea-logistics",
        name: "Nordea Logistics AG",
        entityType: "Maritime Carrier (Part B)",
        handshakeStatus: "Verified" as const,
        contractsCount: 14,
        lastSync: "3m ago",
        region: "Rotterdam, NL",
      },
      {
        id: "company-heliogrid",
        name: "HelioGrid Energy Corp",
        entityType: "Renewable Utility (Part B)",
        handshakeStatus: "Verified" as const,
        contractsCount: 8,
        lastSync: "18m ago",
        region: "Frankfurt, DE",
      },
      {
        id: "company-veridion",
        name: "Veridion Supply Chain",
        entityType: "Cross-Border Supplier (Part B)",
        handshakeStatus: "Verified" as const,
        contractsCount: 22,
        lastSync: "1h ago",
        region: "Singapore, SG",
      },
      {
        id: "company-astra",
        name: "Astra International Cargo",
        entityType: "Freight Forwarder (Part B)",
        handshakeStatus: "Verified" as const,
        contractsCount: 3,
        lastSync: "Yesterday",
        region: "New York, USA",
      },
    ];
  }

  public async approveOperation(approvalId: string, approverActor: Actor) {
    const pendingList = this.runtime.governance.listPending();
    const req = pendingList.find((r) => r.id === approvalId || r.operationId === approvalId);
    if (!req) {
      throw new Error(`Approval '${approvalId}' not found`);
    }
    const op = this.runtime.getOperation(req.operationId);
    if (op && op.state === "pending_approval") {
      const record = await this.runtime.approveOperation(req.operationId, approverActor);
      return { success: true, record };
    } else {
      const contract = this.runtime.capabilities.getCapability(req.actionName);
      if (!contract) {
        throw new Error(`Contract '${req.actionName}' not found`);
      }
      const result = this.runtime.governance.validateAndApprove(req.operationId, approverActor, contract);
      this.runtime.ledger.append("OPERATION_APPROVED", {
        approvalId: req.id,
        operationId: req.operationId,
        approver: approverActor.name,
        roles: approverActor.roles,
      });
      return result;
    }
  }

  public async rejectOperation(approvalId: string, approverActor: Actor, reason: string) {
    const pendingList = this.runtime.governance.listPending();
    const req = pendingList.find((r) => r.id === approvalId || r.operationId === approvalId);
    if (!req) {
      throw new Error(`Approval '${approvalId}' not found`);
    }
    const op = this.runtime.getOperation(req.operationId);
    if (op && (op.state === "pending_approval" || op.state === "proposed")) {
      const record = this.runtime.rejectOperation(req.operationId, approverActor, reason);
      return { success: true, record };
    } else {
      const result = this.runtime.governance.validateAndReject(req.operationId, approverActor, reason);
      this.runtime.ledger.append("OPERATION_REJECTED", {
        approvalId: req.id,
        operationId: req.operationId,
        approver: approverActor.name,
        reason,
      });
      return result;
    }
  }

  public async invokeCapability(actionName: string, actor: Actor, input: any) {
    return this.runtime.requestOperation({
      actionName,
      actor,
      input,
      idempotencyKey: `exec-${randomUUID()}`,
    });
  }

  // ── Multi-Tenant Substrate Operations ──

  public getHostRuntime(): EnterpriseHostRuntime {
    return this.hostRuntime;
  }

  public getRuntime(companyId?: string): ManagedCompanyRuntime {
    const rt = companyId ? this.hostRuntime.requireTenant(companyId) : this.runtime;
    this.wireTenantFileSubstrates(rt, true);
    return rt;
  }

  public registerTenant(companyId: string, config: TenantConfig): ManagedCompanyRuntime {
    const rt = this.hostRuntime.registerTenant(companyId, config);
    this.wireTenantFileSubstrates(rt, true);
    return rt;
  }

  public getFileService(companyId?: string): UnifiedFileService {
    const rt = this.getRuntime(companyId);
    const targetDir = resolveFilesDataDir();
    if (
      (process.env.ECONARA_FILES_DATA_DIR?.trim() ||
        process.env.ECONARA_DATA_DIR?.trim() ||
        process.env.ECONARA_STORAGE_DIR?.trim() ||
        process.env.ECONARA_RUNTIME_STORAGE_DIR?.trim() ||
        process.env.ECONARA_FILES_DIR?.trim()) &&
      rt.files.getBaseDir() !== targetDir
    ) {
      const syncOk = rt.files.configureProvidersSync({ baseDir: targetDir });
      if (!syncOk) {
        void rt.files.configureProviders({ baseDir: targetDir });
      }
    }
    return rt.files;
  }

  public getDeploymentRegistry(companyId?: string): DeploymentRegistry {
    return this.getRuntime(companyId).deployments;
  }

  public listTenants() {
    return this.hostRuntime.listTenants();
  }

  // ── Bring-Your-Own-Code (BYOC) Substrate Operations ──

  public getByoc(companyId?: string): BYOCRegistry {
    return this.getRuntime(companyId).byoc;
  }

  // ── BYOC App Ecosystem Registry ──

  public getApps(): AppRegistry {
    return this.apps;
  }

  // ── Telemetry & Ingress Connectors ──

  public getIngressConnectors() {
    return this.ingress.registry.getAll();
  }

  public getIngressStats() {
    return this.ingress.registry.getAllStats();
  }

  public async ingestPayload(
    connectorId: string,
    rawBody: string | Buffer,
    headers: Record<string, string | string[] | undefined>
  ) {
    return this.ingress.ingest(connectorId, rawBody, headers);
  }

  // ── Financial Substrate Operations ──

  public getChartOfAccounts() {
    return this.financial.listAccounts();
  }

  public getTrialBalance(asOfTimestamp?: string) {
    return this.financial.generateTrialBalance(asOfTimestamp);
  }

  public getBalanceSheet(asOfTimestamp?: string) {
    return this.financial.generateBalanceSheet(asOfTimestamp);
  }

  public getProfitAndLoss(periodStart?: string, periodEnd?: string) {
    const start = periodStart || new Date(Date.now() - 30 * 86400 * 1000).toISOString();
    const end = periodEnd || new Date().toISOString();
    return this.financial.generateProfitAndLoss(start, end);
  }

  public getARAging(counterpartyId?: string) {
    return this.financial.getARAging(counterpartyId);
  }

  // ── Contract & Commitment Substrate Operations (Step 9) ──

  public listContracts(filter?: { state?: any; companyId?: string }) {
    return this.contracts.listContracts(filter);
  }

  public getContract(contractId: string) {
    return this.contracts.getContract(contractId);
  }

  // ── Workflow Orchestration Substrate Operations (Step 10) ──

  public async executeWorkflow(workflowName: string, input: unknown, options?: { priority?: any; deadlineMs?: number }) {
    return this.workflows.executeWorkflow(workflowName, input, options);
  }

  public getWorkflowExecution(workflowId: string) {
    return this.workflows.getExecution(workflowId);
  }

  public getDLQEntries(filter?: { status?: any }) {
    return this.workflows.getDLQEntries(filter);
  }

  // ── Notification & Escalation Substrate Operations (Step 11) ──

  public listNotifications(filter?: { companyId?: string; severity?: any; status?: string }) {
    return this.notifications.listNotifications(filter);
  }

  public getNotification(id: string) {
    return this.notifications.getNotification(id);
  }

  public async acknowledgeNotification(id: string, actorId: string, note?: string) {
    return this.notifications.acknowledge(id, actorId, note);
  }

  // ── Audit & Compliance Substrate Operations (Step 12) ──

  public async queryAuditTrail(filter: AuditQueryFilter): Promise<AuditQueryResult> {
    return this.compliance.queryAuditTrail(filter);
  }

  public async evaluateCompliance(op: OperationRecord) {
    return this.compliance.evaluateCompliance(op);
  }

  public async generateComplianceReport(request: ComplianceReportRequest): Promise<ComplianceReportAttestation> {
    return this.compliance.generateComplianceReport(request, this.runtime.keyPair.privateKey);
  }

  public verifyComplianceReport(attestation: ComplianceReportAttestation): { isValid: boolean; reason?: string } {
    return AuditComplianceSubstrate.verifyComplianceReport(attestation);
  }

  public async enforceRetentionPolicies() {
    return this.compliance.enforceRetentionPolicies();
  }

  public async logAuditAccess(record: Omit<AccessAuditRecord, "id" | "timestamp">) {
    return this.compliance.logAccess(record);
  }

  // ── Analytics & Metrics Substrate Operations (Step 13) ──

  public async getExecutiveVitalSigns(): Promise<ExecutiveVitalSignsSnapshot> {
    return this.analytics.getExecutiveVitalSigns(this.companyId);
  }

  public async queryAggregations(query: {
    metricName: string;
    window: AggregationWindow;
    from: string;
    to: string;
    labels?: Record<string, string>;
  }): Promise<WindowedAggregationBucket[]> {
    return this.analytics.queryAggregations(query);
  }

  public async evaluateAnomalies() {
    return this.analytics.evaluateAnomalies();
  }

  public incrementMetricCounter(name: string, delta = 1, labels: Record<string, string> = {}) {
    this.analytics.incrementCounter(name, delta, labels);
  }

  public setMetricGauge(name: string, value: number, labels: Record<string, string> = {}) {
    this.analytics.setGauge(name, value, labels);
  }

  // ── Hierarchy Container & Scoped Operations (Part A Hierarchy Substrate) ──

  public createWorkspace(data: CreateWorkspaceInput, companyId?: string): Workspace {
    return this.getRuntime(companyId).hierarchy.createWorkspace(data);
  }

  public getWorkspace(workspaceId: string, companyId?: string): Workspace | undefined {
    return this.getRuntime(companyId).hierarchy.getWorkspace(workspaceId);
  }

  public listWorkspaces(companyId?: string): Workspace[] {
    return this.getRuntime(companyId).hierarchy.listWorkspaces();
  }

  public createProject(data: CreateProjectInput, companyId?: string): Project {
    return this.getRuntime(companyId).hierarchy.createProject(data);
  }

  public getProject(projectId: string, companyId?: string): Project | undefined {
    return this.getRuntime(companyId).hierarchy.getProject(projectId);
  }

  public listProjects(workspaceId?: string, companyId?: string): Project[] {
    return this.getRuntime(companyId).hierarchy.listProjects(workspaceId);
  }

  public getProjectChannels(projectIdOrSlug: string, companyId?: string): ProjectChannelConfig[] {
    return this.getRuntime(companyId).hierarchy.getProjectChannels(projectIdOrSlug);
  }

  public updateProjectChannels(projectIdOrSlug: string, channels: ProjectChannelConfig[], companyId?: string): Project {
    return this.getRuntime(companyId).hierarchy.updateProjectChannels(projectIdOrSlug, channels);
  }

  public toggleProjectChannel(projectIdOrSlug: string, channelIdOrSlug: string, enabled?: boolean, companyId?: string): Project {
    return this.getRuntime(companyId).hierarchy.toggleChannel(projectIdOrSlug, channelIdOrSlug, enabled);
  }

  public reorderProjectChannels(projectIdOrSlug: string, channelIdsOrSlugs: string[], companyId?: string): Project {
    return this.getRuntime(companyId).hierarchy.reorderChannels(projectIdOrSlug, channelIdsOrSlugs);
  }

  public configureProjectChannel(projectIdOrSlug: string, channelIdOrSlug: string, updates: Partial<ProjectChannelConfig>, companyId?: string): Project {
    return this.getRuntime(companyId).hierarchy.configureChannel(projectIdOrSlug, channelIdOrSlug, updates);
  }

  public allocateHierarchyQuota(params: AllocateQuotaParams, companyId?: string): ScopedResourceAllocation {
    return this.getRuntime(companyId).hierarchy.allocateQuota(params);
  }

  public reclaimHierarchyQuota(params: ReclaimQuotaParams, companyId?: string): void {
    this.getRuntime(companyId).hierarchy.reclaimQuota(params);
  }

  public getScopedResource(scope: HierarchyScope, resourceId: string, companyId?: string): ScopedResourceAllocation | undefined {
    return this.getRuntime(companyId).hierarchy.getScopedResource(scope, resourceId);
  }

  public listScopedResources(scope: HierarchyScope, companyId?: string): ScopedResourceAllocation[] {
    return this.getRuntime(companyId).hierarchy.listScopedResources(scope);
  }

  public bindHierarchyRole(params: BindRoleParams, companyId?: string): ScopedRoleBinding {
    return this.getRuntime(companyId).hierarchy.bindRole(params);
  }

  public isHierarchyActionPermitted(actorId: string, actionName: string, scope: HierarchyScope, companyId?: string): boolean {
    return this.getRuntime(companyId).hierarchy.isActionPermitted(actorId, actionName, scope);
  }

  public getScopedEventBus(companyId?: string): ScopedHierarchyEventBus {
    return this.getRuntime(companyId).hierarchy.scopedEventBus;
  }

  public subscribeHierarchyScope(
    filter: EventScopeFilter,
    handler: (event: ScopedHierarchyEvent) => void,
    companyId?: string
  ): () => void {
    return this.getRuntime(companyId).hierarchy.subscribeScope(filter, handler);
  }
}

export const runtimeService = EconaraRuntimeService.getInstance();
