import { z } from "zod";
import {
  Company,
  Workspace,
  Project,
  ProjectChannelConfig,
  ProjectChannelConfigSchema,
  DEFAULT_PROJECT_CHANNELS,
  HierarchyScope,
  CreateWorkspaceInput,
  UpdateWorkspaceInput,
  CreateProjectInput,
  UpdateProjectInput,
  WorkspaceSchema,
  ProjectSchema,
  ScopedResourceAllocation,
  AllocateQuotaParams,
  ReclaimQuotaParams,
  ReserveScopedCapacityParams,
  ReleaseScopedCapacityParams,
  ScopedRoleBinding,
  BindRoleParams,
  ScopedHierarchyEvent,
  EventScopeFilter,
} from "./types";
import {
  HierarchyNotFoundError,
  HierarchyValidationError,
  HierarchyConflictError,
} from "./errors";
import { buildStatePath, parseStatePath, isPathInScope } from "./state-paths";
import { HierarchyQuotaEngine } from "./quota-engine";
import { CapBACAttenuationEngine } from "./capbac-attenuation";
import { ScopedHierarchyEventBus } from "./event-bus";
import { RoleGraph } from "../identity/role-graph";
import { WorldModel } from "../runtime/world-model";
import { CryptographicLedger, type LedgerEntry } from "../crypto/ledger";
import { RuntimeEventBus } from "../runtime/events";
import { IdentityAuthorityEngine } from "../identity/identity-authority-engine";
import { StateFootprintTracker } from "../runtime/state-footprint";

export interface HierarchyEngineDependencies {
  worldModel?: WorldModel;
  ledger?: CryptographicLedger;
  eventBus?: RuntimeEventBus;
  identity?: IdentityAuthorityEngine;
  footprintTracker?: StateFootprintTracker;
}

export class HierarchyEngine {
  public readonly companyId: string;
  public readonly quotaEngine: HierarchyQuotaEngine;
  public readonly attenuationEngine: CapBACAttenuationEngine;
  public readonly scopedEventBus: ScopedHierarchyEventBus;

  private workspaces = new Map<string, Workspace>();
  private projects = new Map<string, Project>();
  private internalState = new Map<string, unknown>();

  private readonly worldModel?: WorldModel;
  private readonly ledger?: CryptographicLedger;
  private readonly baseBus?: RuntimeEventBus;

  constructor(companyId: string, dependencies: HierarchyEngineDependencies = {}) {
    this.companyId = companyId;
    this.worldModel = dependencies.worldModel;
    this.ledger = dependencies.ledger;
    this.baseBus = dependencies.eventBus;

    this.quotaEngine = new HierarchyQuotaEngine(companyId, this.worldModel);
    const roleGraph = dependencies.identity?.roleGraph ?? new RoleGraph(companyId);
    this.attenuationEngine = new CapBACAttenuationEngine(roleGraph, (actorId) => Boolean(dependencies.identity?.isOffboarded?.(actorId)));
    this.scopedEventBus = new ScopedHierarchyEventBus(this.baseBus);
  }

  // ── Workspaces ──

  /**
   * Creates a new business unit / operational domain Workspace container.
   */
  public createWorkspace(input: CreateWorkspaceInput, actorId?: string): Workspace {
    if (!input.name || input.name.trim().length === 0) {
      throw new HierarchyValidationError("Workspace name is required and cannot be empty", { input });
    }

    const slug = (input.slug || input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")).toLowerCase();
    const id = input.id || `ws-${slug}`;

    // Verify ID uniqueness
    if (this.workspaces.has(id)) {
      throw new HierarchyConflictError(`Workspace with ID '${id}' already exists`, { id });
    }

    // Verify slug uniqueness within company
    for (const ws of this.workspaces.values()) {
      if (ws.slug === slug) {
        throw new HierarchyConflictError(`Workspace with slug '${slug}' already exists in company`, { slug });
      }
    }

    const now = new Date().toISOString();
    const workspaceData = {
      id,
      companyId: this.companyId,
      name: input.name.trim(),
      slug,
      description: input.description ?? "",
      status: "active" as const,
      installedApps: input.installedApps ?? [],
      createdAt: now,
      updatedAt: now,
      metadata: input.metadata,
    };

    const validated = WorkspaceSchema.parse(workspaceData) as Workspace;
    this.workspaces.set(id, validated);

    // Append to ledger if present
    if (this.ledger) {
      this.ledger.append("workspace_created", {
        actorId,
        companyId: this.companyId,
        workspaceId: id,
        name: validated.name,
        slug: validated.slug,
        workspace: validated,
      });
    }

    // Emit event
    this.scopedEventBus.emit({
      eventId: `evt-ws-${id}-${Date.now()}`,
      type: "workspace_created",
      companyId: this.companyId,
      workspaceId: id,
      timestamp: now,
      payload: { workspace: validated },
    });

    return validated;
  }

  public getWorkspace(workspaceId: string): Workspace | undefined {
    return this.workspaces.get(workspaceId);
  }

  public getWorkspaceBySlug(slug: string): Workspace | undefined {
    const cleanSlug = slug.toLowerCase();
    for (const ws of this.workspaces.values()) {
      if (ws.slug === cleanSlug) return ws;
    }
    return undefined;
  }

  public listWorkspaces(): Workspace[] {
    return Array.from(this.workspaces.values());
  }

  public updateWorkspace(workspaceId: string, input: UpdateWorkspaceInput, actorId?: string): Workspace {
    const ws = this.workspaces.get(workspaceId);
    if (!ws) {
      throw new HierarchyNotFoundError("Workspace", workspaceId);
    }

    const updated: Workspace = {
      ...ws,
      name: input.name ?? ws.name,
      description: input.description ?? ws.description,
      status: input.status ?? ws.status,
      installedApps: input.installedApps ?? ws.installedApps,
      metadata: input.metadata ? { ...ws.metadata, ...input.metadata } : ws.metadata,
      updatedAt: new Date().toISOString(),
    };

    const validated = WorkspaceSchema.parse(updated) as Workspace;
    this.workspaces.set(workspaceId, validated);
    this.ledger?.append("workspace_updated", { workspace: validated, actorId });
    return validated;
  }

  public deleteWorkspace(workspaceId: string): void {
    if (!this.workspaces.has(workspaceId)) {
      throw new HierarchyNotFoundError("Workspace", workspaceId);
    }
    // Delete child projects
    for (const [projId, proj] of this.projects.entries()) {
      if (proj.workspaceId === workspaceId) {
        this.projects.delete(projId);
      }
    }
    this.workspaces.delete(workspaceId);
    this.ledger?.append("workspace_deleted", { workspaceId });
  }

  // ── Projects ──

  /**
   * Creates a new focused multiplayer mission space Project container.
   * Rejects if parent workspace does not exist.
   */
  public createProject(input: CreateProjectInput, actorId?: string): Project {
    if (!input.name || input.name.trim().length === 0) {
      throw new HierarchyValidationError("Project name is required and cannot be empty", { input });
    }
    if (!input.workspaceId) {
      throw new HierarchyValidationError("Parent workspaceId is required to create project", { input });
    }

    // Verify parent workspace exists
    const parentWs = this.workspaces.get(input.workspaceId);
    if (!parentWs) {
      throw new HierarchyNotFoundError("Parent workspace", input.workspaceId);
    }

    const slug = (input.slug || input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")).toLowerCase();
    const id = input.id || `proj-${slug}`;

    if (this.projects.has(id)) {
      throw new HierarchyConflictError(`Project with ID '${id}' already exists`, { id });
    }

    // Verify slug uniqueness within workspace
    for (const proj of this.projects.values()) {
      if (proj.workspaceId === input.workspaceId && proj.slug === slug) {
        throw new HierarchyConflictError(`Project with slug '${slug}' already exists in workspace '${input.workspaceId}'`, { slug });
      }
    }

    // Default channels (all 6 standard primitives)
    const channels: ProjectChannelConfig[] = input.channels && input.channels.length > 0
      ? input.channels
      : DEFAULT_PROJECT_CHANNELS.map((ch) => ({
          ...ch,
          id: `${ch.id}-${id}`,
        }));

    const now = new Date().toISOString();
    const projectData = {
      id,
      workspaceId: input.workspaceId,
      companyId: this.companyId,
      name: input.name.trim(),
      slug,
      description: input.description ?? "",
      status: "active" as const,
      health: "healthy" as const,
      channels,
      createdAt: now,
      updatedAt: now,
      metadata: input.metadata,
    };

    const validated = ProjectSchema.parse(projectData) as Project;
    this.projects.set(id, validated);

    if (this.ledger) {
      this.ledger.append("project_created", {
        actorId,
        companyId: this.companyId,
        workspaceId: validated.workspaceId,
        projectId: id,
        name: validated.name,
        slug: validated.slug,
        project: validated,
      });
    }

    this.scopedEventBus.emit({
      eventId: `evt-proj-${id}-${Date.now()}`,
      type: "project_created",
      companyId: this.companyId,
      workspaceId: validated.workspaceId,
      projectId: id,
      timestamp: now,
      payload: { project: validated },
    });

    return validated;
  }

  public getProject(projectId: string): Project | undefined {
    return this.projects.get(projectId);
  }

  public getProjectBySlug(workspaceId: string, slug: string): Project | undefined {
    const cleanSlug = slug.toLowerCase();
    for (const proj of this.projects.values()) {
      if (proj.workspaceId === workspaceId && proj.slug === cleanSlug) {
        return proj;
      }
    }
    return undefined;
  }

  public listProjects(workspaceId?: string): Project[] {
    const all = Array.from(this.projects.values());
    if (workspaceId) {
      return all.filter((p) => p.workspaceId === workspaceId);
    }
    return all;
  }

  public updateProject(projectId: string, input: UpdateProjectInput, actorId?: string): Project {
    const proj = this.projects.get(projectId);
    if (!proj) {
      throw new HierarchyNotFoundError("Project", projectId);
    }

    const updated: Project = {
      ...proj,
      name: input.name ?? proj.name,
      description: input.description ?? proj.description,
      status: input.status ?? proj.status,
      health: input.health ?? proj.health,
      channels: input.channels ?? proj.channels,
      metadata: input.metadata ? { ...proj.metadata, ...input.metadata } : proj.metadata,
      updatedAt: new Date().toISOString(),
    };

    const validated = ProjectSchema.parse(updated) as Project;
    this.projects.set(projectId, validated);
    this.ledger?.append("project_updated", { project: validated, actorId });
    return validated;
  }

  public deleteProject(projectId: string): void {
    if (!this.projects.has(projectId)) {
      throw new HierarchyNotFoundError("Project", projectId);
    }
    this.projects.delete(projectId);
    this.ledger?.append("project_deleted", { projectId });
  }

  // ── Project Channel Management & Discord-Style Configuration ──

  public findProject(idOrSlug: string): Project | undefined {
    const direct = this.projects.get(idOrSlug);
    if (direct) return direct;
    const clean = idOrSlug.toLowerCase();
    const matches = Array.from(this.projects.values()).filter((project) => project.slug === clean);
    return matches.length === 1 ? matches[0] : undefined;
  }

  public getProjectChannels(projectIdOrSlug: string): ProjectChannelConfig[] {
    const proj = this.findProject(projectIdOrSlug);
    if (!proj) {
      throw new HierarchyNotFoundError("Project", projectIdOrSlug);
    }
    return [...proj.channels].sort((a, b) => a.order - b.order);
  }

  public updateProjectChannels(projectIdOrSlug: string, channels: ProjectChannelConfig[], actorId?: string): Project {
    const proj = this.findProject(projectIdOrSlug);
    if (!proj) {
      throw new HierarchyNotFoundError("Project", projectIdOrSlug);
    }

    const validatedChannels = z.array(ProjectChannelConfigSchema).parse(channels);

    // Check duplicate slugs or IDs
    const slugs = new Set<string>();
    const ids = new Set<string>();
    for (const ch of validatedChannels) {
      if (slugs.has(ch.slug)) {
        throw new HierarchyValidationError(`Duplicate channel slug: ${ch.slug}`);
      }
      if (ids.has(ch.id)) {
        throw new HierarchyValidationError(`Duplicate channel id: ${ch.id}`);
      }
      slugs.add(ch.slug);
      ids.add(ch.id);
    }

    // Sort by order and normalize order indices
    const normalized = [...validatedChannels]
      .sort((a, b) => a.order - b.order)
      .map((ch, idx) => ({ ...ch, order: idx }));

    const updated: Project = {
      ...proj,
      channels: normalized,
      updatedAt: new Date().toISOString(),
    };

    const validated = ProjectSchema.parse(updated) as Project;
    this.projects.set(proj.id, validated);

    if (this.ledger) {
      this.ledger.append("project_channels_updated", {
        actorId,
        companyId: this.companyId,
        workspaceId: proj.workspaceId,
        projectId: proj.id,
        channelsCount: normalized.length,
        project: validated,
        timestamp: updated.updatedAt,
      });
    }

    this.scopedEventBus.emit({
      eventId: `evt-proj-chan-${proj.id}-${Date.now()}`,
      type: "project_channels_updated",
      companyId: this.companyId,
      workspaceId: proj.workspaceId,
      projectId: proj.id,
      timestamp: updated.updatedAt,
      payload: { channels: normalized },
    });

    return validated;
  }

  public toggleChannel(projectIdOrSlug: string, channelIdOrSlug: string, enabled?: boolean, actorId?: string): Project {
    const proj = this.findProject(projectIdOrSlug);
    if (!proj) {
      throw new HierarchyNotFoundError("Project", projectIdOrSlug);
    }

    const cleanTarget = channelIdOrSlug.toLowerCase();
    const channelIdx = proj.channels.findIndex(
      (ch) => ch.id.toLowerCase() === cleanTarget || ch.slug.toLowerCase() === cleanTarget
    );

    if (channelIdx === -1) {
      throw new HierarchyNotFoundError("Channel", channelIdOrSlug);
    }

    const currentChannel = proj.channels[channelIdx];
    const newEnabled = enabled !== undefined ? enabled : !currentChannel.enabled;

    const newChannels = proj.channels.map((ch, idx) =>
      idx === channelIdx ? { ...ch, enabled: newEnabled } : ch
    );

    return this.updateProjectChannels(proj.id, newChannels, actorId);
  }

  public reorderChannels(projectIdOrSlug: string, channelIdsOrSlugs: string[], actorId?: string): Project {
    const proj = this.findProject(projectIdOrSlug);
    if (!proj) {
      throw new HierarchyNotFoundError("Project", projectIdOrSlug);
    }

    const cleanTargets = channelIdsOrSlugs.map((s) => s.toLowerCase());
    const existing = [...proj.channels];

    const ordered: ProjectChannelConfig[] = [];
    for (const target of cleanTargets) {
      const idx = existing.findIndex(
        (ch) => ch.id.toLowerCase() === target || ch.slug.toLowerCase() === target
      );
      if (idx !== -1) {
        ordered.push(existing[idx]);
        existing.splice(idx, 1);
      }
    }
    // Append any remaining channels
    ordered.push(...existing);

    const reindexed = ordered.map((ch, idx) => ({ ...ch, order: idx }));
    return this.updateProjectChannels(proj.id, reindexed, actorId);
  }

  public configureChannel(
    projectIdOrSlug: string,
    channelIdOrSlug: string,
    updates: Partial<ProjectChannelConfig>,
    actorId?: string,
  ): Project {
    const proj = this.findProject(projectIdOrSlug);
    if (!proj) {
      throw new HierarchyNotFoundError("Project", projectIdOrSlug);
    }

    const cleanTarget = channelIdOrSlug.toLowerCase();
    const channelIdx = proj.channels.findIndex(
      (ch) => ch.id.toLowerCase() === cleanTarget || ch.slug.toLowerCase() === cleanTarget
    );

    if (channelIdx === -1) {
      throw new HierarchyNotFoundError("Channel", channelIdOrSlug);
    }

    const newChannels = proj.channels.map((ch, idx) =>
      idx === channelIdx ? { ...ch, ...updates } : ch
    );

    return this.updateProjectChannels(proj.id, newChannels, actorId);
  }

  // ── Scoped Resource Quotas & Allocations ──

  public allocateQuota(params: AllocateQuotaParams): ScopedResourceAllocation {
    const allocation = this.quotaEngine.allocateQuota(params);
    this.ledger?.append("hierarchy_quota_allocated", { ...params.targetScope, params });
    return allocation;
  }

  public reclaimQuota(params: ReclaimQuotaParams): void {
    this.quotaEngine.reclaimQuota(params);
    this.ledger?.append("hierarchy_quota_reclaimed", { ...params.targetScope, params });
  }

  public getScopedResource(
    scope: HierarchyScope,
    resourceId: string
  ): ScopedResourceAllocation | undefined {
    return this.quotaEngine.getScopedResource(scope, resourceId);
  }

  public listScopedResources(scope: HierarchyScope): ScopedResourceAllocation[] {
    return this.quotaEngine.listScopedResources(scope);
  }

  public reserveScopedCapacity(params: ReserveScopedCapacityParams): { reservationId: string; amount: number } {
    return this.quotaEngine.reserveScopedCapacity(params);
  }

  public releaseScopedCapacity(params: ReleaseScopedCapacityParams): void {
    this.quotaEngine.releaseScopedCapacity(params);
  }

  public verifyHierarchyConservation(resourceId?: string): boolean {
    return this.quotaEngine.verifyHierarchyConservation(resourceId);
  }

  // ── CapBAC Role Scoping & Attenuation ──

  public bindRole(params: BindRoleParams): ScopedRoleBinding {
    const binding = this.attenuationEngine.bindRole(params);
    this.ledger?.append("hierarchy_role_bound", { ...binding.scope, binding });
    return binding;
  }

  public revokeRole(bindingId: string, actorId?: string): void {
    const binding = this.attenuationEngine.listRoleBindings().find((item) => item.bindingId === bindingId);
    this.attenuationEngine.revokeRole(bindingId);
    if (binding) this.ledger?.append("hierarchy_role_revoked", { ...binding.scope, bindingId, actorId, subjectActorId: binding.actorId });
  }

  public listRoleBindings(actorId?: string, scope?: HierarchyScope): ScopedRoleBinding[] {
    return this.attenuationEngine.listRoleBindings(actorId, scope);
  }

  public applyOffboarding(actorId: string): void {
    this.attenuationEngine.revokeActorRoles(actorId);
  }

  public isActionPermitted(actorId: string, actionName: string, scope: HierarchyScope): boolean {
    return this.attenuationEngine.isActionPermitted(actorId, actionName, scope);
  }

  public clearRestoredState(): void {
    this.workspaces.clear();
    this.projects.clear();
    this.quotaEngine.clear();
    this.attenuationEngine.clear();
  }

  public restoreFromLedger(entry: LedgerEntry): void {
    const { payload, type } = entry;
    if (type === "workspace_created" || type === "workspace_updated") {
      const workspace = WorkspaceSchema.parse(payload.workspace ?? {
        ...payload, id: payload.workspaceId, createdAt: entry.timestamp, updatedAt: entry.timestamp,
      });
      if (workspace.companyId !== this.companyId) throw new Error("Invalid workspace tenant.");
      this.workspaces.set(workspace.id, workspace);
    } else if (type === "project_created" || type === "project_updated" || type === "project_channels_updated") {
      if (!payload.project && type !== "project_created") return;
      const project = ProjectSchema.parse(payload.project ?? {
        ...payload, id: payload.projectId, channels: DEFAULT_PROJECT_CHANNELS,
        createdAt: entry.timestamp, updatedAt: entry.timestamp,
      });
      if (project.companyId !== this.companyId || !this.workspaces.has(project.workspaceId)) {
        throw new Error("Invalid project parent.");
      }
      this.projects.set(project.id, project);
    } else if (type === "workspace_deleted") {
      this.workspaces.delete(String(payload.workspaceId));
      for (const [id, project] of this.projects) {
        if (project.workspaceId === payload.workspaceId) this.projects.delete(id);
      }
    } else if (type === "project_deleted") {
      this.projects.delete(String(payload.projectId));
    } else if (type === "hierarchy_quota_allocated") {
      this.quotaEngine.allocateQuota(payload.params as AllocateQuotaParams);
    } else if (type === "hierarchy_quota_reclaimed") {
      this.quotaEngine.reclaimQuota(payload.params as ReclaimQuotaParams);
    } else if (type === "hierarchy_role_bound") {
      this.attenuationEngine.restoreRoleBinding(payload.binding as ScopedRoleBinding);
    } else if (type === "hierarchy_role_revoked") {
      this.attenuationEngine.revokeRole(String(payload.bindingId));
    }
  }

  // ── Container Event Streams ──

  public emitScopedEvent(event: ScopedHierarchyEvent): boolean {
    return this.scopedEventBus.emit(event);
  }

  public subscribeScope(
    filter: EventScopeFilter,
    handler: (event: ScopedHierarchyEvent) => void
  ): () => void {
    return this.scopedEventBus.subscribe(filter, handler);
  }

  // ── State Isolation Helpers ──

  public getState<T>(scope: HierarchyScope, subpath: string): T | undefined {
    const fullPath = buildStatePath(scope, subpath);
    if (this.worldModel) {
      return this.worldModel.getState<T>(fullPath);
    }
    return this.internalState.get(fullPath) as T | undefined;
  }

  public setState<T>(scope: HierarchyScope, subpath: string, value: T, operationId?: string): void {
    const fullPath = buildStatePath(scope, subpath);
    if (this.worldModel) {
      this.worldModel.setState<T>(fullPath, value, operationId);
    } else {
      this.internalState.set(fullPath, structuredClone(value));
    }
  }

  public listStateKeys(scope: HierarchyScope): string[] {
    const scopePath = buildStatePath(scope);
    const prefix = `${scopePath}/`;
    const keys: string[] = [];

    const allKeys = this.worldModel
      ? Object.keys(this.worldModel.createSnapshot().state)
      : Array.from(this.internalState.keys());

    for (const key of allKeys) {
      if (key.startsWith(prefix) || key === scopePath) {
        keys.push(key);
      }
    }

    return keys;
  }
}
