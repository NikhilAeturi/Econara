import crypto from "node:crypto";
import { z } from "zod";
import {
  BYOCModuleDefinition,
  BYOCModuleInput,
  BYOCModuleInputSchema,
  BYOCModuleCategory,
  BYOCModuleStatus,
} from "./types";
import { executeSandboxedHandler, validateSourceSyntax, BYOCSandboxError } from "./sandbox";
import { defineCapability, CapabilityExecutionContext } from "../kernel/capability-sdk";
import { Actor, ActorType, CapabilityContract, OperationRecord, TrustGradient } from "../kernel/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { BYOC_DOMAIN_TEMPLATES } from "./templates";

export class BYOCRegistry {
  public readonly companyId: string;
  private readonly modules = new Map<string, BYOCModuleDefinition>();
  private readonly actionToModuleMap = new Map<string, string>(); // actionName -> moduleId

  constructor(public readonly runtime: ManagedCompanyRuntime) {
    this.companyId = runtime.companyId;
  }

  /**
   * Initializes pre-built domain templates into the registry if requested.
   */
  public async seedDefaultTemplates(): Promise<void> {
    for (const template of BYOC_DOMAIN_TEMPLATES) {
      if (!this.modules.has(template.id)) {
        await this.registerModule({
          ...template,
        }, template.id);
      }
    }
  }

  /**
   * Registers a Bring-Your-Own-Code (BYOC) module, compiles its source code,
   * extracts 5W1H+Which capability metadata, anchors it to the cryptographic ledger,
   * and mounts it into the 10-state FSM capability registry.
   */
  public async registerModule(
    input: BYOCModuleInput,
    overrideId?: string
  ): Promise<BYOCModuleDefinition> {
    const validated = BYOCModuleInputSchema.parse(input);

    // 1. Syntax check
    const syntax = validateSourceSyntax(validated.sourceCode);
    if (!syntax.valid) {
      throw new BYOCSandboxError(
        `Syntax validation failed: ${syntax.error}`,
        "ERR_BYOC_SYNTAX",
        { error: syntax.error }
      );
    }

    if (validated.compensationCode) {
      const compSyntax = validateSourceSyntax(validated.compensationCode);
      if (!compSyntax.valid) {
        throw new BYOCSandboxError(
          `Compensation syntax validation failed: ${compSyntax.error}`,
          "ERR_BYOC_SYNTAX",
          { error: compSyntax.error }
        );
      }
    }

    // 2. Canonical SHA-256 Code Hash
    const codeHash = crypto
      .createHash("sha256")
      .update(validated.sourceCode.trim())
      .digest("hex");

    const moduleId =
      overrideId ||
      `mod_${validated.name.toLowerCase().replace(/[^a-z0-9]/g, "_")}_${crypto.randomUUID().slice(0, 8)}`;

    const actionName =
      validated.actionName ||
      validated.name.toLowerCase().replace(/[^a-z0-9_]/g, "_");

    // 3. Register Dynamic Ontology definitions if included in package
    if (validated.dynamicOntology) {
      if (validated.dynamicOntology.units) {
        for (const u of validated.dynamicOntology.units) {
          if (!this.runtime.ontology.getUnit(u.symbol)) {
            this.runtime.ontology.registerUnit(u);
          }
        }
      }
      if (validated.dynamicOntology.resourceTypes) {
        for (const rt of validated.dynamicOntology.resourceTypes) {
          if (!this.runtime.ontology.getResourceType(rt.type)) {
            this.runtime.ontology.registerResourceType(rt);
          }
        }
      }
      if (validated.dynamicOntology.resources) {
        for (const resDef of validated.dynamicOntology.resources) {
          if (!this.runtime.ontology.getResource(resDef.id)) {
            this.runtime.registerDynamicResource(resDef);
          }
        }
      }
    }

    // 4. Construct 5W1H+Which Capability
    const timeoutMs = validated.timeoutMs || 3000;
    const capabilityDef = defineCapability({
      who: {
        requiredRoles: validated.requiredRoles,
        allowedActorTypes: validated.allowedActorTypes as ActorType[] | undefined,
        minTrustLevel: validated.minTrustLevel as TrustGradient,
      },
      what: {
        name: actionName,
        version: validated.version || "1.0.0",
        description: validated.description,
        inputSchema: z.any(),
      },
      when: {
        timeoutMs,
      },
      where: {
        companyId: this.companyId,
        environment: "internal",
      },
      how: {
        execute: async (inp: any, ctx: CapabilityExecutionContext) => {
          // Check if module is currently disabled
          const currentMod = this.modules.get(moduleId);
          if (currentMod && currentMod.status === "disabled") {
            throw new BYOCSandboxError(
              `BYOC Module "${moduleId}" (${currentMod.name}) is currently disabled.`,
              "ERR_BYOC_DISABLED"
            );
          }
          return executeSandboxedHandler(validated.sourceCode, inp, ctx, timeoutMs);
        },
        reservation: validated.reservationRule
          ? (inp: any) => {
              const rule = validated.reservationRule!;
              let amount = 0;
              if (rule.amount !== undefined) {
                amount = rule.amount;
              } else if (rule.amountField && inp && typeof inp === "object") {
                amount = Number(inp[rule.amountField]) || 0;
              }
              if (amount <= 0) return null;
              return {
                resourceId: rule.resourceId,
                amount,
              };
            }
          : undefined,
        compensate: validated.compensationCode
          ? async (inp: any, out: any, ctx: CapabilityExecutionContext) => {
              await executeSandboxedHandler(
                validated.compensationCode!,
                { input: inp, output: out },
                ctx,
                timeoutMs
              );
            }
          : undefined,
      },
      which: {
        footprint: (inp: any) => {
          if (validated.footprintKeys) {
            return {
              readKeys: validated.footprintKeys.readKeys || [],
              writeKeys: validated.footprintKeys.writeKeys || [],
            };
          }
          return { readKeys: [`byoc/module/${moduleId}/read`], writeKeys: [`byoc/module/${moduleId}/write`] };
        },
      },
    });

    // 5. Mount Capability in Runtime
    // If an action with this name already exists in runtime, unseat or overwrite safely
    this.runtime.registerAction(capabilityDef);

    const now = new Date().toISOString();
    const moduleDef: BYOCModuleDefinition = {
      id: moduleId,
      name: validated.name,
      version: validated.version || "1.0.0",
      category: validated.category,
      description: validated.description,
      author: validated.author,
      sourceCode: validated.sourceCode,
      codeHash,
      status: "active",
      actionName,
      requiredRoles: validated.requiredRoles || [],
      allowedActorTypes: validated.allowedActorTypes,
      minTrustLevel: validated.minTrustLevel || "medium",
      timeoutMs,
      inputSchemaJson: validated.inputSchemaJson,
      footprintKeys: validated.footprintKeys,
      reservationRule: validated.reservationRule,
      compensationCode: validated.compensationCode,
      dynamicOntology: validated.dynamicOntology,
      capabilities: [capabilityDef],
      createdAt: now,
      updatedAt: now,
    };

    // 6. Cryptographic Ledger Block
    this.runtime.ledger.append("BYOC_MODULE_REGISTERED", {
      moduleId,
      name: moduleDef.name,
      category: moduleDef.category,
      version: moduleDef.version,
      actionName,
      codeHash,
      author: moduleDef.author,
      requiredRoles: moduleDef.requiredRoles,
      minTrustLevel: moduleDef.minTrustLevel,
      timestamp: now,
    });

    this.modules.set(moduleId, moduleDef);
    this.actionToModuleMap.set(actionName, moduleId);

    return moduleDef;
  }

  public getModule(id: string): BYOCModuleDefinition | undefined {
    return this.modules.get(id);
  }

  public getModuleByAction(actionName: string): BYOCModuleDefinition | undefined {
    const modId = this.actionToModuleMap.get(actionName);
    return modId ? this.modules.get(modId) : undefined;
  }

  public listModules(category?: BYOCModuleCategory): BYOCModuleDefinition[] {
    const all = Array.from(this.modules.values());
    if (category) {
      return all.filter((m) => m.category === category);
    }
    return all;
  }

  public toggleModuleStatus(id: string, status: BYOCModuleStatus): BYOCModuleDefinition {
    const mod = this.modules.get(id);
    if (!mod) {
      throw new BYOCSandboxError(`BYOC Module "${id}" not found`, "ERR_BYOC_NOT_FOUND");
    }

    mod.status = status;
    mod.updatedAt = new Date().toISOString();

    this.runtime.ledger.append("BYOC_MODULE_STATUS_CHANGED", {
      moduleId: id,
      name: mod.name,
      status,
      timestamp: mod.updatedAt,
    });

    return mod;
  }

  public async executeModuleAction(
    moduleId: string,
    actionName: string,
    actor: Actor,
    input: unknown
  ): Promise<OperationRecord> {
    const mod = this.modules.get(moduleId);
    if (!mod) {
      throw new BYOCSandboxError(`BYOC Module "${moduleId}" not found`, "ERR_BYOC_NOT_FOUND");
    }
    if (mod.status === "disabled") {
      throw new BYOCSandboxError(`BYOC Module "${moduleId}" is disabled`, "ERR_BYOC_DISABLED");
    }

    return this.runtime.requestOperation({
      actionName,
      actor,
      input,
      idempotencyKey: `byoc-${crypto.randomUUID()}`,
    });
  }
}
