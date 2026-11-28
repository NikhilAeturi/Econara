import { randomUUID } from "node:crypto";
import { EnterpriseHostRuntime } from "../runtime/host-runtime";
import { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { generateKeyPair } from "../crypto/keys";
import { INDUSTRY_BLUEPRINTS } from "./templates";
import { TenantProvisioningRequest, TenantProvisioningResult } from "./types";
import { PLAN_CONFIGS } from "../profile/profile-engine";
import { CompanyProfile } from "../profile/types";

export class ProvisioningEngine {
  private readonly hostRuntime: EnterpriseHostRuntime;

  constructor(hostRuntime: EnterpriseHostRuntime) {
    this.hostRuntime = hostRuntime;
  }

  /**
   * Self-service provision a brand-new sovereign autonomous enterprise runtime.
   */
  public async provisionTenant(
    request: TenantProvisioningRequest
  ): Promise<TenantProvisioningResult> {
    const companyId = request.companyId.trim().toLowerCase();
    if (!companyId || !/^[a-z0-9-_]+$/.test(companyId)) {
      throw new Error(`Invalid companyId format: '${companyId}'. Must be lowercase alphanumeric, hyphens, or underscores.`);
    }

    if (this.hostRuntime.getTenant(companyId)) {
      throw new Error(`Tenant '${companyId}' is already registered on this sovereign host.`);
    }

    const companyName = request.companyName.trim();
    if (!companyName) {
      throw new Error("Company name is required for provisioning.");
    }

    const blueprint = request.blueprintId ? INDUSTRY_BLUEPRINTS[request.blueprintId] : undefined;
    const planId = request.billingPlan || blueprint?.recommendedPlan || "growth";
    const planConfig = PLAN_CONFIGS[planId] || PLAN_CONFIGS.growth;

    // 1. Generate Sovereign Root & Founder Keypairs
    const companyRootKeyPair = generateKeyPair();
    let founderKeyPair = generateKeyPair();
    let founderPublicKeyHex = founderKeyPair.publicKey;
    let founderPrivateKeyHex: string | undefined = founderKeyPair.privateKey;

    if (request.founder.publicKeyHex) {
      founderPublicKeyHex = request.founder.publicKeyHex;
      founderPrivateKeyHex = undefined; // External key
    }

    // 2. Register Tenant in Host Runtime
    const runtime = this.hostRuntime.registerTenant(companyId, {
      name: companyName,
      currencyUnit: request.functionalCurrency || "USD",
      storageDir: request.storageDir,
    });

    const now = new Date().toISOString();

    // 3. Initialize Comprehensive Company Profile
    const initialProfile: Partial<CompanyProfile> = {
      companyId,
      legalName: companyName,
      tradingName: request.tradingName || companyName,
      organizationType: request.organizationType || "corporation",
      industry: request.industry || blueprint?.category || "general_enterprise",
      description: blueprint?.description || `Autonomous Enterprise Kernel: ${companyName}`,
      incorporation: {
        country: "USA",
        stateOrProvince: "DE",
        formationDate: now,
        taxId: request.regulatoryIdentifiers?.ein || "",
      },
      addresses: [
        {
          id: `addr-${randomUUID()}`,
          type: "headquarters",
          street1: "100 Enterprise Boulevard",
          city: "Wilmington",
          stateOrProvince: "DE",
          postalCode: "19801",
          country: "USA",
          isPrimary: true,
        },
      ],
      contacts: {
        primaryEmail: request.founder.email,
        billingEmail: request.billingEmail || request.founder.email,
        dispatchPhone: "+1-800-555-0199",
      },
      regulatoryIdentifiers: {
        ...(blueprint?.defaultRegulatoryFields?.reduce((acc, field) => {
          (acc as any)[field] = (request.regulatoryIdentifiers as any)?.[field] || "";
          return acc;
        }, {} as Record<string, string>) || {}),
        ...(request.regulatoryIdentifiers || {}),
      },
      certificates: [],
      billing: {
        planId,
        planName: planConfig.name,
        billingCycle: "monthly",
        status: "active",
        billingEmail: request.billingEmail || request.founder.email,
        currency: request.functionalCurrency || "USD",
        monthlyPrice: planConfig.monthlyPrice,
        limits: planConfig.limits,
        currentPeriodStart: now,
        currentPeriodEnd: new Date(Date.now() + 30 * 86400000).toISOString(),
      },
      operatingCurrencies: {
        functionalCurrency: request.functionalCurrency || "USD",
        acceptedSettlementCurrencies: [request.functionalCurrency || "USD", "EUR"],
      },
      metadata: {
        blueprintId: blueprint?.id || "custom",
        provisionedVia: "self_service_onboarding_wizard",
      },
      rootAuthorityPublicKeyHex: companyRootKeyPair.publicKey,
    };

    runtime.profile.updateProfile(initialProfile);

    // Add sample certificates if specified by blueprint
    if (blueprint?.sampleCertificates) {
      for (const sample of blueprint.sampleCertificates) {
        runtime.profile.addCertificate({
          type: sample.type,
          name: sample.name,
          issuer: sample.issuer,
          certificateNumber: `AUTH-${Math.floor(100000 + Math.random() * 900000)}`,
          coverageAmount: sample.coverageAmount,
          currency: sample.currency || "USD",
          validFrom: now,
          validUntil: new Date(Date.now() + 365 * 86400000).toISOString(),
          status: "active",
        });
      }
    }

    // 4. Register Dynamic Ontology (Units & Resource Types)
    if (blueprint?.units) {
      for (const u of blueprint.units) {
        if (!runtime.ontology.getUnit(u.symbol)) {
          runtime.ontology.registerUnit(u);
        }
      }
    }
    if (blueprint?.resourceTypes) {
      for (const rt of blueprint.resourceTypes) {
        if (!runtime.ontology.getResourceType(rt.type)) {
          runtime.ontology.registerResourceType(rt);
        }
      }
    }

    // 5. Provision Initial Resources
    let resourcesProvisioned = 0;
    const resourcesToProvision = [
      ...(blueprint?.initialResources || []),
      ...(request.customResources || []),
    ];

    for (const resDef of resourcesToProvision) {
      runtime.registerDynamicResource(resDef);
      resourcesProvisioned++;
    }

    // 6. Define Roles & Permissions
    const baseRoles = [
      {
        roleId: "role:executive:board_member",
        displayName: "Executive Board Member",
        description: "Root sovereign authority with multi-sig governance and CapBAC root grant permissions",
        inheritsFrom: [],
        permittedActions: ["*"],
      },
      {
        roleId: "role:finance:treasury_director",
        displayName: "Treasury & Finance Director",
        description: "Disbursement and escrow authorization authority",
        inheritsFrom: [],
        permittedActions: ["financial:*", "escrow:*", "supplier_invoice_settlement"],
      },
    ];

    const blueprintRoles = blueprint?.roles || [];
    let rolesDefined = 0;

    for (const role of [...baseRoles, ...blueprintRoles]) {
      if (!runtime.identity.roleGraph.getRole(role.roleId)) {
        runtime.identity.defineRole(role);
        rolesDefined++;
      }
    }

    // 7. Register Root Founder Actor
    const founderActorId = request.founder.actorId || `actor-founder-${companyId}`;
    const founderActor = runtime.identity.registerActor({
      actorId: founderActorId,
      name: request.founder.name,
      category: "human",
      assignedRoles: ["role:executive:board_member"],
      trustLevel: "autonomous",
      metadata: {
        email: request.founder.email,
        isRootSovereign: true,
      },
    });

    const keyId = `key-root-ed25519-01`;
    runtime.identity.bindKey(founderActorId, {
      keyId,
      publicKeyHex: founderPublicKeyHex,
      purpose: "authorization",
      validFrom: now,
      validUntil: new Date(Date.now() + 365 * 86400000).toISOString(),
    });

    // 8. Issue Root CapBAC Token
    // We mint with founder's key (or root key)
    const mintKeyHex = founderPrivateKeyHex || companyRootKeyPair.privateKey;
    const rootToken = runtime.identity.issueCapBACToken(mintKeyHex, {
      issuerActorId: founderActorId,
      issuerKeyId: keyId,
      subjectActorId: founderActorId,
      audienceTenantId: companyId,
      actionPattern: "*",
      constraints: {},
      validFrom: now,
      validUntil: new Date(Date.now() + 365 * 86400000).toISOString(),
      delegationDepth: 5,
    });

    // 9. Create Default Primary Workspace & Mission Control Project
    const workspace = runtime.hierarchy.createWorkspace({
      id: `ws-${companyId}-ops`,
      name: `${companyName} Operations`,
      slug: "operations",
      description: "Primary operational workspace and mission control domain",
    });

    runtime.hierarchy.createProject({
      id: `proj-${companyId}-dispatch`,
      workspaceId: workspace.id,
      name: blueprint?.category === "transportation" ? "Fleet Dispatch & Route Optimization" : "Mission Control & Operations",
      slug: "mission-control",
      description: "Autonomous mission control channel and telemetry monitoring",
      metadata: { budget: 100000 },
    });

    // 10. Append Sovereign TENANT_PROVISIONED Ledger Block
    void runtime.ledger.appendDurable("TENANT_PROVISIONED", {
      companyId,
      companyName,
      blueprintId: blueprint?.id || "custom",
      founderActorId,
      founderPublicKeyHex,
      rootTokenId: rootToken.tokenId,
      profileCanonicalHash: runtime.profile.getProfile().canonicalHash,
      timestamp: now,
    });

    return {
      companyId,
      companyName,
      profileCanonicalHash: runtime.profile.getProfile().canonicalHash,
      blueprintUsed: blueprint?.name,
      founderActorId,
      founderPublicKeyHex,
      founderPrivateKeyHex,
      rootCapBACToken: JSON.stringify(rootToken),
      resourcesProvisioned,
      rolesDefined,
      workspaceId: workspace.id,
      createdAt: now,
    };
  }
}
