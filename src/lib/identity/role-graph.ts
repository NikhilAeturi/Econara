import { RoleNode, SoDValidationResult } from "./types";
import { EconaraDomainError } from "../kernel/errors";

export class RoleGraphCycleError extends EconaraDomainError {
  constructor(roleId: string, cyclePath: string[]) {
    super(
      `Circular role inheritance detected involving role '${roleId}': ${cyclePath.join(" -> ")}`,
      "ERR_ROLE_CYCLE_DETECTED",
      { roleId, cyclePath }
    );
    this.name = "RoleGraphCycleError";
  }
}

export class RoleGraph {
  public readonly tenantId: string;
  private readonly roles = new Map<string, RoleNode>();

  constructor(tenantId: string) {
    this.tenantId = tenantId;
  }

  /**
   * Registers a role in the graph.
   * Runs DFS cycle detection before persisting.
   */
  public defineRole(role: Omit<RoleNode, "tenantId"> & { tenantId?: string }): RoleNode {
    const fullRole: RoleNode = {
      tenantId: role.tenantId ?? this.tenantId,
      ...role,
    };
    // Check if adding this role introduces a cycle
    this.assertNoCycle(fullRole);
    this.roles.set(fullRole.roleId, { ...fullRole });
    return this.roles.get(fullRole.roleId)!;
  }

  public getRole(roleId: string): RoleNode | undefined {
    return this.roles.get(roleId);
  }

  public getAllRoles(): RoleNode[] {
    return Array.from(this.roles.values());
  }

  public removeRole(roleId: string): boolean {
    return this.roles.delete(roleId);
  }

  public clear(): void {
    this.roles.clear();
  }

  /**
   * Performs DFS to detect cycles when defining or updating a role.
   */
  private assertNoCycle(newRole: RoleNode): void {
    // Temporary copy of graph with new role inserted
    const tempGraph = new Map<string, string[]>();
    for (const [id, r] of this.roles.entries()) {
      tempGraph.set(id, [...r.inheritsFrom]);
    }
    tempGraph.set(newRole.roleId, [...newRole.inheritsFrom]);

    // Visited states: 0 = unvisited, 1 = visiting (in current DFS stack), 2 = visited
    const state = new Map<string, number>();
    const currentPath: string[] = [];

    const dfs = (node: string): boolean => {
      state.set(node, 1);
      currentPath.push(node);

      const parents = tempGraph.get(node) || [];
      for (const parent of parents) {
        const parentState = state.get(parent) || 0;
        if (parentState === 1) {
          // Cycle found!
          currentPath.push(parent);
          return true;
        }
        if (parentState === 0) {
          if (dfs(parent)) return true;
        }
      }

      state.set(node, 2);
      currentPath.pop();
      return false;
    };

    for (const node of tempGraph.keys()) {
      if ((state.get(node) || 0) === 0) {
        if (dfs(node)) {
          throw new RoleGraphCycleError(newRole.roleId, currentPath);
        }
      }
    }
  }

  /**
   * Resolves the transitive closure of roles (the role itself plus all inherited ancestors).
   */
  public resolveEffectiveRoles(assignedRoleIds: string[]): Set<string> {
    const effective = new Set<string>();
    const queue = [...assignedRoleIds];

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      if (effective.has(currentId)) continue;
      effective.add(currentId);

      const node = this.roles.get(currentId);
      if (node && Array.isArray(node.inheritsFrom)) {
        for (const parentId of node.inheritsFrom) {
          if (!effective.has(parentId)) {
            queue.push(parentId);
          }
        }
      }
    }

    return effective;
  }

  /**
   * Checks whether an action pattern matches a concrete action name.
   * e.g., "financial:*" matches "financial:journal:post"
   * "*" matches everything
   */
  public static matchesAction(pattern: string, actionName: string): boolean {
    if (pattern === "*" || pattern === actionName) return true;
    if (pattern.endsWith(":*")) {
      const prefix = pattern.slice(0, -2);
      return actionName === prefix || actionName.startsWith(`${prefix}:`);
    }
    if (pattern.endsWith("*")) {
      const prefix = pattern.slice(0, -1);
      return actionName.startsWith(prefix);
    }
    return false;
  }

  /**
   * Evaluates if a set of assigned role IDs allows a target action.
   * Explicit denies always take precedence over permitted actions.
   */
  public isActionPermitted(assignedRoleIds: string[], actionName: string): boolean {
    const effectiveRoles = this.resolveEffectiveRoles(assignedRoleIds);
    let isExplicitlyDenied = false;
    let isPermitted = false;

    for (const roleId of effectiveRoles) {
      const node = this.roles.get(roleId);
      if (!node) continue;

      // Check explicit denies
      if (node.deniedActions && node.deniedActions.length > 0) {
        for (const denied of node.deniedActions) {
          if (RoleGraph.matchesAction(denied, actionName)) {
            isExplicitlyDenied = true;
            break;
          }
        }
      }

      if (isExplicitlyDenied) break;

      // Check permitted actions
      if (node.permittedActions && node.permittedActions.length > 0) {
        for (const perm of node.permittedActions) {
          if (RoleGraph.matchesAction(perm, actionName)) {
            isPermitted = true;
          }
        }
      }
    }

    return isPermitted && !isExplicitlyDenied;
  }

  /**
   * Calculates the maximum autonomous amount limit across an actor's effective roles.
   */
  public getMaxAutonomousLimit(assignedRoleIds: string[]): number | undefined {
    const effectiveRoles = this.resolveEffectiveRoles(assignedRoleIds);
    let maxLimit: number | undefined = undefined;

    for (const roleId of effectiveRoles) {
      const node = this.roles.get(roleId);
      if (node && node.maxAutonomousLimit !== undefined) {
        if (maxLimit === undefined || node.maxAutonomousLimit > maxLimit) {
          maxLimit = node.maxAutonomousLimit;
        }
      }
    }

    return maxLimit;
  }

  /**
   * Validates Separation of Duties (SoD).
   * Checks if any effective roles are mutually exclusive with each other.
   */
  public validateSeparationOfDuties(assignedRoleIds: string[]): SoDValidationResult {
    const effective = this.resolveEffectiveRoles(assignedRoleIds);
    const conflicts: string[] = [];

    for (const roleId of effective) {
      const node = this.roles.get(roleId);
      if (!node || !node.mutuallyExclusiveWith) continue;

      for (const conflictingId of node.mutuallyExclusiveWith) {
        if (effective.has(conflictingId)) {
          const pairKey = [roleId, conflictingId].sort().join(" <-> ");
          if (!conflicts.includes(pairKey)) {
            conflicts.push(pairKey);
          }
        }
      }
    }

    return {
      isValid: conflicts.length === 0,
      conflicts,
    };
  }
}
