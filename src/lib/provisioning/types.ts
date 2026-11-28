import { DynamicResourceDefinition, UnitDefinition, ResourceTypeDefinition } from "../kernel/ontology-types";
import { RoleNode } from "../identity/types";
import { BillingPlanId, RegulatoryIdentifiers } from "../profile/types";

export interface IndustryBlueprint {
  id: string;
  name: string;
  category: "transportation" | "ai_compute" | "maritime" | "general_enterprise" | "energy";
  description: string;
  recommendedPlan: BillingPlanId;
  defaultRegulatoryFields: string[];
  initialResources: DynamicResourceDefinition[];
  units?: UnitDefinition[];
  resourceTypes?: ResourceTypeDefinition[];
  roles: Array<Omit<RoleNode, "tenantId">>;
  sampleCertificates?: Array<{
    type: "operating_authority" | "cargo_insurance" | "liability_insurance" | "w9" | "custom";
    name: string;
    issuer: string;
    coverageAmount?: number;
    currency?: string;
  }>;
}

export interface TenantProvisioningRequest {
  companyId: string;
  companyName: string;
  tradingName?: string;
  industry: string;
  blueprintId?: string;
  organizationType?: "corporation" | "llc" | "cooperative" | "partnership" | "sole_proprietorship" | "dao" | "sovereign_entity";
  billingPlan?: BillingPlanId;
  billingEmail?: string;
  functionalCurrency?: string;
  regulatoryIdentifiers?: RegulatoryIdentifiers;
  founder: {
    actorId?: string;
    name: string;
    email: string;
    publicKeyHex?: string;
  };
  customResources?: DynamicResourceDefinition[];
  storageDir?: string;
}

export interface TenantProvisioningResult {
  companyId: string;
  companyName: string;
  profileCanonicalHash: string;
  blueprintUsed?: string;
  founderActorId: string;
  founderPublicKeyHex: string;
  founderPrivateKeyHex?: string; // Returned ONLY on creation for key custody receipt
  rootCapBACToken: string;
  resourcesProvisioned: number;
  rolesDefined: number;
  workspaceId: string;
  createdAt: string;
}
