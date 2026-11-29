import { scopeContains } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";


export const operationalMinutes = [1, 5, 15, 60] as const;
type Counts = { conflicts: number; compensations: number; failures: number };
const counters = ["conflicts", "compensations", "failures"] as const;
const eventTypes = ["FILE_OCC_CONFLICT", "OPERATION_OCC_CONFLICT", "OPERATION_COMPENSATED", "WORKFLOW_CHECKPOINT", "WORKFLOW_DLQ_ENQUEUED", "EXECUTION_STARTED"];

export function operationalWindow(runtime: ManagedCompanyRuntime, scope: HierarchyScope, rollup: boolean,
  minutes: number, now: Date, visibleRunIds: Set<string>, canView: (scope: HierarchyScope) => boolean) {
  const span = minutes * 60_000;
  const endExclusive = now.getTime() + 1;
  const start = endExclusive - 13 * span;
  const bins = Array.from({ length: 13 }, (): Counts => ({ conflicts: 0, compensations: 0, failures: 0 }));
  let kernelStarts = 0;
  let kernelConflicts = 0;
  const compensated = new Set<string>();
  for (const entry of runtime.ledger.getEntries({ from: new Date(start), to: now, types: eventTypes })) {
    const index = Math.min(12, Math.floor((Date.parse(entry.timestamp) - start) / span));
    const bucket = bins[index];
    if (!bucket) continue;
    const payload = entry.payload;
    const workflowId = String(payload.workflowId ?? "");
    if (entry.type.startsWith("WORKFLOW_")) {
      if (!visibleRunIds.has(workflowId)) continue;
      if (entry.type === "WORKFLOW_DLQ_ENQUEUED") bucket.failures++;
      if (payload.state === "compensated" && !compensated.has(workflowId)) {
        compensated.add(workflowId); bucket.compensations++;
      }
      continue;
    }
    const at: HierarchyScope = { companyId: runtime.companyId, workspaceId: payload.workspaceId as string | undefined,
      projectId: payload.projectId as string | undefined, level: payload.projectId ? "project" : payload.workspaceId ? "workspace" : "company" };
    if (!scopeContains(scope, at) || (!rollup && at.level !== scope.level) || !canView(at)) continue;
    if (entry.type.endsWith("OCC_CONFLICT")) bucket.conflicts++;
    if (entry.type === "OPERATION_COMPENSATED") bucket.compensations++;
    if (index === 12 && entry.type === "EXECUTION_STARTED") kernelStarts++;
    if (index === 12 && entry.type === "OPERATION_OCC_CONFLICT") kernelConflicts++;
  }
  const current = bins[12];
  const genesis = runtime.ledger.getEntry(0);
  const history = bins.slice(0, 12).filter((_, index) => genesis && start + index * span >= Date.parse(genesis.timestamp));
  const bands = counters.map(metric => {
    if (history.length < 6) return { metric, baseline: null, upper: null, unusual: false };
    const mean = history.reduce((sum, bin) => sum + bin[metric], 0) / history.length;
    const variance = history.reduce((sum, bin) => sum + (bin[metric] - mean) ** 2, 0) / history.length;
    const upper = mean + 3 * Math.sqrt(variance);
    return { metric, baseline: mean, upper, unusual: current[metric] > upper };
  });
  const attempts = kernelStarts + kernelConflicts;
  return { minutes, ...current, kernelAttempts: attempts, kernelConflictRate: attempts ? kernelConflicts / attempts : null,
    baselineWindows: history.length, bands };
}
