/**
 * Universal Enterprise Company Profile & Regulatory Metadata
 * 
 * Formulates the legal, operational, and regulatory identity of an autonomous
 * sovereign enterprise on Econara per the foundational thesis.
 */

export type OrganizationType =
  | "corporation"
  | "llc"
  | "cooperative"
  | "partnership"
  | "sole_proprietorship"
  | "dao"
  | "sovereign_entity";

export type AddressType =
  | "headquarters"
  | "operational_hub"
  | "billing"
  | "dispatch_terminal"
  | "registered_office";

export interface CompanyAddress {
  id: string;
  type: AddressType;
  label?: string;
  street1: string;
  street2?: string;
  city: string;
  stateOrProvince: string;
  postalCode: string;
  country: string;
  isPrimary?: boolean;
}

export interface CompanyContacts {
  primaryEmail?: string;
  primaryPhone?: string;
  dispatchPhone?: string;
  billingEmail?: string;
  complianceEmail?: string;
  website?: string;
}

export type SafetyRating = "Satisfactory" | "Conditional" | "Unsatisfactory" | "Not Rated";

/**
 * Universal & Industry-Specific Regulatory Identifiers
 * 
 * Supports transportation (USDOT, MC, SCAC), finance (EIN, DUNS), maritime (IMO),
 * and dynamic extensions without rigid vendor schema lock.
 */
export interface RegulatoryIdentifiers {
  dotNumber?: string;       // USDOT number for motor carriers
  mcNumber?: string;        // Motor Carrier operating authority (FMCSA)
  scacCode?: string;        // Standard Carrier Alpha Code (e.g. "ATLF")
  ein?: string;             // Employer Identification Number / Tax ID
  dunsNumber?: string;      // Dun & Bradstreet identifier
  fmcsaSafetyRating?: SafetyRating;
  imoNumber?: string;       // International Maritime Organization (for maritime carriers)
  custom?: Record<string, string>;
}

export type CertificateType =
  | "operating_authority"
  | "cargo_insurance"
  | "liability_insurance"
  | "w9"
  | "hazmat_permit"
  | "customs_bond"
  | "soc2_attestation"
  | "iso_certification"
  | "custom";

export type CertificateStatus = "active" | "expired" | "pending_verification";

export interface CompanyCertificate {
  id: string;
  type: CertificateType;
  name: string;
  issuer: string;
  certificateNumber: string;
  coverageAmount?: number;
  currency?: string;
  validFrom: string;
  validUntil: string;
  status: CertificateStatus;
  documentHash?: string; // RFC 8785 canonical hash of certificate document
  metadata?: Record<string, unknown>;
}

export type BillingPlanId = "starter" | "growth" | "enterprise" | "sovereign_node";
export type BillingCycle = "monthly" | "annual";
export type BillingStatus = "unconfigured" | "active" | "trialing" | "past_due" | "cancelled";
export type PaymentMethodType = "ach" | "wire" | "card" | "crypto_escrow";

export interface PlanLimits {
  maxMonthlyOperations: number;
  maxConcurrentAgents: number;
  maxWorkspaces: number;
  allocatedStorageGb: number;
  dedicatedEscrowSupported: boolean;
  customMeshSupported: boolean;
}

export interface CompanyBillingPlan {
  planId: BillingPlanId;
  planName: string;
  billingCycle: BillingCycle;
  status: BillingStatus;
  billingEmail?: string;
  currency: string;
  monthlyPrice: number;
  paymentMethodType?: PaymentMethodType;
  limits: PlanLimits;
  currentPeriodStart?: string;
  currentPeriodEnd?: string;
}

export interface IncorporationDetails {
  country?: string;
  stateOrProvince?: string;
  registrationNumber?: string;
  taxId?: string;
  formationDate?: string;
}

export interface OperatingCurrencies {
  functionalCurrency: string;
  acceptedSettlementCurrencies: string[];
}

export interface CompanyProfile {
  companyId: string;
  legalName: string;
  tradingName: string;
  organizationType?: OrganizationType;
  industry: string;
  description?: string;
  incorporation: IncorporationDetails;
  addresses: CompanyAddress[];
  contacts: CompanyContacts;
  regulatoryIdentifiers: RegulatoryIdentifiers;
  certificates: CompanyCertificate[];
  billing: CompanyBillingPlan;
  operatingCurrencies: OperatingCurrencies;
  metadata: Record<string, unknown>;
  rootAuthorityPublicKeyHex: string;
  canonicalHash: string;
  signature?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateCompanyProfileInput {
  legalName?: string;
  tradingName?: string;
  organizationType?: OrganizationType;
  industry?: string;
  description?: string;
  incorporation?: Partial<IncorporationDetails>;
  addresses?: CompanyAddress[];
  contacts?: Partial<CompanyContacts>;
  regulatoryIdentifiers?: Partial<RegulatoryIdentifiers>;
  operatingCurrencies?: Partial<OperatingCurrencies>;
  metadata?: Record<string, unknown>;
}
