import type { HierarchyScope } from "./types";

export function scopeParams(scope: HierarchyScope): URLSearchParams {
  const params = new URLSearchParams({ companyId: scope.companyId });
  if (scope.workspaceId) params.set("workspaceId", scope.workspaceId);
  if (scope.projectId) params.set("projectId", scope.projectId);
  return params;
}
