import { z } from "zod";
import {
  Actor,
  ActorType,
  ExecutionContext,
  OperationContract,
  TrustGradient,
  CapabilityContract,
  CapabilityFilter,
  SchemaReflection,
  FiveWOneHWhich,
} from "../kernel/types";
import { BOCValidationError, UnauthorizedError } from "../kernel/errors";

export class CapabilityRegistry {
  public readonly companyId: string;
  private actions = new Map<string, CapabilityContract>();

  constructor(companyId: string) {
    this.companyId = companyId;
  }

  public registerAction(
    contract: OperationContract | CapabilityContract
  ): void {
    if (this.actions.has(contract.name)) {
      throw new Error(
        `Action "${contract.name}" is already registered in company "${this.companyId}".`
      );
    }

    const capability: CapabilityContract = {
      ...contract,
      version: contract.version || "1.0.0",
      trustLevel: (contract as any).trustLevel || "medium",
    };

    this.actions.set(contract.name, capability);
  }

  public registerCapability(capability: CapabilityContract): void {
    this.registerAction(capability);
  }

  public getAction(name: string): CapabilityContract | undefined {
    return this.actions.get(name);
  }

  public getCapability(name: string): CapabilityContract | undefined {
    return this.actions.get(name);
  }

  public listActions(): CapabilityContract[] {
    return Array.from(this.actions.values());
  }

  public listCapabilities(filter?: CapabilityFilter): CapabilityContract[] {
    let list = Array.from(this.actions.values());
    if (filter?.role) {
      list = list.filter((c) =>
        c.policy.whoMayRequest?.requiredRoles?.includes(filter.role!)
      );
    }
    if (filter?.version) {
      list = list.filter((c) => c.version === filter.version);
    }
    if (filter?.minTrustLevel) {
      const gradientRanks: Record<TrustGradient, number> = {
        low: 1,
        supervised: 2,
        medium: 3,
        high: 4,
        autonomous: 5,
      };
      const requiredRank = gradientRanks[filter.minTrustLevel];
      list = list.filter((c) => {
        const itemTrust = c.trustLevel || "low";
        return gradientRanks[itemTrust] >= requiredRank;
      });
    }
    return list;
  }

  public validateInput<T = any>(actionName: string, input: unknown): T {
    const action = this.actions.get(actionName);
    if (!action) {
      throw new Error(
        `Action "${actionName}" not found in company capability registry.`
      );
    }

    const result = action.schema.safeParse(input);
    if (!result.success) {
      const formatted = result.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      }));
      throw new BOCValidationError(
        `Input schema validation failed: ${result.error.message}`,
        {
          contractName: actionName,
          validationErrors: formatted,
        }
      );
    }
    return result.data as T;
  }

  public checkCapBAC(
    actionName: string,
    actor: Actor
  ): { allowed: boolean; reason?: string; requiresSupervision: boolean } {
    const action = this.actions.get(actionName);
    if (!action) {
      return {
        allowed: false,
        reason: `Action "${actionName}" not found.`,
        requiresSupervision: false,
      };
    }

    // Role check
    const requiredRoles = action.policy.whoMayRequest?.requiredRoles;
    if (requiredRoles && requiredRoles.length > 0) {
      const hasRole = requiredRoles.some((r) => actor.roles.includes(r));
      if (!hasRole) {
        return {
          allowed: false,
          reason: `Actor "${actor.name}" lacks required role for action "${actionName}". Required: ${requiredRoles.join(", ")}`,
          requiresSupervision: false,
        };
      }
    }

    // Trust gradient check
    const actorTrust: TrustGradient =
      (actor.metadata?.trustLevel as TrustGradient) ||
      (actor.type === "human" ? "high" : "medium");
    const requiredTrust = action.trustLevel || "low";
    const gradientRanks: Record<TrustGradient, number> = {
      low: 1,
      supervised: 2,
      medium: 3,
      high: 4,
      autonomous: 5,
    };

    if (gradientRanks[actorTrust] < gradientRanks[requiredTrust]) {
      return {
        allowed: false,
        reason: `Actor trust gradient "${actorTrust}" is below required "${requiredTrust}"`,
        requiresSupervision: true,
      };
    }

    return {
      allowed: true,
      requiresSupervision: action.trustLevel === "supervised",
    };
  }

  public reflectSchema(actionName: string): SchemaReflection | undefined {
    const action = this.actions.get(actionName);
    if (!action) return undefined;
    return {
      name: action.name,
      version: action.version,
      description: action.description,
      hasPreconditions: Boolean(action.preconditions?.length),
      hasReservation: Boolean(action.reservation),
      hasVerify: Boolean(action.verify),
      hasCompensate: Boolean(action.compensate),
      requiredRoles: action.policy.whoMayRequest?.requiredRoles ?? [],
      minTrustLevel: action.trustLevel || "low",
    };
  }
}
