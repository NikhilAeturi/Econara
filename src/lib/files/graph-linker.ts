import { randomUUID } from "node:crypto";
import type { BYOCRegistry } from "../byoc/byoc-registry";
import type { ContractCommitmentEngine } from "../contracts/contract-commitment-engine";
import type { CryptographicLedger } from "../crypto/ledger";
import { omitRestrictedAuditDetails } from "../crypto/ledger-redactions";
import type { OperationRecord } from "../kernel/types";
import type { ValueflowsManager } from "../network/valueflows";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import type { CapabilityRegistry } from "../runtime/capability-registry";
import type { DynamicOntologyEngine } from "../runtime/ontology";
import type { WorldModel } from "../runtime/world-model";
import type { DeploymentRegistry } from "./deployments";
import {
  FileConflictError,
  FileNotFoundError,
  FileTenantIsolationError,
  FileValidationError,
} from "./errors";
import {
  COMPANY_ID_PATTERN,
  EnterpriseGraphLink,
  EnterpriseGraphLinkSchema,
  GraphRelationType,
  GraphTargetType,
} from "./types";

export interface EnterpriseGraphResolvers {
  ontology?: DynamicOntologyEngine;
  worldModel?: WorldModel;
  capabilities?: CapabilityRegistry;
  byoc?: BYOCRegistry;
  deployments?: DeploymentRegistry;
  contracts?: ContractCommitmentEngine;
  valueflows?: ValueflowsManager;
  ledger?: CryptographicLedger;
  operations?: {
    getOperation(id: string): OperationRecord | undefined;
    listOperations?(): OperationRecord[];
  };
  knowledgeNodeLookup?: (nodeId: string) => unknown | undefined;
}

export interface AttachGraphLinkInput {
  id?: string;
  companyId?: string;
  fileId: string;
  targetType: GraphTargetType;
  targetId: string;
  relation: GraphRelationType;
  metadata?: Record<string, unknown>;
  createdByActorId: string;
}

export interface ResolvedGraphTarget {
  exists: boolean;
  targetType: GraphTargetType;
  targetId: string;
  label?: string;
  status?: string;
  entity?: unknown;
}

function cloneFrozen<T>(value: T): T {
  return Object.freeze(JSON.parse(JSON.stringify(value)));
}

/**
 * Enterprise Knowledge Graph Linker.
 *
 * Connects authorized files via typed bi-directional `EnterpriseGraphLink` edges to
 * live Econara engines (DynamicOntologyEngine, WorldModel, CapabilityRegistry, BYOCRegistry,
 * DeploymentRegistry, ContractCommitmentEngine, ValueflowsManager, CryptographicLedger, and
 * OperationRecords) with zero mock fallbacks.
 */
export class EnterpriseGraphLinker {
  public readonly companyId: string;
  private readonly resolvers: EnterpriseGraphResolvers;
  private readonly links = new Map<string, EnterpriseGraphLink>();

  constructor(companyId: string, resolvers: EnterpriseGraphResolvers = {}) {
    if (!companyId || !COMPANY_ID_PATTERN.test(companyId)) {
      throw new FileValidationError("Invalid companyId for EnterpriseGraphLinker", {
        companyId,
      });
    }
    this.companyId = companyId;
    this.resolvers = resolvers;
  }

  public static fromRuntime(
    runtime: ManagedCompanyRuntime,
    deployments?: DeploymentRegistry,
    extra?: {
      valueflows?: ValueflowsManager;
      knowledgeNodeLookup?: (nodeId: string) => unknown | undefined;
    }
  ): EnterpriseGraphLinker {
    return new EnterpriseGraphLinker(runtime.companyId, {
      ontology: runtime.ontology,
      worldModel: runtime.worldModel,
      capabilities: runtime.capabilities,
      byoc: runtime.byoc,
      deployments,
      contracts: runtime.contracts,
      valueflows: extra?.valueflows,
      ledger: runtime.ledger,
      operations: runtime,
      knowledgeNodeLookup: extra?.knowledgeNodeLookup,
    });
  }

  public resolveTarget(
    targetType: GraphTargetType,
    targetId: string
  ): ResolvedGraphTarget {
    if (!targetId || typeof targetId !== "string" || !targetId.trim()) {
      return { exists: false, targetType, targetId };
    }

    switch (targetType) {
      case "ontology_unit": {
        const unit = this.resolvers.ontology?.getUnit(targetId);
        if (!unit) return { exists: false, targetType, targetId };
        return {
          exists: true,
          targetType,
          targetId,
          label: `${unit.symbol} (${unit.name})`,
          status: unit.dimension,
          entity: unit,
        };
      }

      case "ontology_resource_type": {
        const rt = this.resolvers.ontology?.getResourceType(targetId);
        if (!rt) return { exists: false, targetType, targetId };
        return {
          exists: true,
          targetType,
          targetId,
          label: rt.name,
          status: rt.defaultUnit,
          entity: rt,
        };
      }

      case "ontology_resource": {
        const res =
          this.resolvers.ontology?.getResource(targetId) ??
          this.resolvers.worldModel?.getResource(targetId);
        if (!res) return { exists: false, targetType, targetId };
        return {
          exists: true,
          targetType,
          targetId,
          label: res.name,
          status: `${res.availableCapacity}/${res.totalCapacity} ${res.unit}`,
          entity: res,
        };
      }

      case "capability": {
        const cap = this.resolvers.capabilities?.getCapability(targetId);
        if (!cap) return { exists: false, targetType, targetId };
        return {
          exists: true,
          targetType,
          targetId,
          label: cap.name,
          status: cap.version,
          entity: {
            name: cap.name,
            version: cap.version,
            description: cap.description,
            trustLevel: cap.trustLevel,
          },
        };
      }

      case "byoc_module": {
        const mod =
          this.resolvers.byoc?.getModule(targetId) ??
          this.resolvers.byoc?.getModuleByAction(targetId);
        if (!mod) return { exists: false, targetType, targetId };
        return {
          exists: true,
          targetType,
          targetId,
          label: mod.name,
          status: mod.status,
          entity: {
            id: mod.id,
            name: mod.name,
            version: mod.version,
            category: mod.category,
            actionName: mod.actionName,
            codeHash: mod.codeHash,
            status: mod.status,
          },
        };
      }

      case "deployment": {
        const dep = this.resolvers.deployments?.getDeployment(targetId);
        if (!dep) return { exists: false, targetType, targetId };
        return {
          exists: true,
          targetType,
          targetId,
          label: `${dep.name} (${dep.targetEnv})`,
          status: dep.status,
          entity: dep,
        };
      }

      case "commitment": {
        const contract = this.resolvers.contracts?.getContract(targetId);
        if (contract) {
          return {
            exists: true,
            targetType,
            targetId,
            label: `Contract ${contract.id}`,
            status: contract.state,
            entity: contract,
          };
        }

        const contracts = this.resolvers.contracts?.listContracts() ?? [];
        for (const c of contracts) {
          const embedded = c.commitments.find((cm) => cm.id === targetId);
          if (embedded) {
            return {
              exists: true,
              targetType,
              targetId,
              label: embedded.resourceSpecification,
              status: embedded.status,
              entity: embedded,
            };
          }
        }

        const vfCommitment = this.resolvers.valueflows?.getCommitment(targetId);
        if (vfCommitment) {
          return {
            exists: true,
            targetType,
            targetId,
            label: vfCommitment.resourceSpecification,
            status: vfCommitment.status,
            entity: vfCommitment,
          };
        }

        return { exists: false, targetType, targetId };
      }

      case "operation": {
        const op = this.resolvers.operations?.getOperation(targetId);
        if (!op) return { exists: false, targetType, targetId };
        return {
          exists: true,
          targetType,
          targetId,
          label: op.actionName,
          status: op.state,
          entity: op,
        };
      }

      case "ledger_entry": {
        if (!this.resolvers.ledger) {
          return { exists: false, targetType, targetId };
        }
        let entry;
        if (/^(?:0|[1-9]\d{0,15})$/.test(targetId)) {
          const seq = Number(targetId);
          if (Number.isSafeInteger(seq)) {
            entry = this.resolvers.ledger.getEntry(seq);
          }
        }
        if (!entry) {
          entry = this.resolvers.ledger
            .getEntries()
            .find((e) => e.hash === targetId);
        }
        if (!entry) return { exists: false, targetType, targetId };
        return {
          exists: true,
          targetType,
          targetId,
          label: `${entry.type} (#${entry.sequence})`,
          status: entry.hash.slice(0, 12),
          entity: omitRestrictedAuditDetails(entry),
        };
      }

      case "knowledge_node": {
        const lookupResult = this.resolvers.knowledgeNodeLookup?.(targetId);
        const node =
          lookupResult !== undefined
            ? lookupResult
            : this.resolvers.worldModel?.getState(targetId) ??
              this.resolvers.worldModel?.getState(`knowledge/${targetId}`);
        if (!node) {
          return { exists: false, targetType, targetId };
        }
        const label =
          typeof node === "object" &&
          node !== null &&
          "title" in node &&
          typeof (node as any).title === "string"
            ? (node as any).title
            : typeof node === "object" &&
              node !== null &&
              "name" in node &&
              typeof (node as any).name === "string"
            ? (node as any).name
            : targetId;
        return {
          exists: true,
          targetType,
          targetId,
          label,
          entity: node,
        };
      }

      default:
        return { exists: false, targetType, targetId };
    }
  }

  public attachLink(
    input: AttachGraphLinkInput,
    options: { verifyTarget?: boolean } = {}
  ): EnterpriseGraphLink {
    if (input.companyId !== undefined && input.companyId !== this.companyId) {
      throw new FileTenantIsolationError(
        `Graph link companyId "${input.companyId}" does not match linker tenant "${this.companyId}"`,
        { expectedCompanyId: this.companyId, actualCompanyId: input.companyId }
      );
    }

    const now = new Date().toISOString();
    const id = input.id || `link_${randomUUID().slice(0, 12)}`;

    if (this.links.has(id)) {
      throw new FileConflictError(
        `EnterpriseGraphLink with id "${id}" already exists`,
        { fileId: input.fileId, details: { linkId: id } }
      );
    }

    const candidate: EnterpriseGraphLink = {
      id,
      companyId: this.companyId,
      fileId: input.fileId,
      targetType: input.targetType,
      targetId: input.targetId,
      relation: input.relation,
      metadata: input.metadata ? JSON.parse(JSON.stringify(input.metadata)) : undefined,
      createdByActorId: input.createdByActorId,
      createdAt: now,
    };

    const parsed = EnterpriseGraphLinkSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid EnterpriseGraphLink: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }

    for (const existing of this.links.values()) {
      if (
        existing.fileId === parsed.data.fileId &&
        existing.targetType === parsed.data.targetType &&
        existing.targetId === parsed.data.targetId &&
        existing.relation === parsed.data.relation
      ) {
        throw new FileConflictError(
          `Duplicate EnterpriseGraphLink edge (${parsed.data.fileId} -[${parsed.data.relation}]-> ${parsed.data.targetType}:${parsed.data.targetId})`,
          { fileId: parsed.data.fileId }
        );
      }
    }

    if (options.verifyTarget !== false) {
      const resolved = this.resolveTarget(parsed.data.targetType, parsed.data.targetId);
      if (!resolved.exists) {
        throw new FileNotFoundError(
          `Graph link target ${parsed.data.targetType}:"${parsed.data.targetId}" does not exist in company "${this.companyId}"`,
          {
            companyId: this.companyId,
            targetType: parsed.data.targetType,
            targetId: parsed.data.targetId,
          }
        );
      }
    }

    const frozen = cloneFrozen(parsed.data);
    this.links.set(id, frozen);
    return cloneFrozen(frozen);
  }

  public detachLink(linkId: string): boolean {
    return this.links.delete(linkId);
  }

  public getLinksForFile(fileId: string): EnterpriseGraphLink[] {
    return Array.from(this.links.values())
      .filter((l) => l.fileId === fileId)
      .map((l) => cloneFrozen(l));
  }

  public getFilesForTarget(
    targetType: GraphTargetType,
    targetId: string
  ): EnterpriseGraphLink[] {
    return Array.from(this.links.values())
      .filter((l) => l.targetType === targetType && l.targetId === targetId)
      .map((l) => cloneFrozen(l));
  }

  public resolveLinksForFile(
    fileId: string
  ): Array<{ link: EnterpriseGraphLink; resolved: ResolvedGraphTarget }> {
    return this.getLinksForFile(fileId).map((link) => ({
      link,
      resolved: this.resolveTarget(link.targetType, link.targetId),
    }));
  }
}
