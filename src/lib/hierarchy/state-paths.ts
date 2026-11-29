import { HierarchyScope, HierarchyScopeLevel } from "./types";
import { HierarchyValidationError } from "./errors";

export function scopeContains(parent: HierarchyScope, child: HierarchyScope): boolean {
  return parent.companyId === child.companyId && (parent.level === "company" ||
    (parent.workspaceId === child.workspaceId && (parent.level === "workspace" || parent.projectId === child.projectId)));
}

/**
 * Validates that a path does not contain illegal traversal attempts ("..", "//", backslashes, null bytes).
 * Throws HierarchyValidationError if traversal or invalid characters are detected.
 */
export function assertNoPathTraversal(path: string): void {
  if (!path || typeof path !== "string") {
    throw new HierarchyValidationError("Path must be a non-empty string", { path });
  }

  if (path.includes("\0")) {
    throw new HierarchyValidationError("Null bytes not permitted in state paths", { path });
  }

  if (path.includes("\\")) {
    throw new HierarchyValidationError("Backslashes not permitted in state paths. Use forward slashes", { path });
  }

  const segments = path.split("/");
  for (const segment of segments) {
    if (segment === "..") {
      throw new HierarchyValidationError("Path traversal ('..') is strictly prohibited in namespaced state paths", { path });
    }
    if (segment === ".") {
      throw new HierarchyValidationError("Path segment '.' is invalid in namespaced state paths", { path });
    }
  }
}

/**
 * Normalizes a relative subpath by trimming leading/trailing slashes.
 */
export function normalizeSubpath(subpath?: string): string {
  if (!subpath) return "";
  assertNoPathTraversal(subpath);
  return subpath.replace(/^\/+|\/+$/g, "");
}

/**
 * Formats a canonical state path for a given hierarchy scope.
 * - Project: `workspaces/{workspaceId}/projects/{projectId}/{subpath}`
 * - Workspace: `workspaces/{workspaceId}/{subpath}`
 * - Company: `companies/{companyId}/{subpath}`
 */
export function buildStatePath(scope: HierarchyScope, subpath?: string): string {
  if (!scope || !scope.companyId) {
    throw new HierarchyValidationError("HierarchyScope must specify a companyId", { scope });
  }

  const cleanSubpath = normalizeSubpath(subpath);

  if (scope.level === "project") {
    if (!scope.workspaceId) {
      throw new HierarchyValidationError("Project scope must specify a workspaceId", { scope });
    }
    if (!scope.projectId) {
      throw new HierarchyValidationError("Project scope must specify a projectId", { scope });
    }
    assertNoPathTraversal(scope.workspaceId);
    assertNoPathTraversal(scope.projectId);

    return cleanSubpath
      ? `workspaces/${scope.workspaceId}/projects/${scope.projectId}/${cleanSubpath}`
      : `workspaces/${scope.workspaceId}/projects/${scope.projectId}`;
  }

  if (scope.level === "workspace") {
    if (!scope.workspaceId) {
      throw new HierarchyValidationError("Workspace scope must specify a workspaceId", { scope });
    }
    assertNoPathTraversal(scope.workspaceId);

    return cleanSubpath
      ? `workspaces/${scope.workspaceId}/${cleanSubpath}`
      : `workspaces/${scope.workspaceId}`;
  }

  if (scope.level === "company") {
    assertNoPathTraversal(scope.companyId);
    return cleanSubpath
      ? `companies/${scope.companyId}/${cleanSubpath}`
      : `companies/${scope.companyId}`;
  }

  throw new HierarchyValidationError(`Unknown hierarchy scope level: ${(scope as any).level}`, { scope });
}

export interface ParsedStatePath {
  level?: HierarchyScopeLevel;
  companyId?: string;
  workspaceId?: string;
  projectId?: string;
  subpath: string;
  rawPath: string;
}

/**
 * Parses a canonical state path to extract hierarchy container IDs and relative subpath.
 */
export function parseStatePath(path: string): ParsedStatePath {
  assertNoPathTraversal(path);
  const normalized = path.replace(/^\/+|\/+$/g, "");

  // Check project pattern: workspaces/{wsId}/projects/{projId}/...
  const projectMatch = normalized.match(/^workspaces\/([^/]+)\/projects\/([^/]+)(?:\/(.*))?$/);
  if (projectMatch) {
    return {
      level: "project",
      workspaceId: projectMatch[1],
      projectId: projectMatch[2],
      subpath: projectMatch[3] ?? "",
      rawPath: path,
    };
  }

  // Check workspace pattern: workspaces/{wsId}/...
  const workspaceMatch = normalized.match(/^workspaces\/([^/]+)(?:\/(.*))?$/);
  if (workspaceMatch) {
    return {
      level: "workspace",
      workspaceId: workspaceMatch[1],
      subpath: workspaceMatch[2] ?? "",
      rawPath: path,
    };
  }

  // Check company pattern: companies/{companyId}/...
  const companyMatch = normalized.match(/^companies\/([^/]+)(?:\/(.*))?$/);
  if (companyMatch) {
    return {
      level: "company",
      companyId: companyMatch[1],
      subpath: companyMatch[2] ?? "",
      rawPath: path,
    };
  }

  return {
    subpath: normalized,
    rawPath: path,
  };
}

/**
 * Checks whether a given path is contained within the boundary of a target scope.
 * Enforces container boundary isolation.
 */
export function isPathInScope(path: string, scope: HierarchyScope): boolean {
  try {
    assertNoPathTraversal(path);
  } catch {
    return false;
  }

  const parsed = parseStatePath(path);

  if (scope.level === "project") {
    if (!scope.workspaceId || !scope.projectId) return false;
    return parsed.level === "project" &&
      parsed.workspaceId === scope.workspaceId &&
      parsed.projectId === scope.projectId;
  }

  if (scope.level === "workspace") {
    if (!scope.workspaceId) return false;
    // An event or state path in a child project under this workspace is also inside the workspace boundary
    return (parsed.level === "workspace" || parsed.level === "project") &&
      parsed.workspaceId === scope.workspaceId;
  }

  if (scope.level === "company") {
    if (!scope.companyId) return false;
    if (parsed.level === "company") {
      return parsed.companyId === scope.companyId;
    }
    if (parsed.level === "workspace" || parsed.level === "project") {
      if (parsed.companyId) {
        return parsed.companyId === scope.companyId;
      }
      return true;
    }
    // Reject arbitrary un-namespaced or invalid paths (e.g. "unscoped/passwords/root", "etc/shadow")
    return false;
  }

  return false;
}

/**
 * Checks if two paths are disjoint (State Footprint OCC isolation: W_A ∩ (R_B ∪ W_B) = ∅).
 * For example, paths in two different projects or two different workspaces are always disjoint.
 */
export function checkStatePathIsolation(pathA: string, pathB: string): boolean {
  const parsedA = parseStatePath(pathA);
  const parsedB = parseStatePath(pathB);

  // If different workspaces, strictly isolated
  if (parsedA.workspaceId && parsedB.workspaceId && parsedA.workspaceId !== parsedB.workspaceId) {
    return true;
  }

  // If same workspace, but different projects, strictly isolated
  if (
    parsedA.workspaceId &&
    parsedB.workspaceId &&
    parsedA.workspaceId === parsedB.workspaceId &&
    parsedA.projectId &&
    parsedB.projectId &&
    parsedA.projectId !== parsedB.projectId
  ) {
    return true;
  }

  // Otherwise, exact path check
  return pathA !== pathB;
}
