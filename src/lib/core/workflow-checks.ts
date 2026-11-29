import { createHash } from "node:crypto";
import { z } from "zod";
import { buildStatePath } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { WorkflowSubstrateError } from "../workflows/workflow-engine";
import { CoreError, requirePermission, type Principal } from "./authority";

const label = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/).refine(value => !["constructor", "prototype", "submit-request", "await-approval", "fulfill-request"].includes(value));
export const workflowCheck = z.strictObject({
  name: label, dependencies: z.array(label).max(12), type: z.enum(["available_capacity", "file_digest", "commitment_state"]),
  timeoutMs: z.number().int().min(1).max(300000).optional(),
  retry: z.object({ attempts: z.number().int().min(1).max(5), codes: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/)).min(1).max(8) }).optional(),
  targetId: z.string().min(1).max(160), expected: z.string().trim().min(1).max(128),
}).superRefine((check, ctx) => {
  const invalid = check.type === "available_capacity" ? !/^\d+(\.\d+)?$/.test(check.expected) || !Number.isFinite(Number(check.expected)) :
    check.type === "file_digest" ? !/^[0-9a-f]{64}$/.test(check.expected) :
    !["draft", "proposed", "countersigned", "active", "fulfilled", "expired", "breached", "terminated", "disputed"].includes(check.expected);
  if (invalid) ctx.addIssue({ code: "custom", message: "The expected value is invalid for this check." });
});
export type WorkflowCheck = z.infer<typeof workflowCheck>;

export async function evaluateCheck(runtime: ManagedCompanyRuntime, actor: Principal, scope: HierarchyScope, check: WorkflowCheck, signal?: AbortSignal) {
  const { type, targetId, expected } = check;
  if (type === "available_capacity") {
    const pool = runtime.hierarchy.getScopedResource(scope, targetId);
    if (!pool || pool.availableCapacity < Number(expected)) throw new WorkflowSubstrateError("Available capacity is below the workflow requirement.", "ERR_CHECK_UNMET");
    return { resourceId: targetId, available: pool.availableCapacity, unit: pool.unit };
  }
  if (type === "commitment_state") {
    const contract = runtime.contracts.getContract(targetId);
    if (!contract?.metadata?.coreCommitment || contract.metadata.companyId !== scope.companyId ||
        contract.metadata.workspaceId !== scope.workspaceId || contract.metadata.projectId !== scope.projectId ||
        contract.state !== expected) throw new WorkflowSubstrateError("The scoped commitment has not reached the required state.", "ERR_CHECK_UNMET");
    return { contractId: targetId, version: contract.version, state: contract.state, contractHash: contract.contractHash };
  }
  requirePermission(runtime, actor, "files:read", scope);
  const access = { actorId: actor.actorId, companyId: scope.companyId, enforceScopedRoles: true };
  const file = runtime.files.getFile(targetId, access);
  if (file.deletedAt || buildStatePath(file.scope) !== buildStatePath(scope)) throw new CoreError("File unavailable in this scope.", 404);
  const { stream } = await runtime.files.openContentStream(targetId, { actor: access, version: file.version });
  const reader = stream.getReader();
  const hash = createHash("sha256");
  try {
    for (;;) {
      signal?.throwIfAborted();
      const result = await reader.read();
      if (result.done) break;
      hash.update(result.value);
    }
  } finally { await reader.cancel(); reader.releaseLock(); }
  const actual = hash.digest("hex");
  if (actual !== expected) throw new WorkflowSubstrateError("The file contents do not match the required digest.", "ERR_CHECK_UNMET");
  return { fileId: targetId, version: file.version, sha256: actual };
}
