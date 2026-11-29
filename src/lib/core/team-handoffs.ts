import { randomUUID } from "node:crypto";
import { hashCanonical } from "../crypto/hasher";
import type { LedgerEntry } from "../crypto/ledger";
import type { ActorIdentity } from "../identity/types";
import { scopeContains } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { OPERATOR_ACTOR_ID } from "../api/operator-session";
import { can, CoreError, requirePermission, type Principal } from "./authority";
import { handoffEventTypes, handoffNextStepLimit, type HandoffPerson, type HandoffScope,
  type HandoffStatus, type HandoffView, type TeamHandoff } from "./handoff-types";

type Action = keyof typeof handoffEventTypes;
type Command =
  | { action: "create"; recipientId: string; nextStep: string }
  | { action: "complete" | "cancel"; id: string };
type HistoryBase = HandoffScope & { actorId: string; actorName: string; handoffId: string; idempotencyKey: string; digest: string };
type Creation = HistoryBase & { recipientId: string; recipientName: string; nextStep: string };

export class TeamHandoffStore {
  private readonly records = new Map<string, TeamHandoff>();
  private readonly commands = new Map<string, { digest: string; handoffId: string }>();

  constructor(private readonly runtime: ManagedCompanyRuntime) {}

  public clear(): void {
    this.records.clear();
    this.commands.clear();
  }

  private visible(actor: Principal, handoff: TeamHandoff, scope: HierarchyScope, view: HandoffView): boolean {
    const personMatches = (view !== "sent" && handoff.recipient.id === actor.actorId) ||
      (view !== "assigned" && handoff.author.id === actor.actorId);
    return personMatches && scopeContains(scope, handoff.scope) &&
      (scope.level === "company" || scope.level === handoff.scope.level) &&
      this.hasAccess(actor, handoff.scope);
  }

  public listVisible(actor: Principal, scope: HierarchyScope, view: HandoffView = "mine", status?: HandoffStatus): TeamHandoff[] {
    return Array.from(this.records.values()).filter((record) =>
      (!status || status === record.status) && this.visible(actor, record, scope, view))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
      .map((record) => structuredClone(record));
  }

  public getVisible(actor: Principal, scope: HierarchyScope, id: string): TeamHandoff | undefined {
    const record = this.records.get(id);
    if (record && this.visible(actor, record, scope, "mine")) return structuredClone(record);
  }

  public isOpenScope(scope: HierarchyScope): scope is HandoffScope {
    return scope.level !== "company" && Boolean(scope.workspaceId && this.runtime.hierarchy.getWorkspace(scope.workspaceId)?.status === "active") &&
      (!scope.projectId || this.runtime.hierarchy.getProject(scope.projectId)?.status === "active");
  }

  public recipients(actor: Principal, scope: HierarchyScope): HandoffPerson[] {
    if (actor.operator || !this.isOpenScope(scope) || !this.hasAccess(actor, scope)) return [];
    return this.runtime.identity.listActors()
      .filter((candidate) => candidate.actorId !== actor.actorId && this.recipientHasAccess(candidate, scope))
      .map(({ actorId, name }) => ({ id: actorId, name }))
      .sort((first, second) => first.name.localeCompare(second.name) || first.id.localeCompare(second.id));
  }

  /** Called within the same transaction as authentication and role mutations. */
  public async mutate(actor: Principal, scope: HierarchyScope, command: Command, key: string): Promise<TeamHandoff> {
    if (scope.level === "company") throw new CoreError("Open a workspace or project to change a handoff.", 400);
    if (!this.hasAccess(actor, scope)) throw new CoreError("A named team member with scope access is required.", 403);
    requirePermission(this.runtime, actor, "core:view", scope);
    if (command.action === "create" && (!command.nextStep.trim() || command.nextStep.length > handoffNextStepLimit)) {
      throw new CoreError("Enter a concise next step for this handoff.", 400);
    }
    const digest = this.commandDigest(scope, command);
    const duplicate = this.commands.get(this.commandKey(actor.actorId, key));
    if (duplicate) {
      if (duplicate.digest !== digest) throw new CoreError("This request key was already used for a different command.", 409);
      const record = this.getVisible(actor, scope, duplicate.handoffId);
      if (!record) throw new CoreError("Handoff not found in this scope.", 404);
      return record;
    }

    const metadata = { ...scope, actorId: actor.actorId, actorName: actor.name, idempotencyKey: key, digest };
    if (command.action === "create") {
      if (!this.isOpenScope(scope)) throw new CoreError("This scope is no longer open for handoffs.", 409);
      const { recipientId, nextStep } = command;
      const recipient = this.runtime.identity.getActor(recipientId);
      if (recipientId === actor.actorId || !recipient || !this.recipientHasAccess(recipient, scope)) {
        throw new CoreError("Choose another team member who can open this scope.", 400);
      }
      const handoffId = randomUUID();
      return this.record("create", { ...metadata, level: scope.level, handoffId, recipientId,
        recipientName: recipient.name, nextStep });
    }

    const current = this.getVisible(actor, scope, command.id);
    if (!current) throw new CoreError("Handoff not found in this scope.", 404);
    const responsible = command.action === "complete" ? current.recipient : current.author;
    if (responsible.id !== actor.actorId) {
      throw new CoreError(command.action === "complete" ? "Only the recipient can complete this handoff." :
        "Only the author can cancel this handoff.", 403);
    }
    if (current.status !== "open") throw new CoreError("This handoff has already been closed.", 409);
    return this.record(command.action, { ...metadata, level: scope.level, handoffId: current.id });
  }

  public replay(entry: LedgerEntry): void {
    const type = entry.type;
    if (type !== handoffEventTypes.create && type !== handoffEventTypes.complete && type !== handoffEventTypes.cancel) return;
    const event = entry.payload as unknown as Creation;
    const { companyId, workspaceId, projectId, level, actorId, actorName, handoffId, idempotencyKey, digest } = event;
    const scope: HandoffScope = { companyId, workspaceId, projectId, level };
    const key = this.commandKey(actorId, idempotencyKey);
    const current = this.records.get(handoffId);
    const person = { id: actorId, name: actorName };
    if (companyId !== this.runtime.companyId || !workspaceId || (level !== "workspace" && level !== "project") ||
        (level === "project") !== Boolean(projectId) || !actorId || typeof actorName !== "string" || !handoffId ||
        !idempotencyKey || this.commands.has(key)) throw new Error("Invalid team handoff event during recovery.");

    if (type === handoffEventTypes.create) {
      const { recipientId, recipientName, nextStep } = event;
      if (current || !recipientId || recipientId === actorId || typeof recipientName !== "string" ||
          typeof nextStep !== "string" || !nextStep.trim() || nextStep.length > handoffNextStepLimit ||
          digest !== this.commandDigest(scope, { action: "create", recipientId, nextStep })) {
        throw new Error("Invalid team handoff assignment during recovery.");
      }
      this.records.set(handoffId, {
        id: handoffId, scope, nextStep, author: person, recipient: { id: recipientId, name: recipientName },
        status: "open", createdAt: entry.timestamp, updatedAt: entry.timestamp,
      });
    } else {
      const action = type === handoffEventTypes.complete ? "complete" : "cancel";
      const expectedActor = action === "complete" ? current?.recipient.id : current?.author.id;
      if (!current || current.status !== "open" || expectedActor !== actorId ||
          !scopeContains(scope, current.scope) || scope.level !== current.scope.level ||
          digest !== this.commandDigest(scope, { action, id: handoffId })) {
        throw new Error("Invalid team handoff decision during recovery.");
      }
      this.records.set(handoffId, { ...current, updatedAt: entry.timestamp,
        status: action === "complete" ? "completed" : "cancelled", closedBy: person });
    }
    this.commands.set(key, { digest, handoffId });
  }

  private async record(action: Action, event: HistoryBase | Creation): Promise<TeamHandoff> {
    const entry = await this.runtime.ledger.appendDurable(handoffEventTypes[action], { ...event });
    this.replay(entry);
    return structuredClone(this.records.get(event.handoffId)!);
  }

  private hasAccess(actor: Principal, scope: HierarchyScope): boolean {
    const identity = this.runtime.identity.getActor(actor.actorId);
    return !actor.operator && Boolean(identity && !identity.offboardedAt &&
      (identity.category === "human" || identity.category === "agent")) && can(this.runtime, actor, "core:view", scope);
  }

  private recipientHasAccess(identity: ActorIdentity, scope: HierarchyScope): boolean {
    if (identity.actorId === OPERATOR_ACTOR_ID || (identity.category !== "human" && identity.category !== "agent") ||
        identity.offboardedAt) return false;
    return can(this.runtime, {
      actorId: identity.actorId, companyId: this.runtime.companyId, name: identity.name,
      category: identity.category, roles: identity.assignedRoles, operator: false,
    }, "core:view", scope);
  }

  private commandKey(actorId: string, key: string) {
    return JSON.stringify([actorId, key]);
  }

  private commandDigest(scope: HierarchyScope, command: Command) {
    const { companyId, workspaceId, projectId, level } = scope;
    return hashCanonical({ scope: { companyId, workspaceId, projectId, level }, command });
  }
}
