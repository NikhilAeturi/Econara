import { z } from "zod";
import { buildStatePath } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";

const minutes = z.number().int().min(1).max(525600);
export const inboxPolicy = z.object({
  escalateTo: z.enum(["managers", "reviewers"]).optional(),
  reminderMinutes: minutes, escalateMinutes: minutes, approvalMinutes: minutes, recoveryMinutes: minutes,
  quietStartUtc: z.number().int().min(0).max(23).nullable(),
  quietEndUtc: z.number().int().min(0).max(23).nullable(),
}).refine(p => (p.quietStartUtc === null) === (p.quietEndUtc === null) &&
  (p.quietStartUtc === null || p.quietStartUtc !== p.quietEndUtc), "Choose two different UTC hours for a quiet period.");
export type InboxPolicy = z.infer<typeof inboxPolicy>;
export const defaultPolicy: InboxPolicy = { reminderMinutes: 1440, escalateMinutes: 1440, approvalMinutes: 1440, recoveryMinutes: 1440,
  quietStartUtc: null, quietEndUtc: null };
export function findPolicy(policies: Map<string, { policy: InboxPolicy; revision: number }>, scope: HierarchyScope) {
  const exact = policies.get(buildStatePath(scope));
  const workspace = scope.workspaceId && policies.get(buildStatePath({ ...scope, projectId: undefined, level: "workspace" }));
  return { policy: (exact || workspace || policies.get(buildStatePath({ companyId: scope.companyId, level: "company" })))?.policy ?? defaultPolicy,
    revision: exact?.revision ?? 0 };
}
export function quiet(policy: InboxPolicy, now: number) {
  const { quietStartUtc: from, quietEndUtc: to } = policy;
  if (from === null || to === null) return false;
  const hour = new Date(now).getUTCHours();
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}
