import {
  HierarchyScope,
  ScopedRoleBinding,
  BindRoleParams,
  AttenuationCheckResult,
} from "./types";
import { RoleGraph } from "../identity/role-graph";
import { RoleAttenuationViolationError, HierarchyValidationError, HierarchyNotFoundError } from "./errors";
import { buildStatePath } from "./state-paths";

export class CapBACAttenuationEngine {
  private bindings = new Map<string, ScopedRoleBinding>();

  constructor(private readonly roleGraph: RoleGraph, private readonly isOffboarded?: (actorId: string) => boolean) {}

  private makeScopeKey(scope: HierarchyScope): string {
    return buildStatePath(scope);
  }

  /**
   * Evaluates if a parent action pattern subsumes (covers) a proposed child action pattern.
   * - Wildcard "*" in parent covers everything.
   * - Wildcard "*" in child requires "*" in parent.
   * - Sub-wildcard "prefix:*" in child requires an ancestor wildcard in parent (e.g. "prefix:*", "parent_prefix:*", or "*").
   * - A leaf parent pattern (e.g. "prefix") can NEVER subsume a child wildcard "prefix:*".
   * - A leaf child action is covered if parent pattern matches it via RoleGraph.matchesAction.
   */
  public static doesParentPatternSubsume(parentPattern: string, childPattern: string): boolean {
    if (parentPattern === "*") return true;
    if (childPattern === "*") return parentPattern === "*";

    if (childPattern.endsWith(":*")) {
      const childPrefix = childPattern.slice(0, -2);
      if (parentPattern === childPattern) return true;
      if (parentPattern.endsWith(":*")) {
        const parentPrefix = parentPattern.slice(0, -2);
        return childPrefix === parentPrefix || childPrefix.startsWith(`${parentPrefix}:`);
      }
      if (parentPattern.endsWith("*")) {
        const parentPrefix = parentPattern.slice(0, -1);
        return childPrefix.startsWith(parentPrefix);
      }
      return false;
    }

    if (childPattern.endsWith("*")) {
      const childPrefix = childPattern.slice(0, -1);
      if (parentPattern === childPattern) return true;
      if (parentPattern.endsWith(":*")) {
        const parentPrefix = parentPattern.slice(0, -2);
        return childPrefix === parentPrefix || childPrefix.startsWith(`${parentPrefix}:`);
      }
      if (parentPattern.endsWith("*")) {
        const parentPrefix = parentPattern.slice(0, -1);
        return childPrefix.startsWith(parentPrefix);
      }
      return false;
    }

    // Concrete leaf action
    return RoleGraph.matchesAction(parentPattern, childPattern);
  }

  /**
   * Evaluates if a proposed project role binding conforms to the monotonic attenuation invariant:
   * 1. Actor must hold an active role in parent Workspace.
   * 2. Project permitted actions must be a subset of Workspace permitted actions: Actions(P) ⊆ Actions(W).
   * 3. Project autonomous spending limit cannot exceed Workspace limit: Limit(P) <= Limit(W).
   * 4. Project validity cannot outlive Workspace validity.
   *
   * Throws RoleAttenuationViolationError on violation.
   */
  public assertAttenuationInvariant(
    actorId: string,
    workspaceScope: HierarchyScope,
    proposed: BindRoleParams
  ): AttenuationCheckResult {
    if (!actorId) {
      throw new HierarchyValidationError("Actor ID is required for attenuation evaluation");
    }
    if (workspaceScope.level !== "workspace" || !workspaceScope.workspaceId) {
      throw new HierarchyValidationError("Parent workspace scope must be specified", { workspaceScope });
    }

    // 1. Locate all active bindings for actor in parent workspace
    const wsBindings = this.getActorBindingsInScope(actorId, workspaceScope);
    if (wsBindings.length === 0) {
      throw new RoleAttenuationViolationError(
        `Actor '${actorId}' has no role bindings in parent workspace '${workspaceScope.workspaceId}'. Cannot bind project role.`,
        { actorId, scope: proposed.scope, workspaceScope, reason: "NO_PARENT_WORKSPACE_ROLE" }
      );
    }

    const wsRoleIds = wsBindings.map((b) => b.roleId);
    const wsPermittedCustom = wsBindings.flatMap((b) => b.permittedActions ?? []);
    const wsDeniedCustom = wsBindings.flatMap((b) => b.deniedActions ?? []);

    // Resolve all effective roles for the workspace bindings (including inheritance)
    const effectiveWsRoles = this.roleGraph.resolveEffectiveRoles(wsRoleIds);
    const wsRolePermittedPatterns: string[] = [];
    const wsRoleDeniedPatterns: string[] = [];
    for (const rId of effectiveWsRoles) {
      const node = this.roleGraph.getRole(rId);
      if (node) {
        if (node.permittedActions) wsRolePermittedPatterns.push(...node.permittedActions);
        if (node.deniedActions) wsRoleDeniedPatterns.push(...node.deniedActions);
      }
    }

    const allWsPermitted = [...wsRolePermittedPatterns, ...wsPermittedCustom];
    const allWsDenied = [...wsRoleDeniedPatterns, ...wsDeniedCustom];

    // Check if workspace grants wildcard "*"
    const wsHasWildcard = allWsPermitted.includes("*");

    // 2. Resolve proposed project role and actions
    const projRole = this.roleGraph.getRole(proposed.roleId);
    const effectiveProjRoles = projRole
      ? this.roleGraph.resolveEffectiveRoles([proposed.roleId])
      : new Set<string>();
    const projRolePermittedPatterns: string[] = [];
    for (const rId of effectiveProjRoles) {
      const node = this.roleGraph.getRole(rId);
      if (node?.permittedActions) {
        projRolePermittedPatterns.push(...node.permittedActions);
      }
    }

    const projActions = [
      ...projRolePermittedPatterns,
      ...(proposed.permittedActions ?? []),
    ];

    // If project role has no actions and not in roleGraph, verify if it exists
    if (!projRole && projActions.length === 0) {
      throw new HierarchyNotFoundError("Role", proposed.roleId);
    }

    // Check action subsetting: each project action must be subsumed by parent workspace permitted actions
    const violatingActions: string[] = [];
    for (const actionPattern of projActions) {
      // Check if denied at workspace level
      const isDenied = allWsDenied.some((denied) => {
        if (RoleGraph.matchesAction(denied, actionPattern)) return true;
        if (CapBACAttenuationEngine.doesParentPatternSubsume(actionPattern, denied)) return true;
        return false;
      });
      if (isDenied) {
        violatingActions.push(actionPattern);
        continue;
      }

      // Check if permitted by workspace
      const isSubsumed = allWsPermitted.some((wsPerm) =>
        CapBACAttenuationEngine.doesParentPatternSubsume(wsPerm, actionPattern)
      );

      if (!isSubsumed) {
        violatingActions.push(actionPattern);
      }
    }

    if (violatingActions.length > 0) {
      throw new RoleAttenuationViolationError(
        `CapBAC attenuation violation: project role '${proposed.roleId}' grants actions exceeding parent workspace authority: [${violatingActions.join(", ")}]`,
        {
          actorId,
          roleId: proposed.roleId,
          scope: proposed.scope,
          violatingActions,
          reason: "ACTION_ATTENUATION_VIOLATION",
        }
      );
    }

    // 3. Autonomous spending limit monotonicity
    if (proposed.maxAutonomousLimit !== undefined) {
      if (
        typeof proposed.maxAutonomousLimit !== "number" ||
        !Number.isFinite(proposed.maxAutonomousLimit) ||
        proposed.maxAutonomousLimit < 0
      ) {
        throw new HierarchyValidationError(
          `Project autonomous spending limit must be a non-negative finite number. Received: ${proposed.maxAutonomousLimit}`,
          { proposed }
        );
      }
    }

    const wsLimits: number[] = [];
    for (const b of wsBindings) {
      if (typeof b.maxAutonomousLimit === "number") {
        if (Number.isFinite(b.maxAutonomousLimit) && b.maxAutonomousLimit >= 0) {
          wsLimits.push(b.maxAutonomousLimit);
        }
      } else {
        const roleLimit = this.roleGraph.getMaxAutonomousLimit([b.roleId]);
        if (roleLimit !== undefined && Number.isFinite(roleLimit) && roleLimit > 0) {
          wsLimits.push(roleLimit);
        }
      }
    }
    // If workspace bindings define no spending limit:
    // If the workspace grants full wildcard "*", it represents unrestricted workspace authority (Infinity limit).
    // Otherwise, omitting spending limits defaults to 0 (zero autonomous spending authority / viewer).
    const wsMaxLimit = wsLimits.length > 0 ? Math.max(...wsLimits) : (wsHasWildcard ? Infinity : 0);

    let projProposedLimit: number | undefined = proposed.maxAutonomousLimit;
    if (projProposedLimit === undefined && projRole) {
      projProposedLimit = this.roleGraph.getMaxAutonomousLimit([proposed.roleId]);
    }

    if (projProposedLimit !== undefined) {
      if (
        typeof projProposedLimit !== "number" ||
        !Number.isFinite(projProposedLimit) ||
        projProposedLimit < 0
      ) {
        throw new HierarchyValidationError(
          `Project autonomous spending limit must be a non-negative finite number. Received: ${projProposedLimit}`,
          { projProposedLimit }
        );
      }

      if (projProposedLimit > wsMaxLimit) {
        throw new RoleAttenuationViolationError(
          `CapBAC attenuation violation: project autonomous limit ($${projProposedLimit}) exceeds parent workspace limit ($${wsMaxLimit})`,
          {
            actorId,
            scope: proposed.scope,
            proposedLimit: projProposedLimit,
            workspaceLimit: wsMaxLimit,
            reason: "LIMIT_ATTENUATION_VIOLATION",
          }
        );
      }
    }

    // 4. Temporal validity monotonicity
    const wsExpirations = wsBindings.map((b) =>
      b.validUntil ? new Date(b.validUntil).getTime() : Infinity
    );
    const hasFiniteWsValidity = wsExpirations.length > 0 && wsExpirations.every((t) => Number.isFinite(t));
    const minWsExpiryTime = hasFiniteWsValidity ? Math.min(...wsExpirations) : Infinity;

    if (hasFiniteWsValidity) {
      if (proposed.validUntil) {
        const projValidUntilTime = new Date(proposed.validUntil).getTime();
        if (!Number.isFinite(projValidUntilTime) || projValidUntilTime > minWsExpiryTime) {
          throw new RoleAttenuationViolationError(
            `CapBAC attenuation violation: project role validity (${proposed.validUntil}) exceeds parent workspace validity (${new Date(minWsExpiryTime).toISOString()})`,
            {
              actorId,
              scope: proposed.scope,
              projectValidUntil: proposed.validUntil,
              workspaceValidUntil: new Date(minWsExpiryTime).toISOString(),
              reason: "TEMPORAL_ATTENUATION_VIOLATION",
            }
          );
        }
      } else {
        // Inherit parent workspace validity so project binding does not grant indefinite validity
        proposed.validUntil = new Date(minWsExpiryTime).toISOString();
      }
    } else if (proposed.validUntil) {
      const projValidUntilTime = new Date(proposed.validUntil).getTime();
      if (!Number.isFinite(projValidUntilTime)) {
        throw new HierarchyValidationError(`Invalid validUntil timestamp: ${proposed.validUntil}`, { proposed });
      }
    }

    return { isValid: true };
  }

  /**
   * Binds an actor to a role within a container scope, verifying attenuation invariants.
   */
  public bindRole(params: BindRoleParams): ScopedRoleBinding {
    const { actorId, scope, roleId } = params;

    if (!actorId || !scope || !roleId) {
      throw new HierarchyValidationError("actorId, scope, and roleId are required to bind role", { params });
    }
    if (this.isOffboarded?.(actorId)) throw new HierarchyValidationError("This actor is offboarded.", { actorId });

    // Validate maxAutonomousLimit if supplied
    if (params.maxAutonomousLimit !== undefined) {
      if (
        typeof params.maxAutonomousLimit !== "number" ||
        !Number.isFinite(params.maxAutonomousLimit) ||
        params.maxAutonomousLimit < 0
      ) {
        throw new HierarchyValidationError(
          `Project autonomous spending limit must be a non-negative finite number. Received: ${params.maxAutonomousLimit}`,
          { params }
        );
      }
    }

    // If binding at project scope, enforce attenuation against parent workspace
    if (scope.level === "project") {
      const workspaceScope: HierarchyScope = {
        level: "workspace",
        companyId: scope.companyId,
        workspaceId: scope.workspaceId,
      };
      this.assertAttenuationInvariant(actorId, workspaceScope, params);
    }

    const bindingId = `bind-${Math.random().toString(36).slice(2, 9)}`;
    const binding: ScopedRoleBinding = {
      bindingId,
      actorId,
      scope,
      roleId,
      assignedAt: new Date().toISOString(),
      assignedBy: params.assignedBy,
      validUntil: params.validUntil,
      maxAutonomousLimit: params.maxAutonomousLimit,
      permittedActions: params.permittedActions,
      deniedActions: params.deniedActions,
    };

    this.bindings.set(bindingId, binding);
    return binding;
  }

  /**
   * Revokes a scoped role binding.
   */
  public clear(): void {
    this.bindings.clear();
  }

  public restoreRoleBinding(binding: ScopedRoleBinding): void {
    if (this.isOffboarded?.(binding.actorId)) return;
    this.bindings.set(binding.bindingId, structuredClone(binding));
  }

  public revokeActorRoles(actorId: string): void {
    for (const [id, binding] of this.bindings) {
      if (binding.actorId === actorId) this.bindings.delete(id);
    }
  }

  public revokeRole(bindingId: string): void {
    const binding = this.bindings.get(bindingId);
    if (!binding) {
      throw new HierarchyNotFoundError("RoleBinding", bindingId);
    }
    this.bindings.delete(bindingId);

    // If a workspace role was revoked, check if actor still holds any active workspace bindings.
    // If none remain, cascade revocation to clean up all orphaned project bindings under that workspace.
    if (binding.scope.level === "workspace" && binding.scope.workspaceId) {
      const remainingWsBindings = this.getActorBindingsInScope(binding.actorId, binding.scope);
      if (remainingWsBindings.length === 0) {
        for (const [projBindingId, b] of this.bindings.entries()) {
          if (
            b.actorId === binding.actorId &&
            b.scope.level === "project" &&
            b.scope.workspaceId === binding.scope.workspaceId
          ) {
            this.bindings.delete(projBindingId);
          }
        }
      }
    }
  }

  /**
   * Retrieves all bindings for an actor inside an exact scope.
   */
  public getActorBindingsInScope(actorId: string, scope: HierarchyScope): ScopedRoleBinding[] {
    if (this.isOffboarded?.(actorId)) return [];
    const scopePath = this.makeScopeKey(scope);
    const now = Date.now();
    const result: ScopedRoleBinding[] = [];

    for (const binding of this.bindings.values()) {
      if (binding.actorId === actorId && this.makeScopeKey(binding.scope) === scopePath) {
        if (binding.validUntil && new Date(binding.validUntil).getTime() < now) {
          continue; // Expired
        }
        result.push(binding);
      }
    }
    return result;
  }

  /**
   * Lists all role bindings in the engine.
   */
  public listRoleBindings(actorId?: string, scope?: HierarchyScope): ScopedRoleBinding[] {
    const result: ScopedRoleBinding[] = [];
    const scopePath = scope ? this.makeScopeKey(scope) : undefined;
    const now = Date.now();

    for (const binding of this.bindings.values()) {
      if (actorId && binding.actorId !== actorId) continue;
      if (scopePath && this.makeScopeKey(binding.scope) !== scopePath) continue;
      if (binding.validUntil && new Date(binding.validUntil).getTime() < now) continue;
      result.push(binding);
    }
    return result;
  }

  /**
   * Evaluates if an actor is permitted to execute an action within a container scope.
   * Checks explicit denies first, then evaluates permitted actions.
   */
  public isActionPermitted(actorId: string, actionName: string, scope: HierarchyScope): boolean {
    const bindings = this.getActorBindingsInScope(actorId, scope);

    // If project scope, verify that the actor STILL holds an active, non-expired role binding in the parent Workspace!
    if (scope.level === "project") {
      if (bindings.length === 0) {
        return false;
      }
      if (!scope.workspaceId) {
        return false;
      }
      const workspaceScope: HierarchyScope = {
        level: "workspace",
        companyId: scope.companyId,
        workspaceId: scope.workspaceId,
      };
      const wsBindings = this.getActorBindingsInScope(actorId, workspaceScope);
      if (wsBindings.length === 0) {
        return false;
      }
      // Also verify that the action is permitted at the workspace level
      if (!this.isActionPermitted(actorId, actionName, workspaceScope)) {
        return false;
      }
    }

    if (bindings.length === 0) {
      return false;
    }

    const roleIds = bindings.map((b) => b.roleId);
    const customPermitted = bindings.flatMap((b) => b.permittedActions ?? []);
    const customDenied = bindings.flatMap((b) => b.deniedActions ?? []);

    // 1. Check explicit denies
    for (const denied of customDenied) {
      if (RoleGraph.matchesAction(denied, actionName)) {
        return false;
      }
    }

    // 2. Check custom permitted
    for (const perm of customPermitted) {
      if (RoleGraph.matchesAction(perm, actionName)) {
        return true;
      }
    }

    // 3. Fall back to RoleGraph permission evaluation
    return this.roleGraph.isActionPermitted(roleIds, actionName);
  }
}
