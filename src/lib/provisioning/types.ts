import { DynamicResourceDefinition, UnitDefinition, ResourceTypeDefinition } from "../kernel/ontology-types";
import { RoleNode } from "../identity/types";
import { BillingPlanId, IncorporationDetails, RegulatoryIdentifiers } from "../profile/types";

export interface IndustryBlueprint {
  id: string;
  name: string;
  category: "transportation" | "ai_compute" | "maritime" | "general_enterprise" | "energy";
  description: string;
  recommendedPlan: BillingPlanId;
  defaultRegulatoryFields: string[];
  units?: UnitDefinition[];
  resourceTypes?: ResourceTypeDefinition[];
  roles: Array<Omit<RoleNode, "tenantId">>;
}

export interface TenantProvisioningRequest {
  companyId: string;
  companyName: string;
  tradingName?: string;
  industry?: string;
  blueprintId?: string;
  organizationType?: "corporation" | "llc" | "cooperative" | "partnership" | "sole_proprietorship" | "dao" | "sovereign_entity";
  billingPlan?: BillingPlanId;
  billingEmail?: string;
  functionalCurrency?: string;
  regulatoryIdentifiers?: RegulatoryIdentifiers;
  incorporation?: IncorporationDetails;
  founder: {
    actorId?: string;
    name: string;
    email: string;
    publicKeyHex?: string;
    publicKeyProof?: string;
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
  founderInvitationToken: string;
  rootCapBACToken: string;
  resourcesProvisioned: number;
  rolesDefined: number;
  workspaceId: string;
  createdAt: string;
}
