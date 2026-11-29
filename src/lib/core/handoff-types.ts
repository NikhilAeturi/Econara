import type { HierarchyScope } from "../hierarchy/types";

export type HandoffScope = HierarchyScope & { level: "workspace" | "project" };
export type HandoffStatus = "open" | "completed" | "cancelled";
export type HandoffView = "mine" | "assigned" | "sent";
export type HandoffPerson = { id: string; name: string };

export interface TeamHandoff {
  id: string;
  scope: HandoffScope;
  nextStep: string;
  author: HandoffPerson;
  recipient: HandoffPerson;
  status: HandoffStatus;
  createdAt: string;
  updatedAt: string;
  closedBy?: HandoffPerson;
}

export const handoffNextStepLimit = 240;
export const handoffPageSize = 20;
export const handoffEventTypes = {
  create: "CORE_HANDOFF_CREATED",
  complete: "CORE_HANDOFF_COMPLETED",
  cancel: "CORE_HANDOFF_CANCELLED",
} as const;

export function handoffHref({ id, scope }: Pick<TeamHandoff, "id" | "scope">): string {
  const query = new URLSearchParams({ companyId: scope.companyId, handoffId: id });
  return scope.projectId
    ? `/projects/${encodeURIComponent(scope.projectId)}?${query}`
    : `/workspaces/${encodeURIComponent(scope.workspaceId!)}?${query}`;
}
