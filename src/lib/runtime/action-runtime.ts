import { PersonalWorkplaces } from "../core/workplaces";
import { ResourceOperations } from "../core/resource-operations";
import { ResourceWorkflow } from "../core/resource-workflow";
import { ScopedAppPlatform } from "../apps/platform";
import { InboxAcknowledgments } from "../core/inbox-acknowledgments";
import { InboxDeadlines } from "../core/inbox-deadlines";
import { TeamHandoffStore } from "../core/team-handoffs";
import { RestrictedAuditRetention } from "../core/retention";
import { omitRestrictedAuditDetails } from "../crypto/ledger-redactions";
import { loadOrCreateLedgerKey } from "../crypto/ledger-key";
import { ActorCredentialRegistry } from "../core/credentials";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import {
  Actor,
  Resource,
  ResourceReservation,
  OperationContract,
  OperationRecord,
  OperationState,
  EvidenceRecord,
  ExecutionContext,
  StateFootprintDelta,
} from "../kernel/types";
import {
  InvalidStateTransitionError,
  IdempotencyConflictError,
  BOCValidationError,
  InvariantViolationError,
  FootprintConflictError,
} from "../kernel/errors";
import { CryptographicLedger, LedgerEntry } from "../crypto/ledger";
import { hashCanonical } from "../crypto/hasher";
import { generateKeyPair, signPayload, KeyPair } from "../crypto/keys";
import { RuntimeEventBus, RuntimeEvent } from "./events";
import { CapabilityRegistry } from "./capability-registry";
import { GovernanceEngine } from "./governance";
import { WorldModel } from "./world-model";
import {
  StateFootprintTracker,
  StateFootprintInput,
  assertFootprintDisjoint,
  extractKeys,
} from "./state-footprint";
import { DynamicOntologyEngine } from "./ontology";
import { DynamicResourceDefinition } from "../kernel/ontology-types";
import {
  CapabilityPack,
  CapabilityProvider,
  CapabilityExecutionContext,
} from "../kernel/capability-sdk";
import { BYOCRegistry } from "../byoc/byoc-registry";
import { IStorageAdapter, RehydrationResult, FileWALStorageAdapter } from "./storage";
import { RehydrationEngine, ExtendedRehydrationResult } from "./rehydration";
import { IdentityAuthorityEngine } from "../identity/identity-authority-engine";
import { FileIdentityStorageAdapter } from "../identity/file-identity-storage-adapter";
import { CompanyProfileEngine } from "../profile/profile-engine";
import { DoubleEntryFinancialEngine } from "../financial/double-entry-engine";
import { ContractCommitmentEngine } from "../contracts/contract-commitment-engine";
import { SagaLog } from "../sagas/log";
import { WorkflowOrchestrationEngine } from "../workflows/workflow-engine";
import { NotificationSubstrate } from "../notifications/notification-engine";
import { AuditComplianceSubstrate } from "../compliance/compliance-engine";
import { AnalyticsMetricsEngine } from "../analytics/vital-signs-engine";
import { HierarchyEngine } from "../hierarchy/hierarchy-engine";
import {
  CreateWorkspaceInput,
  Workspace,
  CreateProjectInput,
  Project,
  ProjectChannelConfig,
  AllocateQuotaParams,
  ScopedResourceAllocation,
  ReclaimQuotaParams,
  HierarchyScope,
  BindRoleParams,
  ScopedRoleBinding,
} from "../hierarchy/types";
import type { ValueflowsManager } from "../network/valueflows";
import type { OCCAlertEngine } from "../multiplayer/occ-alerter";
import { DeploymentRegistry } from "../files/deployments";
import { EnterpriseGraphLinker } from "../files/graph-linker";
import { UnifiedFileService } from "../files/file-service";
import { LocalManagedCASProvider } from "../files/providers/local-cas-provider";
import { IsomorphicGitRepoProvider } from "../files/providers/git-repo-provider";
import { ExternalSourceConnectorRegistry } from "../files/providers/external-sources";
import { registerFileCapabilities } from "../files/capabilities";
import { resolveFilesDataDir } from "../files/store";

const VALID_TRANSITIONS: Record<OperationState, OperationState[]> = {
  proposed: ["authorized", "pending_approval", "rejected"],
  pending_approval: ["authorized", "rejected"],
  authorized: ["reserved", "executing", "rejected"],
  reserved: ["executing", "failed", "compensated"],
  executing: ["externally_confirmed", "verified", "failed", "compensated"],
  externally_confirmed: ["verified", "failed", "compensated"],
  verified: [],
  rejected: [],
  failed: ["compensated"],
  compensated: [],
};

export interface ManagedCompanyRuntimeOptions {
  companyName?: string;
  functionalCurrency?: string;
  storage?: IStorageAdapter;
  storageDir?: string;
  filesDataDir?: string;
  valueflows?: ValueflowsManager;
  occAlerts?: OCCAlertEngine;
  eventBus?: RuntimeEventBus;
  keyPair?: KeyPair;
}

export class ManagedCompanyRuntime {
  public readonly companyId: string;
  public readonly profile: CompanyProfileEngine;
  public readonly capabilities: CapabilityRegistry;
  public readonly governance: GovernanceEngine;
  public readonly identity: IdentityAuthorityEngine;
  public readonly financial: DoubleEntryFinancialEngine;
  public readonly contracts: ContractCommitmentEngine;
  public readonly workflows: WorkflowOrchestrationEngine;
  public readonly notifications: NotificationSubstrate;
  public readonly compliance: AuditComplianceSubstrate;
  public readonly analytics: AnalyticsMetricsEngine;
  public readonly byoc: BYOCRegistry;
  public readonly hierarchy: HierarchyEngine;
  public readonly worldModel: WorldModel;
  public readonly ontology: DynamicOntologyEngine;
  public readonly footprintTracker: StateFootprintTracker;
  public readonly ledger: CryptographicLedger;
  public readonly eventBus: RuntimeEventBus;
  private signingKey?: KeyPair;
  private readonly storageDirectory?: string;
  public readonly workplaces: PersonalWorkplaces;
  public readonly resourceOperations: ResourceOperations;
  public readonly resourceWorkflow: ResourceWorkflow;
  public readonly appPlatform: ScopedAppPlatform;
  public readonly inboxAcknowledgments: InboxAcknowledgments;
  public readonly inboxDeadlines: InboxDeadlines;
  public readonly teamHandoffs: TeamHandoffStore;
  public readonly retention: RestrictedAuditRetention;

  public get keyPair(): KeyPair {
    return this.signingKey ??= this.storageDirectory ? loadOrCreateLedgerKey(this.storageDirectory) : generateKeyPair();
  }
  public readonly actorCredentials: ActorCredentialRegistry;
  public readonly deployments: DeploymentRegistry;
  public readonly graphLinker: EnterpriseGraphLinker;
  public readonly files: UnifiedFileService;
  private fileCapabilitiesEnabled = false;
  private storage?: IStorageAdapter;

  private operations = new Map<string, OperationRecord>();
  private idempotencyIndex = new Map<string, string>(); // idempotencyKey -> operationId
  private inFlightTickets = new Map<string, Promise<OperationRecord>>(); // Concurrency lock
  private inFlightFootprints = new Map<
    string,
    { footprint: StateFootprintInput; operationId: string }
  >();

  constructor(companyId: string, options: ManagedCompanyRuntimeOptions = {}) {
    this.companyId = companyId;
    this.eventBus = options.eventBus || new RuntimeEventBus();
    this.signingKey = options.keyPair;
    this.storageDirectory = options.storageDir;
    this.workplaces = new PersonalWorkplaces(options.storageDir);
    this.footprintTracker = new StateFootprintTracker();
    this.worldModel = new WorldModel(companyId, this.footprintTracker, this.eventBus);
    this.ontology = new DynamicOntologyEngine(companyId);
    this.capabilities = new CapabilityRegistry(companyId);
    this.governance = new GovernanceEngine(companyId, this.eventBus);

    if (options.storage) {
      this.storage = options.storage;
    } else if (options.storageDir) {
      this.storage = new FileWALStorageAdapter({
        storageDir: options.storageDir,
      });
    }

    this.ledger = new CryptographicLedger({
      genesisPayload: {
        companyId,
        message: "Econara Managed Company Runtime Ledger Genesis",
      },
      storage: this.storage,
      trustedRedactionSigner: () => this.keyPair.publicKey,
    });

    this.actorCredentials = new ActorCredentialRegistry(companyId, this.ledger, (actorId, at) => {
      this.identity.applyOffboarding(actorId, at);
      this.hierarchy.applyOffboarding(actorId);
    });

    // Intercept ledger appends to emit typed ledger_block events
    const origAppend = this.ledger.append.bind(this.ledger);
    this.ledger.append = (type: string, payload: Record<string, unknown>) => {
      const entry = origAppend(type, payload);
      this.emitLedgerBlock(entry);
      return entry;
    };

    const origAppendDurable = this.ledger.appendDurable.bind(this.ledger);
    this.ledger.appendDurable = async (type, payload, timestamp) => {
      const entry = await origAppendDurable(type, payload, timestamp);
      this.emitLedgerBlock(entry);
      return entry;
    };

    this.identity = new IdentityAuthorityEngine(
      companyId,
      this.ledger,
      this.eventBus,
      options.storageDir
        ? new FileIdentityStorageAdapter({ storageDir: options.storageDir })
        : undefined
    );
    this.profile = new CompanyProfileEngine(
      companyId,
      { legalName: options.companyName || companyId, operatingCurrencies: {
        functionalCurrency: options.functionalCurrency ?? "USD", acceptedSettlementCurrencies: [options.functionalCurrency ?? "USD"],
      } },
      this.ledger,
      this.eventBus
    );
    this.financial = new DoubleEntryFinancialEngine(
      companyId, this.worldModel, this.ledger, this.footprintTracker, this.eventBus, undefined, options.functionalCurrency
    );
    this.contracts = new ContractCommitmentEngine(
      companyId,
      this.worldModel,
      this.financial,
      undefined,
      this.ledger,
      this.eventBus,
      this.footprintTracker,
      () => this.hierarchy
    );
    this.workflows = new WorkflowOrchestrationEngine(
      companyId,
      this,
      this.footprintTracker,
      new SagaLog(this.ledger),
      this.ledger,
      this.eventBus
    );
    this.notifications = new NotificationSubstrate(
      companyId,
      this.identity,
      this.ledger,
      this.eventBus
    );
    this.compliance = new AuditComplianceSubstrate(
      companyId,
      this.ledger,
      this.footprintTracker,
      this.eventBus,
      this
    );
    this.analytics = new AnalyticsMetricsEngine(
      companyId,
      this.eventBus,
      this
    );
    this.byoc = new BYOCRegistry(this);
    this.hierarchy = new HierarchyEngine(companyId, {
      worldModel: this.worldModel,
      ledger: this.ledger,
      eventBus: this.eventBus,
      identity: this.identity,
      footprintTracker: this.footprintTracker,
    });

    this.resourceOperations = new ResourceOperations(this.hierarchy, this.ledger, () => this.keyPair);
    this.resourceWorkflow = new ResourceWorkflow(this);
    this.appPlatform = new ScopedAppPlatform(companyId, this.ledger);
    this.inboxAcknowledgments = new InboxAcknowledgments(companyId, this.ledger);
    this.inboxDeadlines = new InboxDeadlines(this);
    this.teamHandoffs = new TeamHandoffStore(this);
    this.retention = new RestrictedAuditRetention(this);

    this.deployments = new DeploymentRegistry(companyId, {
      ledger: this.ledger,
      eventBus: this.eventBus,
    });
    this.graphLinker = EnterpriseGraphLinker.fromRuntime(this, this.deployments, {
      valueflows: options.valueflows,
    });

    const hasExplicitFilesEnv = Boolean(
      process.env.ECONARA_FILES_DATA_DIR?.trim() ||
        process.env.ECONARA_DATA_DIR?.trim() ||
        process.env.ECONARA_STORAGE_DIR?.trim() ||
        process.env.ECONARA_RUNTIME_STORAGE_DIR?.trim() ||
        process.env.ECONARA_FILES_DIR?.trim()
    );
    const effectiveFilesDir =
      options.filesDataDir ??
      (process.env.ECONARA_FILES_DATA_DIR?.trim()
        ? resolveFilesDataDir()
        : options.storageDir
        ? path.join(options.storageDir, "files")
        : hasExplicitFilesEnv
        ? resolveFilesDataDir()
        : undefined);

    const casProvider = new LocalManagedCASProvider(
      effectiveFilesDir ? { baseDir: effectiveFilesDir } : undefined
    );
    const gitProvider = new IsomorphicGitRepoProvider(
      effectiveFilesDir ? { baseDir: effectiveFilesDir } : undefined
    );
    const sourceRegistry = new ExternalSourceConnectorRegistry({
      casProvider,
      gitProvider,
    });

    this.files = new UnifiedFileService({
      companyId,
      storageDir: effectiveFilesDir,
      casProvider,
      gitProvider,
      sourceRegistry,
      graphLinker: this.graphLinker,
      deploymentRegistry: this.deployments,
      ledger: this.ledger,
      eventBus: this.eventBus,
      scopedEventBus: this.hierarchy.scopedEventBus,
      footprintTracker: this.footprintTracker,
      occAlerts: options.occAlerts,
      identity: this.identity,
      hierarchy: this.hierarchy,
      compliance: this.compliance,
      requireAuth: true,
    });
  }

  public enableFileCapabilities(): void {
    if (this.fileCapabilitiesEnabled) return;
    registerFileCapabilities(this);
    this.fileCapabilitiesEnabled = true;
  }

  private emitLedgerBlock(entry: LedgerEntry): void {
    const signature = signPayload(entry.hash, this.keyPair.privateKey);
    this.eventBus.emitLedgerBlock({
      companyId: this.companyId,
      block: omitRestrictedAuditDetails(entry),
      sequence: entry.sequence,
      hash: entry.hash,
      previousHash: entry.previousHash,
      payloadType: entry.type,
      signature,
      signerPublicKey: this.keyPair.publicKey,
      timestamp: entry.timestamp,
    });
  }

  public on<T extends RuntimeEvent = RuntimeEvent>(
    eventType: T["type"] | "*",
    listener: (event: T) => void
  ): this {
    this.eventBus.on(eventType, listener as (...args: any[]) => void);
    return this;
  }

  public off<T extends RuntimeEvent = RuntimeEvent>(
    eventType: T["type"] | "*",
    listener: (event: T) => void
  ): this {
    this.eventBus.off(eventType, listener as (...args: any[]) => void);
    return this;
  }

  public getStorage(): IStorageAdapter | undefined {
    return this.storage;
  }

  public setStorage(storage: IStorageAdapter): void {
    this.storage = storage;
    this.ledger.setStorage(storage);
  }

  public async rehydrateFromStorage(options?: { recoverWorkflows: boolean }): Promise<ExtendedRehydrationResult> {
    if (!this.storage) {
      throw new Error(
        "Cannot rehydrate: no storage adapter configured on ManagedCompanyRuntime."
      );
    }
    const result = await RehydrationEngine.rehydrate(this, this.storage);
    await this.retention.enforceExpiry();
    if (options?.recoverWorkflows !== false) await this.resourceWorkflow.recoverAfterRestart();
    return result;
  }

  public async close(): Promise<void> {
    this.retention.stop();
    try {
      await this.inboxDeadlines.stop();
      await this.resourceWorkflow.drain();
      await this.files.close();
    } finally {
      this.workplaces.close();
      await this.ledger.close();
    }
  }

  // ── Resource Delegation to World Model ──
  public registerResource(
    resource: Omit<Resource, "companyId" | "reservedCapacity" | "updatedAt"> & {
      companyId?: string;
      reservedCapacity?: number;
      updatedAt?: string;
    }
  ): Resource {
    const res = this.worldModel.registerResource(resource);
    this.ledger.append("RESOURCE_REGISTERED", { resource: res });
    return res;
  }

  public getResource(id: string): Resource | undefined {
    return this.worldModel.getResource(id);
  }

  public listResources(): Resource[] {
    return this.worldModel.listResources();
  }

  public reserveResource(
    resourceId: string,
    amount: number,
    operationId: string,
    reservationId?: string
  ): ResourceReservation {
    const resv = this.worldModel.reserve(resourceId, amount, operationId, reservationId);
    this.ledger.append("RESOURCE_RESERVED", {
      operationId,
      reservationId: resv.id,
      resourceId,
      amount,
    });
    return resv;
  }

  public registerDynamicResource(def: DynamicResourceDefinition): Resource {
    const res = this.ontology.registerResource(def);
    if (!this.worldModel.getResource(res.id)) {
      this.worldModel.registerResource(res);
    }
    this.ledger.append("DYNAMIC_RESOURCE_REGISTERED", {
      definition: def,
      resource: res,
    });
    return res;
  }

  public async registerCapabilityPack(
    packOrProvider: CapabilityPack | CapabilityProvider
  ): Promise<void> {
    const pack = "pack" in packOrProvider ? packOrProvider.pack : packOrProvider;

    // 1. Dynamic Ontology Registration
    if (pack.ontology) {
      if (pack.ontology.units) {
        for (const u of pack.ontology.units) {
          if (!this.ontology.getUnit(u.symbol)) {
            this.ontology.registerUnit(u);
          }
        }
      }
      if (pack.ontology.resourceTypes) {
        for (const rt of pack.ontology.resourceTypes) {
          if (!this.ontology.getResourceType(rt.type)) {
            this.ontology.registerResourceType(rt);
          }
        }
      }
      if (pack.ontology.resources) {
        for (const resDef of pack.ontology.resources) {
          if (!this.ontology.getResource(resDef.id)) {
            const registered = this.ontology.registerResource(resDef);
            if (!this.worldModel.getResource(registered.id)) {
              this.worldModel.registerResource(registered);
              this.ledger.append("RESOURCE_REGISTERED", { resource: registered });
            }
          }
        }
      }
    }

    // 2. Capabilities Registration
    if (pack.capabilities) {
      for (const cap of pack.capabilities) {
        this.capabilities.registerCapability(cap);
      }
    }

    // 3. Provider lifecycle hook
    if ("onRegister" in packOrProvider && typeof packOrProvider.onRegister === "function") {
      await packOrProvider.onRegister(this);
    }
  }

  // ── Capability Delegation to Capability Registry ──
  public registerAction(contract: OperationContract): void {
    this.capabilities.registerAction(contract);
  }

  public getAction(name: string): OperationContract | undefined {
    return this.capabilities.getAction(name);
  }

  public listActions(): OperationContract[] {
    return this.capabilities.listActions();
  }

  // ── Operation Lifecycle & Deterministic 10-State FSM ──
  public async executeOperation<TInput = unknown>(
    actionName: string,
    actor: Actor,
    input: TInput,
    idempotencyKey?: string
  ): Promise<OperationRecord> {
    return this.requestOperation({ actionName, actor, input, idempotencyKey });
  }

  public async requestOperation<TInput, TOutput>(params: {
    actionName: string;
    actor: Actor;
    input: TInput;
    idempotencyKey?: string;
  }): Promise<OperationRecord> {
    const { actionName, actor, input } = params;

    // Validate Contract Existence
    const contract = this.capabilities.getAction(actionName);
    if (!contract) {
      throw new Error(
        `Action "${actionName}" not found in company capability registry.`
      );
    }

    // Idempotency Key Handling
    const idempotencyKey = params.idempotencyKey || randomUUID();

    // Check for cached completed or in-flight operation
    const existingOpId = this.idempotencyIndex.get(idempotencyKey);
    if (existingOpId) {
      const existingRecord = this.operations.get(existingOpId);
      if (existingRecord) {
        if (
          existingRecord.actionName !== actionName ||
          hashCanonical(existingRecord.input) !== hashCanonical(input)
        ) {
          throw new IdempotencyConflictError(
            `Idempotency conflict for key "${idempotencyKey}": payload or action name does not match existing operation "${existingOpId}".`,
            {
              idempotencyKey,
              existingOperationId: existingOpId,
              details: {
                existingAction: existingRecord.actionName,
                requestedAction: actionName,
              },
            }
          );
        }
        if (this.inFlightTickets.has(idempotencyKey)) {
          return this.inFlightTickets.get(idempotencyKey)!;
        }
        return existingRecord;
      }
    }

    // Synchronize concurrent parallel requests with the identical idempotencyKey
    if (this.inFlightTickets.has(idempotencyKey)) {
      return this.inFlightTickets.get(idempotencyKey)!;
    }

    const executionPromise = this.executeOperationPipeline(
      contract,
      actor,
      input,
      idempotencyKey
    );
    this.inFlightTickets.set(idempotencyKey, executionPromise);

    try {
      const result = await executionPromise;
      return result;
    } finally {
      this.inFlightTickets.delete(idempotencyKey);
    }
  }

  private async executeOperationPipeline<TInput, TOutput>(
    contract: OperationContract,
    actor: Actor,
    input: TInput,
    idempotencyKey: string
  ): Promise<OperationRecord> {
    const opId = randomUUID();
    this.idempotencyIndex.set(idempotencyKey, opId);
    this.footprintTracker.beginOperation(opId);

    // 1. Validate Schema
    let parsedInput: TInput;
    try {
      parsedInput = contract.schema.parse(input);
    } catch (err: any) {
      const record: OperationRecord = {
        id: opId,
        companyId: this.companyId,
        actionName: contract.name,
        version: contract.version,
        actor,
        state: "rejected",
        input,
        error: `Input schema validation failed: ${err.message}`,
        idempotencyKey,
        evidence: [],
        events: [
          {
            timestamp: new Date().toISOString(),
            name: "schema_validation_failed",
            data: { error: err.message },
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      this.operations.set(opId, record);
      this.ledger.append("OPERATION_REJECTED", { opId, reason: record.error });
      this.footprintTracker.abortOperation(opId);
      this.eventBus.emitFSMTransition({
        companyId: this.companyId,
        operationId: opId,
        actionName: contract.name,
        toState: "rejected",
        actor,
        error: record.error,
        timestamp: record.createdAt,
        record: JSON.parse(JSON.stringify(record)),
      });
      return record;
    }

    // Initialize Record in 'proposed' State
    const record: OperationRecord = {
      id: opId,
      companyId: this.companyId,
      actionName: contract.name,
      version: contract.version,
      actor,
      state: "proposed",
      input: parsedInput,
      idempotencyKey,
      evidence: [],
      events: [
        {
          timestamp: new Date().toISOString(),
          name: "operation_proposed",
          data: { actor: actor.name },
        },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.operations.set(opId, record);
    this.eventBus.emitFSMTransition({
      companyId: this.companyId,
      operationId: opId,
      actionName: contract.name,
      toState: "proposed",
      actor,
      timestamp: record.createdAt,
      record: JSON.parse(JSON.stringify(record)),
    });
    this.ledger.append("OPERATION_PROPOSED", {
      opId,
      actionName: contract.name,
      actorId: actor.id,
    });

    // 2. Validate Preconditions
    if (contract.preconditions && contract.preconditions.length > 0) {
      for (const pre of contract.preconditions) {
        const passed = await pre.check(parsedInput, actor);
        if (!passed) {
          this.transitionState(record, "rejected");
          record.error = `Precondition "${pre.name}" not satisfied.`;
          record.events.push({
            timestamp: new Date().toISOString(),
            name: "precondition_failed",
            data: { precondition: pre.name },
          });
          record.updatedAt = new Date().toISOString();
          this.ledger.append("OPERATION_REJECTED", { opId, reason: record.error });
          this.footprintTracker.abortOperation(opId);
          return record;
        }
      }
    }

    // 3. Evaluate In-Band Governance & Spending Limits
    let govDecision = this.governance.evaluateRequest(
      contract,
      parsedInput,
      actor
    );
    if (
      !govDecision.allowed &&
      typeof (contract as any).authorizeCapBAC === "function" &&
      (parsedInput as any)?.capbacToken !== undefined
    ) {
      const capCheck = await (contract as any).authorizeCapBAC(parsedInput, actor);
      if (capCheck?.allowed) {
        const delegatedRoles = Array.from(
          new Set([
            ...actor.roles,
            ...(contract.policy.whoMayRequest?.requiredRoles ?? []),
          ])
        );
        govDecision = this.governance.evaluateRequest(contract, parsedInput, {
          ...actor,
          roles: delegatedRoles,
        });
      } else if (capCheck?.reason) {
        govDecision = {
          allowed: false,
          requiresApproval: false,
          reason: capCheck.reason,
        };
      }
    }
    if (!govDecision.allowed) {
      this.transitionState(record, "rejected");
      record.error =
        govDecision.reason || "Operation rejected by governance policy.";
      record.events.push({
        timestamp: new Date().toISOString(),
        name: "governance_policy_rejected",
        data: { reason: record.error },
      });
      record.updatedAt = new Date().toISOString();
      this.ledger.append("OPERATION_REJECTED", { opId, reason: record.error });
      this.footprintTracker.abortOperation(opId);
      return record;
    }

    if (govDecision.requiresApproval) {
      this.transitionState(record, "pending_approval");
      this.governance.submitApproval({
        operationId: opId,
        requester: actor,
        actionName: contract.name,
        input: parsedInput,
      });
      record.events.push({
        timestamp: new Date().toISOString(),
        name: "pending_human_approval",
        data: { reason: govDecision.reason },
      });
      record.updatedAt = new Date().toISOString();
      return record;
    }

    // Auto-authorized -> Proceed to execution
    return this.proceedWithExecution(record, contract);
  }

  public async approveOperation(
    operationId: string,
    approver: Actor
  ): Promise<OperationRecord> {
    const record = this.operations.get(operationId);
    if (!record) throw new Error(`Operation "${operationId}" not found.`);
    if (record.state !== "pending_approval") {
      throw new Error(
        `Operation is in state "${record.state}", cannot be approved.`
      );
    }

    const contract = this.capabilities.getAction(record.actionName);
    if (!contract) throw new Error(`Action "${record.actionName}" not found.`);

    // Governance approval (checks SoD and roles)
    this.governance.validateAndApprove(operationId, approver, contract);

    record.approvedBy = approver;
    record.events.push({
      timestamp: new Date().toISOString(),
      name: "human_approval_granted",
      data: { approverId: approver.id, approverName: approver.name },
    });

    return this.proceedWithExecution(record, contract);
  }

  public rejectOperation(
    operationId: string,
    rejector: Actor,
    reason: string
  ): OperationRecord {
    const record = this.operations.get(operationId);
    if (!record) throw new Error(`Operation "${operationId}" not found.`);
    if (record.state !== "pending_approval" && record.state !== "proposed") {
      throw new Error(
        `Operation cannot be rejected in state "${record.state}".`
      );
    }

    this.transitionState(record, "rejected");
    record.error = reason;
    record.events.push({
      timestamp: new Date().toISOString(),
      name: "operation_rejected",
      data: { rejector: rejector.name, reason },
    });
    record.updatedAt = new Date().toISOString();
    this.ledger.append("OPERATION_REJECTED", {
      operationId,
      rejectorId: rejector.id,
      reason,
    });
    this.footprintTracker.abortOperation(operationId);
    return record;
  }

  private async proceedWithExecution(
    record: OperationRecord,
    contract: OperationContract
  ): Promise<OperationRecord> {
    const execStartTime = Date.now();
    // 0. State Footprint OCC Concurrency Guard (arXiv:2610.03140)
    const fpFn =
      (contract as any).stateFootprint ||
      (contract as any).fiveWOneH?.which?.footprint;
    let candidateFp: StateFootprintInput | null = null;
    if (typeof fpFn === "function") {
      candidateFp = fpFn(record.input);
    }

    let hasRegisteredFootprint = false;
    if (candidateFp) {
      const { readKeys, writeKeys } = extractKeys(candidateFp);
      if (readKeys.length > 0 || writeKeys.length > 0) {
        try {
          for (const [, active] of this.inFlightFootprints.entries()) {
            assertFootprintDisjoint(active.footprint, candidateFp, active.operationId, record.id);
          }
        } catch (occErr) {
          this.analytics.recordOccConflict(record.actionName);
          this.ledger.append("OPERATION_OCC_CONFLICT", { operationId: record.id, actionName: record.actionName, actorId: record.actor.id, readKeys, writeKeys });
          this.footprintTracker.abortOperation(record.id);
          throw occErr;
        }
        this.inFlightFootprints.set(record.id, { footprint: candidateFp, operationId: record.id });
        hasRegisteredFootprint = true;
      }
    }

    try {
      this.transitionState(record, "authorized");
      record.events.push({
        timestamp: new Date().toISOString(),
        name: "operation_authorized",
        data: {},
      });

      // 4. Semantic Two-Phase Resource Reservation
      let reservation: ResourceReservation | null = null;
      if (contract.reservation) {
        const resRequest = contract.reservation(record.input);
        if (resRequest) {
          try {
            reservation = this.worldModel.reserve(
              resRequest.resourceId,
              resRequest.amount,
              record.id
            );
            record.reservationId = reservation.id;
            this.transitionState(record, "reserved");
            record.events.push({
              timestamp: new Date().toISOString(),
              name: "resource_locked",
              data: {
                resourceId: resRequest.resourceId,
                amount: resRequest.amount,
              },
            });
            this.ledger.append("RESOURCE_RESERVED", {
              operationId: record.id,
              reservationId: reservation.id,
              resourceId: resRequest.resourceId,
              amount: resRequest.amount,
            });
          } catch (resErr: any) {
            this.transitionState(record, "rejected");
            record.error = resErr.message;
            record.events.push({
              timestamp: new Date().toISOString(),
              name: "reservation_capacity_exceeded",
              data: { error: resErr.message },
            });
            record.updatedAt = new Date().toISOString();
            this.footprintTracker.abortOperation(record.id);
            return record;
          }
        }
      }

      // 5. Execution Phase
      this.transitionState(record, "executing");
      record.events.push({
        timestamp: new Date().toISOString(),
        name: "execution_started",
        data: {},
      });
      record.updatedAt = new Date().toISOString();
      this.ledger.append("EXECUTION_STARTED", { operationId: record.id, actionName: record.actionName, actorId: record.actor.id, ...(candidateFp ? extractKeys(candidateFp) : {}) });

      const ctx: CapabilityExecutionContext = {
        operationId: record.id,
        companyId: this.companyId,
        actor: record.actor,
        idempotencyKey: record.idempotencyKey,
        recordEvent: (name, data) => {
          record.events.push({ timestamp: new Date().toISOString(), name, data });
        },
        attachEvidence: (evidence) => {
          const fullEvidence: EvidenceRecord = {
            ...evidence,
            id: randomUUID(),
            operationId: record.id,
            timestamp: new Date().toISOString(),
          };
          record.evidence.push(fullEvidence);
          record.events.push({
            timestamp: new Date().toISOString(),
            name: "evidence_recorded",
            data: { evidenceId: fullEvidence.id, type: fullEvidence.type },
          });
        },
        getState: <T = unknown>(key: string): T | undefined => {
          this.footprintTracker.recordRead(record.id, key, this.worldModel.getStateVersion(key));
          return this.worldModel.getState<T>(key);
        },
        setState: <T = unknown>(key: string, value: T): void => {
          this.worldModel.setState<T>(key, value, record.id);
        },
        recordRead: (key: string, version: number | string = 1) => {
          this.footprintTracker.recordRead(record.id, key, version);
        },
        recordWrite: (key: string, delta: StateFootprintDelta) => {
          this.footprintTracker.recordWrite(record.id, key, delta);
        },
      };

      let output: any;
      try {
        output = await contract.execute(record.input, ctx);
        record.output = output;
        this.transitionState(record, "externally_confirmed");
        record.events.push({
          timestamp: new Date().toISOString(),
          name: "execution_succeeded",
          data: {},
        });
      } catch (execErr: any) {
        // Execution Failed -> Release resource & trigger compensation
        this.transitionState(record, "failed");
        record.error = execErr.message || String(execErr);
        record.events.push({
          timestamp: new Date().toISOString(),
          name: "execution_failed",
          data: { error: record.error },
        });

        if (reservation) {
          this.worldModel.releaseReservation(reservation.id);
        }

        // Backward compensation (Saga rollback)
        if (contract.compensate) {
          try {
            record.events.push({
              timestamp: new Date().toISOString(),
              name: "compensation_started",
              data: {},
            });
            await contract.compensate(record.input, null, ctx);
            this.transitionState(record, "compensated");
            record.events.push({
              timestamp: new Date().toISOString(),
              name: "compensation_completed",
              data: {},
            });
            this.ledger.append("OPERATION_COMPENSATED", {
              operationId: record.id,
            });
          } catch (compErr: any) {
            record.events.push({
              timestamp: new Date().toISOString(),
              name: "compensation_failed",
              data: { error: compErr.message },
            });
          }
        }

        record.updatedAt = new Date().toISOString();
        this.footprintTracker.abortOperation(record.id);
        return record;
      }

      // 6. Fulfillment Verification & Permanent Settlement
      let isVerified = true;
      if (contract.verify) {
        try {
          isVerified = await contract.verify(output, ctx);
        } catch (verifyErr: any) {
          isVerified = false;
          record.error = `Verification exception: ${verifyErr.message}`;
        }
      }

      if (isVerified) {
        if (reservation) {
          this.worldModel.commitReservation(reservation.id);
        }
        this.transitionState(record, "verified");
        record.events.push({
          timestamp: new Date().toISOString(),
          name: "operation_verified_and_settled",
          data: {},
        });
        this.ledger.append("OPERATION_SETTLED", {
          operationId: record.id,
          reservationId: reservation?.id,
          state: "verified",
          outputHash: hashCanonical(output),
        });
        try {
          this.footprintTracker.completeOperation(record.id);
        } catch {
          // Tracker op already completed or empty
        }
      } else {
        this.transitionState(record, "failed");
        record.error = record.error || "Fulfillment proof verification failed.";
        record.events.push({
          timestamp: new Date().toISOString(),
          name: "verification_failed",
          data: { reason: record.error },
        });
        if (reservation) {
          this.worldModel.releaseReservation(reservation.id);
        }

        // Backward compensation (Saga rollback) on verification failure
        if (contract.compensate) {
          try {
            record.events.push({
              timestamp: new Date().toISOString(),
              name: "compensation_started",
              data: {},
            });
            await contract.compensate(record.input, output, ctx);
            this.transitionState(record, "compensated");
            record.events.push({
              timestamp: new Date().toISOString(),
              name: "compensation_completed",
              data: {},
            });
            this.ledger.append("OPERATION_COMPENSATED", {
              operationId: record.id,
            });
          } catch (compErr: any) {
            record.events.push({
              timestamp: new Date().toISOString(),
              name: "compensation_failed",
              data: { error: compErr.message },
            });
          }
        }

        this.ledger.append("OPERATION_FAILED", {
          operationId: record.id,
          reason: record.error,
        });
        this.footprintTracker.abortOperation(record.id);
      }

      record.updatedAt = new Date().toISOString();
      return record;
    } finally {
      this.analytics.recordOperationLatency(Date.now() - execStartTime);
      if (hasRegisteredFootprint) {
        this.inFlightFootprints.delete(record.id);
      }
    }
  }

  public transitionState(
    record: OperationRecord,
    nextState: OperationState
  ): void {
    const validNext = VALID_TRANSITIONS[record.state];
    if (!validNext || !validNext.includes(nextState)) {
      throw new InvalidStateTransitionError(
        `Illegal state transition from "${record.state}" to "${nextState}" for operation "${record.id}".`,
        {
          currentState: record.state,
          attemptedState: nextState,
          operationId: record.id,
          validTransitions: validNext || [],
        }
      );
    }
    const fromState = record.state;
    record.state = nextState;

    this.eventBus.emitFSMTransition({
      companyId: this.companyId,
      operationId: record.id,
      actionName: record.actionName,
      fromState,
      toState: nextState,
      actor: record.actor,
      timestamp: new Date().toISOString(),
      reservationId: record.reservationId,
      error: record.error,
      record: JSON.parse(JSON.stringify(record)),
    });
  }

  public getOperationByRequestKey(key: string): OperationRecord | undefined {
    const id = this.idempotencyIndex.get(key);
    return id ? this.getOperation(id) : undefined;
  }

  public getOperation(id: string): OperationRecord | undefined {
    return this.operations.get(id);
  }

  public listOperations(filter?: {
    state?: OperationState;
    actionName?: string;
  }): OperationRecord[] {
    let ops = Array.from(this.operations.values());
    if (filter?.state) ops = ops.filter((o) => o.state === filter.state);
    if (filter?.actionName)
      ops = ops.filter((o) => o.actionName === filter.actionName);
    return ops.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  // ── Hierarchy Container Operations ──

  public createWorkspace(data: CreateWorkspaceInput): Workspace {
    return this.hierarchy.createWorkspace(data);
  }

  public getWorkspace(workspaceId: string): Workspace | undefined {
    return this.hierarchy.getWorkspace(workspaceId);
  }

  public listWorkspaces(): Workspace[] {
    return this.hierarchy.listWorkspaces();
  }

  public createProject(data: CreateProjectInput): Project {
    return this.hierarchy.createProject(data);
  }

  public getProject(projectId: string): Project | undefined {
    return this.hierarchy.getProject(projectId);
  }

  public listProjects(workspaceId?: string): Project[] {
    return this.hierarchy.listProjects(workspaceId);
  }

  public getProjectChannels(projectIdOrSlug: string): ProjectChannelConfig[] {
    return this.hierarchy.getProjectChannels(projectIdOrSlug);
  }

  public updateProjectChannels(projectIdOrSlug: string, channels: ProjectChannelConfig[]): Project {
    return this.hierarchy.updateProjectChannels(projectIdOrSlug, channels);
  }

  public toggleChannel(projectIdOrSlug: string, channelIdOrSlug: string, enabled?: boolean): Project {
    return this.hierarchy.toggleChannel(projectIdOrSlug, channelIdOrSlug, enabled);
  }

  public reorderChannels(projectIdOrSlug: string, channelIdsOrSlugs: string[]): Project {
    return this.hierarchy.reorderChannels(projectIdOrSlug, channelIdsOrSlugs);
  }

  public configureChannel(projectIdOrSlug: string, channelIdOrSlug: string, updates: Partial<ProjectChannelConfig>): Project {
    return this.hierarchy.configureChannel(projectIdOrSlug, channelIdOrSlug, updates);
  }

  public allocateQuota(params: AllocateQuotaParams): ScopedResourceAllocation {
    return this.hierarchy.allocateQuota(params);
  }

  public reclaimQuota(params: ReclaimQuotaParams): void {
    this.hierarchy.reclaimQuota(params);
  }

  public getScopedResource(scope: HierarchyScope, resourceId: string): ScopedResourceAllocation | undefined {
    return this.hierarchy.getScopedResource(scope, resourceId);
  }

  public bindRole(params: BindRoleParams): ScopedRoleBinding {
    return this.hierarchy.bindRole(params);
  }

  public revokeRole(bindingId: string): void {
    this.hierarchy.revokeRole(bindingId);
  }

  public isActionPermitted(actorId: string, actionName: string, scope: HierarchyScope): boolean {
    return this.hierarchy.isActionPermitted(actorId, actionName, scope);
  }
}

// Synonymous export for seamless drop-in backwards-compatibility
export const CompanyActionRuntime = ManagedCompanyRuntime;
export const ActionRuntime = ManagedCompanyRuntime;
