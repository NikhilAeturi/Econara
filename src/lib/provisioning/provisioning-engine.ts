import { EnterpriseHostRuntime } from "../runtime/host-runtime";
import { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { generateKeyPair, verifySignature } from "../crypto/keys";
import { INDUSTRY_BLUEPRINTS } from "./templates";
import { IndustryBlueprint, TenantProvisioningRequest, TenantProvisioningResult } from "./types";
import { PLAN_CONFIGS } from "../profile/profile-engine";
import { CompanyBillingPlan, UpdateCompanyProfileInput } from "../profile/types";
import { DynamicOntologyEngine } from "../runtime/ontology";
import { OPERATOR_ACTOR_ID } from "../api/operator-session";
import { CoreError } from "../core/authority";

const tenantAuthorityActorId = "actor:system:tenant-authority";

export function founderKeyProofMessage(companyId: string, email: string, publicKeyHex: string) {
  return { purpose: "econara.tenant-founder.v1", companyId, email, publicKeyHex };
}

function registerBlueprintOntology(ontology: DynamicOntologyEngine, blueprint: IndustryBlueprint | undefined, ledger?: ManagedCompanyRuntime["ledger"]) {
  for (const definition of blueprint?.units ?? []) {
    if (ontology.getUnit(definition.symbol)) continue;
    const unit = ontology.registerUnit(definition);
    ledger?.append("ONTOLOGY_UNIT_REGISTERED", { unit });
  }
  for (const definition of blueprint?.resourceTypes ?? []) {
    if (ontology.getResourceType(definition.type)) continue;
    const resourceType = ontology.registerResourceType(definition);
    ledger?.append("ONTOLOGY_TYPE_REGISTERED", { resourceType });
  }
}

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
    if (!/^[a-z0-9_-]{1,128}$/.test(companyId)) {
      throw new CoreError("Use letters, numbers, hyphens or underscores for the company ID.", 400);
    }

    if (this.hostRuntime.getTenant(companyId)) {
      throw new CoreError(`Tenant '${companyId}' is already registered on this host.`, 409);
    }

    const companyName = request.companyName.trim();
    if (!companyName) {
      throw new CoreError("Company name is required for provisioning.", 400);
    }

    const blueprint = request.blueprintId && Object.hasOwn(INDUSTRY_BLUEPRINTS, request.blueprintId)
      ? INDUSTRY_BLUEPRINTS[request.blueprintId] : undefined;
    if (request.blueprintId && !blueprint) throw new CoreError("Unknown provisioning blueprint.", 400);
    const planId = request.billingPlan || "starter";
    const planConfig = Object.hasOwn(PLAN_CONFIGS, planId) ? PLAN_CONFIGS[planId] : undefined;
    if (!planConfig) throw new CoreError("Unknown plan configuration.", 400);
    const resources = request.customResources ?? [];
    if (resources.length) {
      const ontology = new DynamicOntologyEngine(companyId);
      registerBlueprintOntology(ontology, blueprint);
      for (const resource of resources) ontology.registerResource(resource);
    }

    const founderActorId = request.founder.actorId || `actor-founder-${companyId}`;
    if (founderActorId === tenantAuthorityActorId || founderActorId === OPERATOR_ACTOR_ID) {
      throw new CoreError("Choose a founder identity that is not reserved for the instance.", 400);
    }
    const founderEmail = request.founder.email.trim();
    const providedKey = request.founder.publicKeyHex;
    if (providedKey && (!request.founder.publicKeyProof ||
        !verifySignature(founderKeyProofMessage(companyId, founderEmail, providedKey), request.founder.publicKeyProof, providedKey))) {
      throw new CoreError("A valid founder signature is required to bind an existing key.", 400);
    }
    const founderKeyPair = providedKey ? undefined : generateKeyPair();
    const founderPublicKeyHex = providedKey ?? founderKeyPair!.publicKey;
    const functionalCurrency = request.functionalCurrency || "USD";

    // 2. Register Tenant in Host Runtime
    const runtime = this.hostRuntime.registerTenant(companyId, {
      name: companyName,
      currencyUnit: functionalCurrency,
      storageDir: request.storageDir,
    });

    const now = new Date().toISOString();

    // 3. Initialize Comprehensive Company Profile
    const initialProfile: UpdateCompanyProfileInput = {
      legalName: companyName,
      tradingName: request.tradingName || companyName,
      organizationType: request.organizationType,
      industry: request.industry || blueprint?.category || "general_enterprise",
      incorporation: {
        taxId: request.regulatoryIdentifiers?.ein,
        ...request.incorporation,
      },
      contacts: {
        primaryEmail: founderEmail,
        billingEmail: request.billingEmail,
      },
      regulatoryIdentifiers: request.regulatoryIdentifiers,
      operatingCurrencies: {
        functionalCurrency,
        acceptedSettlementCurrencies: [functionalCurrency],
      },
      metadata: {
        blueprintId: blueprint?.id || "custom",
        provisionedVia: "self_service_onboarding_wizard",
      },
    };
    const billing: CompanyBillingPlan = {
      planId,
      planName: planConfig.name,
      billingCycle: "monthly",
      status: "unconfigured",
      billingEmail: request.billingEmail,
      currency: functionalCurrency,
      monthlyPrice: planConfig.monthlyPrice,
      limits: planConfig.limits,
    };
    runtime.profile.initializeProvisionedProfile(initialProfile, billing, runtime.keyPair.publicKey);

    // 4. Register Dynamic Ontology (Units & Resource Types)
    registerBlueprintOntology(runtime.ontology, blueprint, runtime.ledger);

    // 5. Provision Initial Resources
    let resourcesProvisioned = 0;
    for (const resDef of resources) {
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
    runtime.identity.registerActor({
      actorId: founderActorId,
      name: request.founder.name,
      category: "human",
      assignedRoles: ["role:executive:board_member"],
      trustLevel: "autonomous",
      metadata: {
        email: founderEmail,
        isRootSovereign: true,
      },
    });

    const keyId = "key-root-ed25519-01";
    const keyValidUntil = new Date(Date.parse(now) + 365 * 86400000).toISOString();
    runtime.identity.bindKey(founderActorId, {
      keyId,
      publicKeyHex: founderPublicKeyHex,
      purpose: "authorization",
      validFrom: now,
      validUntil: keyValidUntil,
    });

    // 8. Issue Root CapBAC Token
    runtime.identity.registerActor({
      actorId: tenantAuthorityActorId,
      name: "Tenant signing authority",
      category: "system",
      assignedRoles: ["role:executive:board_member"],
      trustLevel: "autonomous",
    });
    runtime.identity.bindKey(tenantAuthorityActorId, {
      keyId,
      publicKeyHex: runtime.keyPair.publicKey,
      purpose: "authorization",
      validFrom: now,
      validUntil: keyValidUntil,
    });
    const rootToken = runtime.identity.issueCapBACToken(runtime.keyPair.privateKey, {
      issuerActorId: tenantAuthorityActorId,
      issuerKeyId: keyId,
      subjectActorId: founderActorId,
      audienceTenantId: companyId,
      actionPattern: "*",
      constraints: {},
      validFrom: now,
      validUntil: keyValidUntil,
      delegationDepth: 5,
    });

    const founderInvitation = await runtime.actorCredentials.invite(founderActorId, OPERATOR_ACTOR_ID, "onboard");

    // 9. Create the initial workspace and project.
    const workspace = runtime.hierarchy.createWorkspace({
      id: `ws-${companyId}-ops`,
      name: `${companyName} Operations`,
      slug: "operations",
      description: "Initial company workspace",
    });

    runtime.hierarchy.createProject({
      id: `proj-${companyId}-dispatch`,
      workspaceId: workspace.id,
      name: "Mission Control",
      slug: "mission-control",
      description: "Initial company project",
    });

    // 10. Append Sovereign TENANT_PROVISIONED Ledger Block
    await runtime.ledger.appendDurable("TENANT_PROVISIONED", {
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
      founderPrivateKeyHex: founderKeyPair?.privateKey,
      founderInvitationToken: founderInvitation.token,
      rootCapBACToken: JSON.stringify(rootToken),
      resourcesProvisioned,
      rolesDefined,
      workspaceId: workspace.id,
      createdAt: now,
    };
  }
}
