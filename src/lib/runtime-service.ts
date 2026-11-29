import { defineCoreRoles } from "./core/authority";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { OPERATOR_ACTOR_ID } from "./api/operator-session";
import { ManagedCompanyRuntime } from "./runtime/action-runtime";
import { EnterpriseHostRuntime, TenantConfig } from "./runtime/host-runtime";
import { defineAction } from "./kernel/builder";
import { Actor, OperationRecord, Resource } from "./kernel/types";
import { ValueflowsManager } from "./network/valueflows";
import { BOCNetwork } from "./network/boc";
import { FederatedNetwork } from "./network/mesh";
import { SagaCoordinator } from "./sagas/coordinator";
import { SagaLog } from "./sagas/log";
import { derivePublicKey } from "./crypto/keys";
import { hashCanonical } from "./crypto/hasher";
import { RuntimeEventBus } from "./runtime/events";
import { IngressEngine } from "./ingress/ingress-engine";
import { IdentityAuthorityEngine } from "./identity/identity-authority-engine";
import { DoubleEntryFinancialEngine } from "./financial/double-entry-engine";
import { ContractCommitmentEngine } from "./contracts/contract-commitment-engine";
import { WorkflowOrchestrationEngine } from "./workflows/workflow-engine";
import { NotificationSubstrate } from "./notifications/notification-engine";
import { AuditComplianceSubstrate } from "./compliance/compliance-engine";
import { AnalyticsMetricsEngine } from "./analytics/vital-signs-engine";
import { BYOCRegistry } from "./byoc/byoc-registry";
import { AppRegistry } from "./apps/app-registry";
import { ProvisioningEngine } from "./provisioning";
import { CompanyProfileEngine } from "./profile";
import { setAppRuntime } from "./apps/sdk";
import { PresenceRegistry, OCCAlertEngine } from "./multiplayer";
import {
  AuditQueryFilter,
  AuditQueryResult,
  ComplianceReportRequest,
  ComplianceReportAttestation,
  AccessAuditRecord,
} from "./compliance/types";
import {
  AggregationWindow,
  WindowedAggregationBucket,
  AnomalyRule,
  ExecutiveVitalSignsSnapshot,
} from "./analytics/types";
import { HierarchyEngine } from "./hierarchy/hierarchy-engine";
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
  EventScopeFilter,
  ScopedHierarchyEvent,
} from "./hierarchy/types";
import { ScopedHierarchyEventBus } from "./hierarchy/event-bus";
import type { DeploymentRegistry } from "./files/deployments";
import type { UnifiedFileService } from "./files/file-service";
import { ensureStandardFileRoles } from "./files/permissions";
import { resolveFilesDataDir } from "./files/store";

/**
 * Econara Production Runtime Service
 * 
 * Central singleton orchestrating Part A (Managed Company Runtime)
 * and Part B (Intercompany Commitment Network) without mock or fake data.
 */
class EconaraRuntimeService {
  private static instance: EconaraRuntimeService;

  public readonly companyId = process.env.ECONARA_COMPANY_ID || "company-local";
  public readonly companyName = process.env.ECONARA_COMPANY_NAME || "Econara";

  public readonly hostRuntime: EnterpriseHostRuntime;
  public readonly runtime: ManagedCompanyRuntime;
  public readonly eventBus: RuntimeEventBus;
  public readonly valueflows: ValueflowsManager;
  public readonly boc: BOCNetwork;
  public readonly mesh: FederatedNetwork;
  public readonly sagaCoordinator: SagaCoordinator;
  public readonly sagaLog: SagaLog;
  public readonly ingress: IngressEngine;
  public readonly identity: IdentityAuthorityEngine;
  public readonly financial: DoubleEntryFinancialEngine;
  public readonly contracts: ContractCommitmentEngine;
  public readonly workflows: WorkflowOrchestrationEngine;
  public readonly notifications: NotificationSubstrate;
  public readonly compliance: AuditComplianceSubstrate;
  public readonly analytics: AnalyticsMetricsEngine;
  public readonly byoc: BYOCRegistry;
  public readonly hierarchy: HierarchyEngine;
  public readonly apps: AppRegistry;
  public readonly presence: PresenceRegistry;
  public readonly occAlerts: OCCAlertEngine;
  public readonly provisioning: ProvisioningEngine;

  private readonly readiness = new WeakMap<ManagedCompanyRuntime, Promise<void>>();

  private constructor() {
    const baseStorageDir =
      process.env.ECONARA_RUNTIME_STORAGE_DIR?.trim() ||
      process.env.ECONARA_STORAGE_DIR?.trim() ||
      process.env.ECONARA_DATA_DIR?.trim() ||
      ".econara-data/runtime";
    const signingKey = process.env.ECONARA_LEDGER_PRIVATE_KEY?.trim();
    this.hostRuntime = new EnterpriseHostRuntime({
      baseStorageDir,
      primarySigningKey: signingKey
        ? { companyId: this.companyId, keyPair: { privateKey: signingKey, publicKey: derivePublicKey(signingKey) } }
        : undefined,
    });
    const origRegisterTenant = this.hostRuntime.registerTenant.bind(this.hostRuntime);
    this.hostRuntime.registerTenant = (cid, cfg) => {
      const rt = origRegisterTenant(cid, cfg);
      this.wireTenantFileSubstrates(rt, false);
      return rt;
    };

    this.hostRuntime.restoreTenantIndex();
    this.runtime = this.hostRuntime.getTenant(this.companyId) ?? this.hostRuntime.registerTenant(this.companyId, {
      name: this.companyName,
      currencyUnit: "USD",
    });
    this.provisioning = new ProvisioningEngine(this.hostRuntime);
    this.eventBus = this.runtime.eventBus;
    this.valueflows = new ValueflowsManager();
    this.boc = new BOCNetwork();
    this.mesh = this.hostRuntime.getMesh();
    this.sagaCoordinator = new SagaCoordinator();
    this.sagaLog = new SagaLog(this.runtime.ledger);
    this.ingress = new IngressEngine(this.runtime, {
      maritime: process.env.ECONARA_MARITIME_WEBHOOK_SECRET,
      gpu: process.env.ECONARA_GPU_WEBHOOK_PUBLIC_KEY,
      freight: process.env.ECONARA_FREIGHT_WEBHOOK_SECRET,
      treasury: process.env.ECONARA_TREASURY_WEBHOOK_SECRET,
    });
    this.identity = this.runtime.identity;
    this.financial = this.runtime.financial;
    this.contracts = this.runtime.contracts;
    this.workflows = this.runtime.workflows;
    this.notifications = this.runtime.notifications;
    this.compliance = this.runtime.compliance;
    this.analytics = this.runtime.analytics;
    this.byoc = this.runtime.byoc;
    this.hierarchy = this.runtime.hierarchy;
    this.apps = new AppRegistry({ ledger: this.runtime.ledger, eventBus: this.eventBus });
    setAppRuntime(this.runtime);

    this.presence = new PresenceRegistry({
      defaultTtlMs: 30_000,
      eventBus: this.eventBus,
      scopedBus: this.hierarchy.scopedEventBus,
    });
    this.occAlerts = new OCCAlertEngine({
      eventBus: this.eventBus,
      scopedBus: this.hierarchy.scopedEventBus,
    });
    this.wireTenantFileSubstrates(this.runtime, false);
  }

  public static getInstance(): EconaraRuntimeService {
    const g = globalThis as unknown as { __econaraRuntimeService?: EconaraRuntimeService };
    if (!g.__econaraRuntimeService) {
      g.__econaraRuntimeService = new EconaraRuntimeService();
    }
    EconaraRuntimeService.instance = g.__econaraRuntimeService;
    return g.__econaraRuntimeService;
  }

  private wireTenantFileSubstrates(
    rt: ManagedCompanyRuntime,
    includeRoles: boolean = true
  ): void {
    if (includeRoles) {
      ensureStandardFileRoles(rt.identity);
    }
    rt.enableFileCapabilities();
    if (this.occAlerts) {
      rt.files.setOccAlertEngine(this.occAlerts);
    }
  }

  public async ready(companyId = this.companyId): Promise<ManagedCompanyRuntime> {
    this.hostRuntime.acquireWriter();
    const rt = this.hostRuntime.requireTenant(companyId);
    let ready = this.readiness.get(rt);
    if (!ready) {
      ready = this.initializeTenant(rt);
      this.readiness.set(rt, ready);
    }
    await ready;
    await rt.ledger.whenDurable();
    return rt;
  }

  public async completeProvisioning(rt: ManagedCompanyRuntime): Promise<void> {
    this.hostRuntime.acquireWriter();
    const ready = this.initializeTenant(rt, false);
    this.readiness.set(rt, ready);
    await ready;
    await rt.ledger.flush();
    this.hostRuntime.persistTenantIndex();
  }

  private async initializeTenant(rt: ManagedCompanyRuntime, rehydrate = true): Promise<void> {
    if (rehydrate && rt.getStorage()) await rt.rehydrateFromStorage({ recoverWorkflows: false });
    this.wireTenantFileSubstrates(rt, true);
    defineCoreRoles(rt);
    if (!rt.identity.getActor(OPERATOR_ACTOR_ID)) {
      rt.identity.registerActor({
        actorId: OPERATOR_ACTOR_ID,
        name: "Instance operator",
        category: "human",
        assignedRoles: ["role:admin"],
        trustLevel: "supervised",
      });
      await rt.ledger.flush();
    }
    if (rehydrate) await rt.resourceWorkflow.recoverAfterRestart();
    await rt.inboxDeadlines.start();
    await rt.ledger.flush();
    if (rt === this.runtime) {
      this.apps.restoreFromLedger(rt.ledger.getEntries());
      this.ingress.registry.restoreAcceptedPackets(rt.ledger.getEntries());
      if (this.ingress.registry.get("starlink-maritime-telematics")) this.registerTelemetryAction();
    }
  }

  private registerTelemetryAction(): void {
    // Capability 1: Carbon Emissions Ingestion Substrate
    this.runtime.registerAction(
      defineAction({
        name: "carbon_emissions_ingest",
        description: "Records reported fuel use and emissions received from the configured maritime telemetry feed.",
        schema: z.object({
          sensorId: z.string(),
          vesselId: z.string(),
          fuelBurnKg: z.number().positive(),
          co2EmittedTons: z.number().positive(),
          coordinates: z.object({ lat: z.number(), lon: z.number() }),
        }),
        policy: {
          whoMayRequest: { requiredRoles: ["telematics_daemon", "system", "auditor"] },
        },
        reservation: () => ({ resourceId: "telematics-bandwidth", amount: 256 }),
        execute: async (inp, ctx) => {
          ctx.recordEvent("telematics_packet_parsed", { sensorId: inp.sensorId, vesselId: inp.vesselId });
          const evidencePayload = {
            vesselId: inp.vesselId,
            sensorId: inp.sensorId,
            fuelBurnKg: inp.fuelBurnKg,
            co2EmittedTons: inp.co2EmittedTons,
            coordinates: inp.coordinates,
            timestamp: new Date().toISOString(),
          };
          const hash = hashCanonical(evidencePayload);
          ctx.attachEvidence({
            type: "telemetry_merkle_leaf",
            summary: `Reported CO₂ telemetry of ${inp.co2EmittedTons} tonnes for vessel ${inp.vesselId}`,
            hash,
            payload: evidencePayload,
            verifiedBy: "carbon_emissions_ingest",
          });
          return {
            ingestionId: `ingest-${randomUUID().slice(0, 8)}`,
            emissionsRecordedTons: inp.co2EmittedTons,
            merkleLeafHash: hash,
          };
        },
        verify: async (output) => Boolean(output.merkleLeafHash && output.emissionsRecordedTons > 0),
      })
    );

  }

  // ── Query Methods for Frontend & API ──

  public getCapabilities() {
    return this.runtime.capabilities.listCapabilities().map((cap) => {
      const schemaReflection = this.runtime.capabilities.reflectSchema(cap.name);
      return {
        id: cap.name,
        name: cap.name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        rawName: cap.name,
        description: cap.description,
        version: cap.version,
        type: cap.policy.requiresHumanApproval ? "Agentic" : cap.policy.whoMayRequest?.maxAutonomousAmount ? "Hybrid" : "Deterministic",
        status: "available",
        requiredRoles: schemaReflection?.requiredRoles ?? [],
        hasReservation: schemaReflection?.hasReservation ?? false,
        hasVerify: schemaReflection?.hasVerify ?? false,
        hasCompensate: schemaReflection?.hasCompensate ?? false,
      };
    });
  }

  public getResources() {
    return this.runtime.worldModel.listResources();
  }

  public getOperations(): OperationRecord[] {
    return this.runtime.listOperations();
  }

  public getPendingApprovals() {
    return this.runtime.governance.listPending();
  }

  public getLedgerEntries() {
    return this.runtime.ledger.getEntries();
  }

  public getLedgerIntegrity() {
    return this.runtime.ledger.verifyIntegrity();
  }

  public getPeers() {
    return this.mesh.listPublicCompanies();
  }

  public async approveOperation(approvalId: string, approverActor: Actor) {
    const pendingList = this.runtime.governance.listPending();
    const req = pendingList.find((r) => r.id === approvalId || r.operationId === approvalId);
    if (!req) {
      throw new Error(`Approval '${approvalId}' not found`);
    }
    const op = this.runtime.getOperation(req.operationId);
    if (op && op.state === "pending_approval") {
      const record = await this.runtime.approveOperation(req.operationId, approverActor);
      return { success: true, record };
    } else {
      const contract = this.runtime.capabilities.getCapability(req.actionName);
      if (!contract) {
        throw new Error(`Contract '${req.actionName}' not found`);
      }
      const result = this.runtime.governance.validateAndApprove(req.operationId, approverActor, contract);
      this.runtime.ledger.append("OPERATION_APPROVED", {
        approvalId: req.id,
        operationId: req.operationId,
        approver: approverActor.name,
        roles: approverActor.roles,
      });
      return result;
    }
  }

  public async rejectOperation(approvalId: string, approverActor: Actor, reason: string) {
    const pendingList = this.runtime.governance.listPending();
    const req = pendingList.find((r) => r.id === approvalId || r.operationId === approvalId);
    if (!req) {
      throw new Error(`Approval '${approvalId}' not found`);
    }
    const op = this.runtime.getOperation(req.operationId);
    if (op && (op.state === "pending_approval" || op.state === "proposed")) {
      const record = this.runtime.rejectOperation(req.operationId, approverActor, reason);
      return { success: true, record };
    } else {
      const result = this.runtime.governance.validateAndReject(req.operationId, approverActor, reason);
      this.runtime.ledger.append("OPERATION_REJECTED", {
        approvalId: req.id,
        operationId: req.operationId,
        approver: approverActor.name,
        reason,
      });
      return result;
    }
  }

  public async invokeCapability(actionName: string, actor: Actor, input: any) {
    return this.runtime.requestOperation({
      actionName,
      actor,
      input,
      idempotencyKey: `exec-${randomUUID()}`,
    });
  }

  // ── Multi-Tenant Substrate Operations ──

  public getHostRuntime(): EnterpriseHostRuntime {
    return this.hostRuntime;
  }

  public getRuntime(companyId?: string): ManagedCompanyRuntime {
    const rt = companyId ? this.hostRuntime.requireTenant(companyId) : this.runtime;
    this.wireTenantFileSubstrates(rt, true);
    return rt;
  }

  public registerTenant(companyId: string, config: TenantConfig): ManagedCompanyRuntime {
    this.hostRuntime.acquireWriter();
    const rt = this.hostRuntime.registerTenant(companyId, config);
    this.wireTenantFileSubstrates(rt, true);
    return rt;
  }

  public getFileService(companyId?: string): UnifiedFileService {
    const rt = this.getRuntime(companyId);
    const targetDir = resolveFilesDataDir();
    if (
      (process.env.ECONARA_FILES_DATA_DIR?.trim() ||
        process.env.ECONARA_DATA_DIR?.trim() ||
        process.env.ECONARA_STORAGE_DIR?.trim() ||
        process.env.ECONARA_RUNTIME_STORAGE_DIR?.trim() ||
        process.env.ECONARA_FILES_DIR?.trim()) &&
      rt.files.getBaseDir() !== targetDir
    ) {
      const syncOk = rt.files.configureProvidersSync({ baseDir: targetDir });
      if (!syncOk) {
        void rt.files.configureProviders({ baseDir: targetDir });
      }
    }
    return rt.files;
  }

  public getDeploymentRegistry(companyId?: string): DeploymentRegistry {
    return this.getRuntime(companyId).deployments;
  }

  public listTenants() {
    return this.hostRuntime.listTenants();
  }

  // ── Bring-Your-Own-Code (BYOC) Substrate Operations ──

  public getByoc(companyId?: string): BYOCRegistry {
    return this.getRuntime(companyId).byoc;
  }

  // ── BYOC App Ecosystem Registry ──

  public getApps(): AppRegistry {
    return this.apps;
  }

  // ── Telemetry & Ingress Connectors ──

  public getIngressConnectors() {
    return this.ingress.registry.getAll();
  }

  public getIngressStats() {
    return this.ingress.registry.getAllStats();
  }

  public async ingestPayload(
    connectorId: string,
    rawBody: string | Buffer,
    headers: Record<string, string | string[] | undefined>
  ) {
    return this.ingress.ingest(connectorId, rawBody, headers);
  }

  // ── Financial Substrate Operations ──

  public getChartOfAccounts() {
    return this.financial.listAccounts();
  }

  public getTrialBalance(asOfTimestamp?: string) {
    return this.financial.generateTrialBalance(asOfTimestamp);
  }

  public getBalanceSheet(asOfTimestamp?: string) {
    return this.financial.generateBalanceSheet(asOfTimestamp);
  }

  public getProfitAndLoss(periodStart?: string, periodEnd?: string) {
    const start = periodStart || new Date(Date.now() - 30 * 86400 * 1000).toISOString();
    const end = periodEnd || new Date().toISOString();
    return this.financial.generateProfitAndLoss(start, end);
  }

  public getARAging(counterpartyId?: string) {
    return this.financial.getARAging(counterpartyId);
  }

  // ── Contract & Commitment Substrate Operations (Step 9) ──

  public listContracts(filter?: { state?: any; companyId?: string }) {
    return this.contracts.listContracts(filter);
  }

  public getContract(contractId: string) {
    return this.contracts.getContract(contractId);
  }

  // ── Workflow Orchestration Substrate Operations (Step 10) ──

  public async executeWorkflow(workflowName: string, input: unknown, options?: { priority?: any; deadlineMs?: number }) {
    return this.workflows.executeWorkflow(workflowName, input, options);
  }

  public getWorkflowExecution(workflowId: string) {
    return this.workflows.getExecution(workflowId);
  }

  public getDLQEntries(filter?: { status?: any }) {
    return this.workflows.getDLQEntries(filter);
  }

  // ── Notification & Escalation Substrate Operations (Step 11) ──

  public listNotifications(filter?: { companyId?: string; severity?: any; status?: string }) {
    return this.notifications.listNotifications(filter);
  }

  public getNotification(id: string) {
    return this.notifications.getNotification(id);
  }

  public async acknowledgeNotification(id: string, actorId: string, note?: string) {
    return this.notifications.acknowledge(id, actorId, note);
  }

  // ── Audit & Compliance Substrate Operations (Step 12) ──

  public async queryAuditTrail(filter: AuditQueryFilter): Promise<AuditQueryResult> {
    return this.compliance.queryAuditTrail(filter);
  }

  public async evaluateCompliance(op: OperationRecord) {
    return this.compliance.evaluateCompliance(op);
  }

  public async generateComplianceReport(request: ComplianceReportRequest): Promise<ComplianceReportAttestation> {
    return this.compliance.generateComplianceReport(request, this.runtime.keyPair.privateKey);
  }

  public verifyComplianceReport(attestation: ComplianceReportAttestation): { isValid: boolean; reason?: string } {
    return AuditComplianceSubstrate.verifyComplianceReport(attestation, this.runtime.keyPair.publicKey);
  }

  public async enforceRetentionPolicies() {
    return this.compliance.enforceRetentionPolicies();
  }

  public async logAuditAccess(record: Omit<AccessAuditRecord, "id" | "timestamp">) {
    return this.compliance.logAccess(record);
  }

  // ── Analytics & Metrics Substrate Operations (Step 13) ──

  public async getExecutiveVitalSigns(): Promise<ExecutiveVitalSignsSnapshot> {
    return this.analytics.getExecutiveVitalSigns(this.companyId);
  }

  public async queryAggregations(query: {
    metricName: string;
    window: AggregationWindow;
    from: string;
    to: string;
    labels?: Record<string, string>;
  }): Promise<WindowedAggregationBucket[]> {
    return this.analytics.queryAggregations(query);
  }

  public async evaluateAnomalies() {
    return this.analytics.evaluateAnomalies();
  }

  public incrementMetricCounter(name: string, delta = 1, labels: Record<string, string> = {}) {
    this.analytics.incrementCounter(name, delta, labels);
  }

  public setMetricGauge(name: string, value: number, labels: Record<string, string> = {}) {
    this.analytics.setGauge(name, value, labels);
  }

  // ── Hierarchy Container & Scoped Operations (Part A Hierarchy Substrate) ──

  public createWorkspace(data: CreateWorkspaceInput, companyId?: string): Workspace {
    return this.getRuntime(companyId).hierarchy.createWorkspace(data);
  }

  public getWorkspace(workspaceId: string, companyId?: string): Workspace | undefined {
    return this.getRuntime(companyId).hierarchy.getWorkspace(workspaceId);
  }

  public listWorkspaces(companyId?: string): Workspace[] {
    return this.getRuntime(companyId).hierarchy.listWorkspaces();
  }

  public createProject(data: CreateProjectInput, companyId?: string): Project {
    return this.getRuntime(companyId).hierarchy.createProject(data);
  }

  public getProject(projectId: string, companyId?: string): Project | undefined {
    return this.getRuntime(companyId).hierarchy.getProject(projectId);
  }

  public listProjects(workspaceId?: string, companyId?: string): Project[] {
    return this.getRuntime(companyId).hierarchy.listProjects(workspaceId);
  }

  public getProjectChannels(projectIdOrSlug: string, companyId?: string): ProjectChannelConfig[] {
    return this.getRuntime(companyId).hierarchy.getProjectChannels(projectIdOrSlug);
  }

  public updateProjectChannels(projectIdOrSlug: string, channels: ProjectChannelConfig[], companyId?: string): Project {
    return this.getRuntime(companyId).hierarchy.updateProjectChannels(projectIdOrSlug, channels);
  }

  public toggleProjectChannel(projectIdOrSlug: string, channelIdOrSlug: string, enabled?: boolean, companyId?: string): Project {
    return this.getRuntime(companyId).hierarchy.toggleChannel(projectIdOrSlug, channelIdOrSlug, enabled);
  }

  public reorderProjectChannels(projectIdOrSlug: string, channelIdsOrSlugs: string[], companyId?: string): Project {
    return this.getRuntime(companyId).hierarchy.reorderChannels(projectIdOrSlug, channelIdsOrSlugs);
  }

  public configureProjectChannel(projectIdOrSlug: string, channelIdOrSlug: string, updates: Partial<ProjectChannelConfig>, companyId?: string): Project {
    return this.getRuntime(companyId).hierarchy.configureChannel(projectIdOrSlug, channelIdOrSlug, updates);
  }

  public allocateHierarchyQuota(params: AllocateQuotaParams, companyId?: string): ScopedResourceAllocation {
    return this.getRuntime(companyId).hierarchy.allocateQuota(params);
  }

  public reclaimHierarchyQuota(params: ReclaimQuotaParams, companyId?: string): void {
    this.getRuntime(companyId).hierarchy.reclaimQuota(params);
  }

  public getScopedResource(scope: HierarchyScope, resourceId: string, companyId?: string): ScopedResourceAllocation | undefined {
    return this.getRuntime(companyId).hierarchy.getScopedResource(scope, resourceId);
  }

  public listScopedResources(scope: HierarchyScope, companyId?: string): ScopedResourceAllocation[] {
    return this.getRuntime(companyId).hierarchy.listScopedResources(scope);
  }

  public bindHierarchyRole(params: BindRoleParams, companyId?: string): ScopedRoleBinding {
    return this.getRuntime(companyId).hierarchy.bindRole(params);
  }

  public isHierarchyActionPermitted(actorId: string, actionName: string, scope: HierarchyScope, companyId?: string): boolean {
    return this.getRuntime(companyId).hierarchy.isActionPermitted(actorId, actionName, scope);
  }

  public getScopedEventBus(companyId?: string): ScopedHierarchyEventBus {
    return this.getRuntime(companyId).hierarchy.scopedEventBus;
  }

  public subscribeHierarchyScope(
    filter: EventScopeFilter,
    handler: (event: ScopedHierarchyEvent) => void,
    companyId?: string
  ): () => void {
    return this.getRuntime(companyId).hierarchy.subscribeScope(filter, handler);
  }
}

export const runtimeService = EconaraRuntimeService.getInstance();
