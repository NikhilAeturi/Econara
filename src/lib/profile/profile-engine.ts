import { randomUUID } from "node:crypto";
import { CryptographicLedger } from "../crypto/ledger";
import { hashCanonical } from "../crypto/hasher";
import { RuntimeEventBus } from "../runtime/events";
import { Actor } from "../kernel/types";
import {
  CompanyProfile,
  CompanyCertificate,
  CompanyAddress,
  CompanyBillingPlan,
  BillingPlanId,
  UpdateCompanyProfileInput,
  RegulatoryIdentifiers,
  PlanLimits,
} from "./types";

export const PLAN_CONFIGS: Record<
  BillingPlanId,
  { name: string; monthlyPrice: number; limits: PlanLimits }
> = {
  starter: {
    name: "Developer Node (Starter)",
    monthlyPrice: 0,
    limits: {
      maxMonthlyOperations: 1_000,
      maxConcurrentAgents: 3,
      maxWorkspaces: 1,
      allocatedStorageGb: 5,
      dedicatedEscrowSupported: false,
      customMeshSupported: false,
    },
  },
  growth: {
    name: "Growth Enterprise",
    monthlyPrice: 499,
    limits: {
      maxMonthlyOperations: 50_000,
      maxConcurrentAgents: 15,
      maxWorkspaces: 5,
      allocatedStorageGb: 50,
      dedicatedEscrowSupported: true,
      customMeshSupported: false,
    },
  },
  enterprise: {
    name: "Autonomous Enterprise",
    monthlyPrice: 2499,
    limits: {
      maxMonthlyOperations: 500_000,
      maxConcurrentAgents: 50,
      maxWorkspaces: 25,
      allocatedStorageGb: 500,
      dedicatedEscrowSupported: true,
      customMeshSupported: true,
    },
  },
  sovereign_node: {
    name: "Sovereign Federated Node",
    monthlyPrice: 7999,
    limits: {
      maxMonthlyOperations: -1, // Unlimited
      maxConcurrentAgents: -1,
      maxWorkspaces: -1,
      allocatedStorageGb: 2000,
      dedicatedEscrowSupported: true,
      customMeshSupported: true,
    },
  },
};

export class CompanyProfileEngine {
  public readonly companyId: string;
  private profile: CompanyProfile;
  private readonly ledger: CryptographicLedger;
  private readonly eventBus?: RuntimeEventBus;

  constructor(
    companyId: string,
    initialProfile: Partial<CompanyProfile>,
    ledger: CryptographicLedger,
    eventBus?: RuntimeEventBus
  ) {
    this.companyId = companyId;
    this.ledger = ledger;
    this.eventBus = eventBus;

    const now = new Date().toISOString();
    const planId = initialProfile.billing?.planId || "starter";
    const planConfig = PLAN_CONFIGS[planId];
    const functionalCurrency = initialProfile.operatingCurrencies?.functionalCurrency ?? "USD";

    const defaultBilling: CompanyBillingPlan = {
      planId,
      planName: planConfig.name,
      billingCycle: "monthly",
      status: "unconfigured",
      billingEmail: initialProfile.contacts?.billingEmail,
      currency: functionalCurrency,
      monthlyPrice: planConfig.monthlyPrice,
      limits: planConfig.limits,
    };

    const profileData: Omit<CompanyProfile, "canonicalHash"> = {
      companyId,
      legalName: initialProfile.legalName || companyId,
      tradingName: initialProfile.tradingName || initialProfile.legalName || companyId,
      organizationType: initialProfile.organizationType,
      industry: initialProfile.industry || "general_enterprise",
      description: initialProfile.description,
      incorporation: initialProfile.incorporation ?? {},
      addresses: initialProfile.addresses || [],
      contacts: initialProfile.contacts ?? {},
      regulatoryIdentifiers: initialProfile.regulatoryIdentifiers || {},
      certificates: initialProfile.certificates || [],
      billing: initialProfile.billing || defaultBilling,
      operatingCurrencies: initialProfile.operatingCurrencies || {
        functionalCurrency,
        acceptedSettlementCurrencies: [functionalCurrency],
      },
      metadata: initialProfile.metadata || {},
      rootAuthorityPublicKeyHex: initialProfile.rootAuthorityPublicKeyHex || "",
      signature: initialProfile.signature,
      createdAt: initialProfile.createdAt || now,
      updatedAt: now,
    };

    const canonicalHash = hashCanonical(profileData);
    this.profile = { ...profileData, canonicalHash };
  }

  public getProfile(): CompanyProfile {
    return JSON.parse(JSON.stringify(this.profile));
  }

  public initializeProvisionedProfile(updates: UpdateCompanyProfileInput, billing: CompanyBillingPlan, rootAuthorityPublicKeyHex: string): CompanyProfile {
    this.profile = { ...this.profile, billing, rootAuthorityPublicKeyHex };
    return this.updateProfile(updates);
  }

  public updateProfile(updates: UpdateCompanyProfileInput, actor?: Actor): CompanyProfile {
    const now = new Date().toISOString();
    const updated: CompanyProfile = {
      ...this.profile,
      ...updates,
      incorporation: {
        ...this.profile.incorporation,
        ...(updates.incorporation || {}),
      },
      contacts: {
        ...this.profile.contacts,
        ...(updates.contacts || {}),
      },
      regulatoryIdentifiers: {
        ...this.profile.regulatoryIdentifiers,
        ...(updates.regulatoryIdentifiers || {}),
      },
      operatingCurrencies: {
        ...this.profile.operatingCurrencies,
        ...(updates.operatingCurrencies || {}),
      },
      metadata: {
        ...this.profile.metadata,
        ...(updates.metadata || {}),
      },
      addresses: updates.addresses ? [...updates.addresses] : this.profile.addresses,
      updatedAt: now,
    };

    const { canonicalHash: _prevHash, ...toHash } = updated;
    updated.canonicalHash = hashCanonical(toHash);
    this.profile = updated;

    this.ledger.append("COMPANY_PROFILE_UPDATED", {
      companyId: this.companyId,
      updates,
      profile: updated,
      canonicalHash: updated.canonicalHash,
      updatedBy: actor ? { id: actor.id, name: actor.name } : "system",
      timestamp: now,
    });

    this.emitProfileUpdated();

    return this.getProfile();
  }

  public setRegulatoryIdentifier(key: keyof RegulatoryIdentifiers | string, value: string, actor?: Actor): CompanyProfile {
    const currentReg = { ...(this.profile.regulatoryIdentifiers || {}) };
    const knownKeys = ["dotNumber", "mcNumber", "scacCode", "ein", "dunsNumber", "fmcsaSafetyRating", "imoNumber"];
    if (knownKeys.includes(key as string)) {
      (currentReg as any)[key] = value;
    } else {
      currentReg.custom = { ...(currentReg.custom || {}), [key]: value };
    }
    return this.updateProfile({ regulatoryIdentifiers: currentReg }, actor);
  }

  public addCertificate(cert: Omit<CompanyCertificate, "id">, actor?: Actor): CompanyCertificate {
    const newCert: CompanyCertificate = {
      ...cert,
      id: `cert-${randomUUID()}`,
    };

    this.profile.certificates.push(newCert);
    this.profile.updatedAt = new Date().toISOString();

    const { canonicalHash: _prevHash, ...toHash } = this.profile;
    this.profile.canonicalHash = hashCanonical(toHash);

    this.ledger.append("CERTIFICATE_ADDED", {
      companyId: this.companyId,
      certificate: newCert,
      profile: this.getProfile(),
      addedBy: actor ? { id: actor.id, name: actor.name } : "system",
      canonicalHash: this.profile.canonicalHash,
      timestamp: this.profile.updatedAt,
    });

    this.emitProfileUpdated();

    return { ...newCert };
  }

  public updateCertificate(id: string, updates: Partial<CompanyCertificate>, actor?: Actor): CompanyCertificate {
    const idx = this.profile.certificates.findIndex((c) => c.id === id);
    if (idx === -1) {
      throw new Error(`Certificate '${id}' not found on company '${this.companyId}'`);
    }

    const updatedCert = {
      ...this.profile.certificates[idx],
      ...updates,
      id, // Preserve id
    };

    this.profile.certificates[idx] = updatedCert;
    this.profile.updatedAt = new Date().toISOString();

    const { canonicalHash: _prevHash, ...toHash } = this.profile;
    this.profile.canonicalHash = hashCanonical(toHash);

    this.ledger.append("CERTIFICATE_UPDATED", {
      companyId: this.companyId,
      certificateId: id,
      updates,
      profile: this.getProfile(),
      updatedBy: actor ? { id: actor.id, name: actor.name } : "system",
      canonicalHash: this.profile.canonicalHash,
      timestamp: this.profile.updatedAt,
    });

    this.emitProfileUpdated();

    return { ...updatedCert };
  }

  public removeCertificate(id: string, actor?: Actor): boolean {
    const initialLen = this.profile.certificates.length;
    this.profile.certificates = this.profile.certificates.filter((c) => c.id !== id);
    if (this.profile.certificates.length === initialLen) return false;

    this.profile.updatedAt = new Date().toISOString();
    const { canonicalHash: _prevHash, ...toHash } = this.profile;
    this.profile.canonicalHash = hashCanonical(toHash);

    this.ledger.append("CERTIFICATE_REMOVED", {
      companyId: this.companyId,
      certificateId: id,
      profile: this.getProfile(),
      removedBy: actor ? { id: actor.id, name: actor.name } : "system",
      canonicalHash: this.profile.canonicalHash,
      timestamp: this.profile.updatedAt,
    });

    this.emitProfileUpdated();

    return true;
  }

  public updateBillingPlan(
    planId: BillingPlanId,
    updates?: Partial<CompanyBillingPlan>,
    actor?: Actor
  ): CompanyProfile {
    const planConfig = PLAN_CONFIGS[planId];
    if (!planConfig) {
      throw new Error(`Unknown billing plan: ${planId}`);
    }

    const now = new Date().toISOString();
    const updatedBilling: CompanyBillingPlan = {
      ...this.profile.billing,
      ...updates,
      planId,
      planName: planConfig.name,
      monthlyPrice: planConfig.monthlyPrice,
      limits: planConfig.limits,
    };

    this.profile.billing = updatedBilling;
    this.profile.updatedAt = now;

    const { canonicalHash: _prevHash, ...toHash } = this.profile;
    this.profile.canonicalHash = hashCanonical(toHash);

    this.ledger.append("BILLING_PLAN_UPDATED", {
      companyId: this.companyId,
      billing: updatedBilling,
      profile: this.getProfile(),
      updatedBy: actor ? { id: actor.id, name: actor.name } : "system",
      canonicalHash: this.profile.canonicalHash,
      timestamp: now,
    });

    this.emitProfileUpdated();

    return this.getProfile();
  }

  /**
   * Rehydrates raw state directly during deterministic replay.
   */
  public restoreProfile(profile: CompanyProfile): void {
    this.profile = { ...profile };
  }

  private emitProfileUpdated(): void {
    if (this.eventBus) {
      this.eventBus.emitEvent({
        type: "company_profile_updated" as any,
        companyId: this.companyId,
        timestamp: this.profile.updatedAt,
        profile: this.getProfile(),
      } as any);
    }
  }
}
