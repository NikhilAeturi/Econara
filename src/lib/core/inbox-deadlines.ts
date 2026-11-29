import { operationalWindow } from "./operational-window";
import { inboxPolicy, findPolicy, quiet, type InboxPolicy } from "./inbox-policy";
import { buildStatePath } from "../hierarchy/state-paths";
import { CoreError } from "./authority";
import { hashCanonical } from "../crypto/hasher";
import type { LedgerEntry } from "../crypto/ledger";
import type { BilateralCommitment, ExecutableContract } from "../contracts/types";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";

export const deadlinePhases = ["commitment_due", "commitment_missed", "commitment_escalated"] as const;
export type DeadlinePhase = typeof deadlinePhases[number];
const eventType = "CORE_INBOX_DEADLINE";
interface Escalation {
  id: string; sourceId: string; kind: "approval_escalated" | "recovery_escalated"; scope: HierarchyScope; createdAt: string;
}

export interface DeadlineInboxEvent {
  id: string;
  phase: DeadlinePhase;
  contractId: string;
  termId: string;
  dueDate: string;
  effectiveAt: string;
  recordedAt: string;
  scope: HierarchyScope;
}

export function commitmentScope(companyId: string, contract: ExecutableContract): HierarchyScope | undefined {
  const metadata = contract.metadata;
  if (metadata?.coreCommitment !== true || metadata.companyId !== companyId) return;
  const workspaceId = typeof metadata.workspaceId === "string" ? metadata.workspaceId : undefined;
  const projectId = typeof metadata.projectId === "string" ? metadata.projectId : undefined;
  if (projectId && !workspaceId) return;
  return {
    companyId, level: projectId ? "project" : workspaceId ? "workspace" : "company",
    ...(workspaceId && { workspaceId }), ...(projectId && { projectId }),
  };
}

export function deadlineRelevant(contract: ExecutableContract, term: BilateralCommitment): boolean {
  return !contract.replacementContractId && term.status !== "fulfilled" && (
    ["draft", "proposed", "countersigned", "active"].includes(contract.state) ||
    ["deadline_expired", "deadline_breached"].includes(String(contract.closedReason)) &&
      ["expired", "breached", "disputed"].includes(contract.state)
  );
}

export class InboxDeadlines {
  private readonly events = new Map<string, DeadlineInboxEvent>();
  private anomalyWindow = 0;
  private readonly anomalies = new Map<string, { id: string; scope: HierarchyScope; createdAt: string; metric: string; observed: number; upper: number }>();
  public listAnomalies() { return [...this.anomalies.values()]; }
  private readonly policies = new Map<string, { policy: InboxPolicy; revision: number }>();
  private readonly escalations = new Map<string, Escalation>();
  public policy(scope: HierarchyScope) { return findPolicy(this.policies, scope); }
  public listEscalations() { return Array.from(this.escalations.values()); }
  public async setPolicy(scope: HierarchyScope, actorId: string, policy: InboxPolicy, expected: number) {
    if (this.policy(scope).revision !== expected) throw new CoreError("The policy has changed. Reload the current settings.", 409);
    const entry = await this.runtime.ledger.appendDurable("CORE_INBOX_POLICY", { scope, actorId, policy, revision: expected + 1 });
    this.replay(entry);
    return this.policy(scope);
  }
  private running = false;
  private timer?: ReturnType<typeof setInterval>;
  private reconciliation?: Promise<void>;

  constructor(private readonly runtime: ManagedCompanyRuntime) {}

  public replay(entry: LedgerEntry): void {
    if (entry.type === "CORE_METRIC_WINDOW_EVALUATED") {
      const through = Number(entry.payload.through);
      if (!Number.isSafeInteger(through) || through <= 0 || through % 300_000 !== 0) {
        throw new Error("Invalid operational reporting checkpoint.");
      }
      this.anomalyWindow = Math.max(this.anomalyWindow, through);
      return;
    }
    if (entry.type === "CORE_METRIC_ANOMALY") {
      const event = entry.payload.notice as ReturnType<InboxDeadlines["listAnomalies"]>[number];
      this.anomalies.set(event.id, event);
      return;
    }
    if (entry.type === "CORE_INBOX_POLICY") {
      this.policies.set(buildStatePath(entry.payload.scope as HierarchyScope), { policy: inboxPolicy.parse(entry.payload.policy), revision: Number(entry.payload.revision) });
      return;
    }
    if (entry.type === "CORE_INBOX_ESCALATED") {
      const event = entry.payload.event as Escalation;
      this.escalations.set(event.id, event);
      return;
    }
    if (entry.type !== eventType) return;
    const event = entry.payload.event as DeadlineInboxEvent | undefined;
    if (!event || event.scope.companyId !== this.runtime.companyId || !deadlinePhases.includes(event.phase)) {
      throw new Error("Invalid commitment deadline event during recovery.");
    }
    this.events.set(event.id, structuredClone(event));
  }

  public clear(): void {
    this.events.clear(); this.escalations.clear(); this.policies.clear(); this.anomalies.clear(); this.anomalyWindow = 0;
  }

  public list(): DeadlineInboxEvent[] {
    return [...this.events.values()].map((event) => structuredClone(event));
  }

  public async start(): Promise<void> {
    this.running = true;
    await this.synchronize();
    if (!this.running) return;
    this.timer ??= setInterval(() => {
      void this.synchronize().catch((error) => console.error("Commitment deadlines could not be processed.", error));
    }, 30_000);
    this.timer.unref();
  }

  public async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.reconciliation;
  }

  public synchronize(): Promise<void> {
    this.reconciliation ??= this.runtime.resourceOperations.transact(async () => {
      const now = Date.now();
      await this.runtime.contracts.enforceDeadlines(now);
      await this.recordAnomalies(now);
      for (const contract of this.runtime.contracts.listContracts()) {
        const scope = commitmentScope(this.runtime.companyId, contract);
        if (!scope) continue;
        const { policy } = this.policy(scope);
        for (const term of contract.commitments) {
          if (!deadlineRelevant(contract, term)) continue;
          const due = Date.parse(term.dueDate);
          if (now >= due) {
            await this.record(scope, contract, term, "commitment_missed", due);
            if (now >= due + policy.escalateMinutes * 60_000) await this.record(scope, contract, term, "commitment_escalated", due + policy.escalateMinutes * 60_000);
          } else if (!quiet(policy, now) && now >= due - policy.reminderMinutes * 60_000) {
            await this.record(scope, contract, term, "commitment_due", Math.max(due - policy.reminderMinutes * 60_000, Date.parse(contract.createdAt)));
          }
        }
      }
      for (const op of this.runtime.resourceOperations.list()) {
        if (op.status === "requested") await this.escalate("approval_escalated", op.scope, op.id, op.createdAt, now);
      }
      for (const run of this.runtime.workflows.listExecutions(run => !!run.scope && (run.state === "failed" || (run.state === "paused" && !!run.error)))) {
        const since = Object.values(run.tasks).flatMap(t => t.error && t.completedAt ? [t.completedAt] : []).sort().at(-1) ??
          run.lastRecovery?.requestedAt ?? run.completedAt ?? run.startedAt;
        await this.escalate("recovery_escalated", run.scope!, run.workflowId, since, now);
      }
    }).finally(() => { this.reconciliation = undefined; });
    return this.reconciliation;
  }

  private async recordAnomalies(now: number) {
    const period = 300_000;
    const boundary = Math.floor(now / period) * period;
    if (boundary <= this.anomalyWindow) return;
    const entries = this.runtime.ledger.getEntries({ from: new Date(this.anomalyWindow), to: new Date(boundary - 1),
      types: ["FILE_OCC_CONFLICT", "OPERATION_OCC_CONFLICT", "OPERATION_COMPENSATED", "WORKFLOW_CHECKPOINT", "WORKFLOW_DLQ_ENQUEUED"] });
    const windows = new Map<number, Map<string, HierarchyScope>>();
    for (const entry of entries) {
      const payload = entry.payload;
      if (entry.type === "WORKFLOW_CHECKPOINT" && payload.state !== "compensated") continue;
      const scope: HierarchyScope | undefined = entry.type.startsWith("WORKFLOW_")
        ? this.runtime.workflows.getExecution(String(payload.workflowId))?.scope
        : { companyId: this.runtime.companyId, level: payload.projectId ? "project" : payload.workspaceId ? "workspace" : "company",
            workspaceId: payload.workspaceId as string | undefined, projectId: payload.projectId as string | undefined };
      if (!scope) continue;
      const end = (Math.floor(Date.parse(entry.timestamp) / period) + 1) * period;
      const scopes = windows.get(end) ?? new Map<string, HierarchyScope>();
      scopes.set(buildStatePath(scope), scope);
      windows.set(end, scopes);
    }
    for (const [end, scopes] of windows) {
      for (const [path, scope] of scopes) {
        const runs = this.runtime.workflows.listExecutions(run => !!run.scope && buildStatePath(run.scope) === path);
        const view = operationalWindow(this.runtime, scope, false, 5, new Date(end - 1), new Set(runs.map(run => run.workflowId)), () => true);
        for (const band of view.bands) {
          if (!band.unusual || band.upper === null) continue;
          const id = "anomaly:" + hashCanonical([path, end, band.metric]);
          if (this.anomalies.has(id)) continue;
          const notice = { id, scope, createdAt: new Date(end).toISOString(), metric: band.metric, observed: view[band.metric], upper: band.upper };
          this.replay(await this.runtime.ledger.appendDurable("CORE_METRIC_ANOMALY", { scope, notice }));
        }
      }
    }
    // Checkpoint after the notices so a crash can retry each deterministic notice safely.
    if (windows.size) await this.runtime.ledger.appendDurable("CORE_METRIC_WINDOW_EVALUATED", { through: boundary });
    this.anomalyWindow = boundary;
  }

  private async escalate(kind: Escalation["kind"], scope: HierarchyScope, sourceId: string, since: string, now: number) {
    const { policy } = this.policy(scope);
    const delay = kind === "approval_escalated" ? policy.approvalMinutes : policy.recoveryMinutes;
    if (now < Date.parse(since) + delay * 60000) return;
    const id = kind + ":" + hashCanonical([sourceId, since]);
    if (this.escalations.has(id)) return;
    const event: Escalation = { id, scope, sourceId, kind, createdAt: new Date(now).toISOString() };
    this.replay(await this.runtime.ledger.appendDurable("CORE_INBOX_ESCALATED", { scope, event }));
  }

  private async record(scope: HierarchyScope, contract: ExecutableContract, term: BilateralCommitment, phase: DeadlinePhase, at: number) {
    const id = `${phase}:${hashCanonical([contract.id, term.id, term.dueDate])}`;
    if (this.events.has(id)) return;
    const event: DeadlineInboxEvent = {
      id, phase, scope, contractId: contract.id, termId: term.id, dueDate: term.dueDate,
      effectiveAt: new Date(at).toISOString(), recordedAt: new Date().toISOString(),
    };
    const entry = await this.runtime.ledger.appendDurable(eventType, { ...scope, event });
    this.replay(entry);
  }
}
