import { z } from "zod";
import {
  Actor,
  ActorType,
  TrustGradient,
  CapabilityContract,
  ExecutionContext,
  StateFootprintDelta,
} from "./types";
import { StateFootprintInput } from "../runtime/state-footprint";
import {
  UnitDefinition,
  ResourceTypeDefinition,
  DynamicResourceDefinition,
} from "./ontology-types";
import { SagaDefinition } from "../sagas/types";

/**
 * Extended execution context providing typed state persistence
 * and delta tracking to 3rd-party capability handlers.
 */
export interface CapabilityExecutionContext extends ExecutionContext {
  getState?<T = unknown>(key: string): T | undefined;
  setState?<T = unknown>(key: string, value: T): void;
  recordRead?(key: string, version?: number | string): void;
  recordWrite?(key: string, delta: StateFootprintDelta): void;
}

/**
 * 5W1H+Which typed capability declaration specification.
 */
export interface CapabilityDefinition<TInput = any, TOutput = any> {
  /** Who: Actor authority, required CapBAC roles, minimum trust level */
  who?: {
    requiredRoles?: string[];
    allowedActorTypes?: ActorType[];
    minTrustLevel?: TrustGradient;
  };

  /** What: Typed input/output schemas and capability identity */
  what: {
    name: string;
    version?: string;
    description: string;
    inputSchema: z.ZodType<TInput>;
    outputSchema?: z.ZodType<TOutput>;
  };

  /** Why: Economic audit intent and Valueflows commitment category */
  why?: {
    businessJustification?: string;
    commitmentCategory?: string;
  };

  /** When: Temporal execution validity windows and timeouts */
  when?: {
    timeoutMs?: number;
    validFrom?: string;
    validUntil?: string;
  };

  /** Where: Enterprise boundary and sovereign execution tier */
  where?: {
    companyId?: string;
    environment?: "internal" | "gateway" | "intercompany";
  };

  /** How: Execution handler, preconditions, resource reservations, verification, and backward compensation */
  how: {
    execute: (input: TInput, ctx: CapabilityExecutionContext) => Promise<TOutput>;
    preconditions?: Array<{
      name: string;
      check: (input: TInput, actor: Actor) => Promise<boolean> | boolean;
    }>;
    reservation?: (input: TInput) => { resourceId: string; amount: number } | null;
    verify?: (output: TOutput, ctx: CapabilityExecutionContext) => Promise<boolean> | boolean;
    compensate?: (input: TInput, output: TOutput | null, ctx: CapabilityExecutionContext) => Promise<void>;
  };

  /** Which: State Footprint OCC declaration (arXiv:2610.03140) and target ontology entities */
  which?: {
    version?: string;
    targetResourceTypes?: string[];
    footprint?: (input: TInput) => StateFootprintInput | { readKeys?: string[]; writeKeys?: string[] };
  };
}

/**
 * Bundled capability package for 3rd-party dynamic registration.
 */
export interface CapabilityPack {
  name: string;
  version: string;
  description: string;
  capabilities: CapabilityContract[];
  ontology?: {
    units?: UnitDefinition[];
    resourceTypes?: ResourceTypeDefinition[];
    resources?: DynamicResourceDefinition[];
  };
  sagas?: SagaDefinition[];
}

/**
 * Service Provider Interface (SPI) for 3rd-party domain providers.
 */
export interface CapabilityProvider {
  readonly providerId: string;
  readonly pack: CapabilityPack;
  onRegister?: (runtime: any) => Promise<void> | void;
  onUnregister?: (runtime: any) => Promise<void> | void;
}

/**
 * Creates a fully-typed 5W1H+Which CapabilityContract conforming to both
 * OperationContract and the State Footprint OCC runtime protocol.
 */
export function defineCapability<TInput, TOutput>(
  def: CapabilityDefinition<TInput, TOutput>
): CapabilityContract<TInput, TOutput> {
  const version = def.what.version || "1.0.0";

  const contract: CapabilityContract<TInput, TOutput> = {
    name: def.what.name,
    version,
    description: def.what.description,
    schema: def.what.inputSchema,
    preconditions: def.how.preconditions,
    reservation: def.how.reservation,
    policy: {
      whoMayRequest: {
        requiredRoles: def.who?.requiredRoles,
      },
    },
    execute: (input, ctx) => def.how.execute(input, ctx as CapabilityExecutionContext),
    verify: def.how.verify
      ? (output, ctx) => def.how.verify!(output, ctx as CapabilityExecutionContext)
      : undefined,
    compensate: def.how.compensate
      ? (input, output, ctx) => def.how.compensate!(input, output, ctx as CapabilityExecutionContext)
      : undefined,
    fiveWOneH: {
      who: def.who,
      what: {
        name: def.what.name,
        description: def.what.description,
        inputSchema: def.what.inputSchema,
        outputSchema: def.what.outputSchema,
      },
      why: def.why,
      when: def.when,
      where: def.where,
      how: {
        execute: (inp, ctx) => def.how.execute(inp, ctx as CapabilityExecutionContext),
        preconditions: def.how.preconditions,
        reservation: def.how.reservation,
        verify: def.how.verify
          ? (out, ctx) => def.how.verify!(out, ctx as CapabilityExecutionContext)
          : undefined,
        compensate: def.how.compensate
          ? (inp, out, ctx) => def.how.compensate!(inp, out, ctx as CapabilityExecutionContext)
          : undefined,
      },
      which: {
        version: def.which?.version || version,
        targetResourceTypes: def.which?.targetResourceTypes,
      },
    },
    trustLevel: def.who?.minTrustLevel,
  };

  // Attach state footprint function to contract for OCC extraction
  if (def.which?.footprint) {
    (contract as any).stateFootprint = def.which.footprint;
    (contract.fiveWOneH as any).which.footprint = def.which.footprint;
  }

  return contract;
}

/**
 * Validates and freezes a capability pack.
 */
export function defineCapabilityPack(pack: CapabilityPack): CapabilityPack {
  if (!pack || typeof pack !== "object") {
    throw new Error("CapabilityPack must be a valid object.");
  }
  if (!pack.name || typeof pack.name !== "string") {
    throw new Error("CapabilityPack must define a non-empty name.");
  }
  if (!pack.version || typeof pack.version !== "string") {
    throw new Error("CapabilityPack must define a non-empty version string.");
  }
  if (!Array.isArray(pack.capabilities)) {
    throw new Error("CapabilityPack must supply a capabilities array.");
  }

  return {
    ...pack,
    capabilities: [...pack.capabilities],
    ontology: pack.ontology
      ? {
          units: pack.ontology.units ? [...pack.ontology.units] : undefined,
          resourceTypes: pack.ontology.resourceTypes ? [...pack.ontology.resourceTypes] : undefined,
          resources: pack.ontology.resources ? [...pack.ontology.resources] : undefined,
        }
      : undefined,
    sagas: pack.sagas ? [...pack.sagas] : undefined,
  };
}
