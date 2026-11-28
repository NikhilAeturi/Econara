import { z } from "zod";
import {
  Actor,
  ActorType,
  TrustGradient,
  CapabilityContract,
} from "../kernel/types";
import {
  UnitDefinition,
  ResourceTypeDefinition,
  DynamicResourceDefinition,
} from "../kernel/ontology-types";

/**
 * 5W1H+Which BYOC Module Categories
 */
export type BYOCModuleCategory =
  | "pricing"
  | "dispatch"
  | "compliance"
  | "agent"
  | "custom";

/**
 * Lifecycle status of a registered BYOC module
 */
export type BYOCModuleStatus = "active" | "disabled" | "deprecated";

/**
 * Zod validation schema for BYOC module registration payloads
 */
export const BYOCModuleInputSchema = z.object({
  name: z.string().min(2, "Module name must be at least 2 characters"),
  category: z.enum(["pricing", "dispatch", "compliance", "agent", "custom"]),
  description: z.string().min(5, "Description must be at least 5 characters"),
  author: z.string().min(2, "Author identifier required"),
  sourceCode: z.string().min(10, "Source code must be provided"),
  version: z.string().optional().default("1.0.0"),
  actionName: z.string().optional(),
  requiredRoles: z.array(z.string()).optional().default([]),
  allowedActorTypes: z.array(z.enum(["human", "agent", "system", "external_company"])).optional(),
  minTrustLevel: z.enum(["low", "medium", "high", "autonomous", "supervised"]).optional().default("medium"),
  timeoutMs: z.number().int().min(50).max(30000).optional().default(3000),
  inputSchemaJson: z.record(z.string(), z.any()).optional(),
  footprintKeys: z
    .object({
      readKeys: z.array(z.string()).optional(),
      writeKeys: z.array(z.string()).optional(),
    })
    .optional(),
  reservationRule: z
    .object({
      resourceId: z.string(),
      amount: z.number().optional(),
      amountField: z.string().optional(),
    })
    .optional(),
  compensationCode: z.string().optional(),
  dynamicOntology: z
    .object({
      units: z.array(z.any()).optional(),
      resourceTypes: z.array(z.any()).optional(),
      resources: z.array(z.any()).optional(),
    })
    .optional(),
});

export type BYOCModuleInput = z.input<typeof BYOCModuleInputSchema>;

/**
 * Full registered BYOC module descriptor with cryptographic ledger anchoring
 */
export interface BYOCModuleDefinition {
  id: string;
  name: string;
  version: string;
  category: BYOCModuleCategory;
  description: string;
  author: string;
  sourceCode: string;
  codeHash: string; // SHA-256 of canonical source code
  status: BYOCModuleStatus;
  actionName: string;
  requiredRoles: string[];
  allowedActorTypes?: ActorType[];
  minTrustLevel: TrustGradient;
  timeoutMs: number;
  inputSchemaJson?: Record<string, any>;
  footprintKeys?: {
    readKeys?: string[];
    writeKeys?: string[];
  };
  reservationRule?: {
    resourceId: string;
    amount?: number;
    amountField?: string;
  };
  compensationCode?: string;
  dynamicOntology?: {
    units?: UnitDefinition[];
    resourceTypes?: ResourceTypeDefinition[];
    resources?: DynamicResourceDefinition[];
  };
  capabilities: CapabilityContract[];
  signature?: string;
  signerPublicKey?: string;
  createdAt: string;
  updatedAt: string;
}
