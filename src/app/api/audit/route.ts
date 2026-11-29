import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, scopeQuery } from "@/lib/api/principal";
import { can, CoreError, isCompanyAdmin, resolveScope } from "@/lib/core/authority";
import { auditCategories, type AuditCategory, type AuditFilters, type AuditPage, type ScopedAuditEvidence } from "@/lib/core/audit-types";
import { auditIdentifier, matchesAudit, projectAuditRecords, verifyScopedAuditEvidence } from "@/lib/core/scoped-audit";
import { verifyResourceReceipt } from "@/lib/core/resource-operations";
import type { ResourceOperationEvent, ResourceReceipt } from "@/lib/core/resource-types";
import type { ApprovalAudit } from "@/lib/core/approval-audit";
import { verifyWorkflowEvidence, type WorkflowCheckpointEvidence, type WorkflowEvidence } from "@/lib/core/workflow-evidence";
import type { ManagedCompanyRuntime } from "@/lib/runtime/action-runtime";
import type { WorkflowExecutionRecord } from "@/lib/workflows/types";
import { MerkleTree } from "@/lib/crypto/merkle";
import { signPayload } from "@/lib/crypto/keys";

const options = scopeQuery.extend({
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  throughSequence: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  rollup: z.enum(["true", "false"]).optional(),
  order: z.enum(["asc", "desc"]).default("asc"),
  category: z.enum(Object.keys(auditCategories) as AuditCategory[]).optional(),
  sequence: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  action: z.string().min(1).max(160).optional(),
  footprintKey: z.string().min(1).max(512).optional(),
  actorId: z.string().regex(auditIdentifier).optional(),
  traceId: z.string().regex(auditIdentifier).optional(),
  format: z.enum(["evidence"]).optional(),
});

async function auditScope(request: Request) {
  const query = options.parse(Object.fromEntries(new URL(request.url).searchParams));
  const { runtime: tenant, principal } = await authenticateRequest(request, query.companyId);
  await tenant.resourceOperations.whenIdle();
  await tenant.ledger.whenDurable();
  const scope = resolveScope(tenant, query);
  const admin = principal.category === "human" && isCompanyAdmin(tenant, principal);
  if (!admin && (principal.category !== "human" || scope.level === "company" || !can(tenant, principal, "core:manage", scope))) {
    throw new CoreError("Audit access requires a company administrator or a manager of this scope.", 403);
  }
  return { query, tenant, principal, scope, admin };
}

async function exportWorkflowEvidence(tenant: ManagedCompanyRuntime, workflowId: string) {
  const signer = tenant.keyPair;
  const run = tenant.workflows.getExecution(workflowId);
  if (!run?.scope || !run.launchedBy || !run.workflowVersion) throw new CoreError("Workflow not found.", 404);
  if (!tenant.ledger.verifyIntegrity().isValid) throw new CoreError("Ledger integrity verification failed.", 409);

  const checkpoints: WorkflowCheckpointEvidence[] = [];
  const receipts: ResourceReceipt[] = [];
  const { sequence, hash } = tenant.ledger.getLatestEntry();
  for (const entry of tenant.ledger.getEntries()) {
    if (entry.type === "WORKFLOW_CHECKPOINT" && entry.payload.workflowId === workflowId) {
      const record = entry.payload.record as WorkflowExecutionRecord;
      checkpoints.push({ sequence: entry.sequence, hash: entry.hash, timestamp: entry.timestamp,
        state: record.state, completedTasks: record.completedTasks, waitingReason: record.waitingReason,
        interruptedDuring: record.interruptedDuring, lastRecovery: record.lastRecovery });
    } else if (entry.type === "CORE_RESOURCE_OPERATION") {
      const signed = entry.payload as { event: ResourceOperationEvent; publicKey: string; signature: string };
      if (signed.event?.operation.workflowId === workflowId) {
        receipts.push({ algorithm: "Ed25519", entry, publicKey: signed.publicKey, signature: signed.signature });
      }
    }
  }
  const last = checkpoints.at(-1);
  if (!last) throw new CoreError("Workflow checkpoints are unavailable.", 409);
  await tenant.ledger.whenDurable();
  const publication = tenant.resourceWorkflow.published(run.workflowName);
  const evidence: Omit<WorkflowEvidence, "signature"> = {
    version: 1, companyId: tenant.companyId, workflowId, workflowName: run.workflowName,
    ...(publication && { definition: { finish: publication.finish, checks: publication.checks?.map(check => check.name) ?? [] } }),
    workflowVersion: run.workflowVersion, scope: run.scope, launchedBy: run.launchedBy, state: last.state,
    signerPublicKey: signer.publicKey, ledgerHead: { sequence, hash }, checkpoints, receipts,
  };
  const signed = { ...evidence, signature: signPayload(evidence, signer.privateKey) };
  if (!verifyWorkflowEvidence(signed, signer.publicKey)) throw new CoreError("Workflow evidence verification failed.", 409);
  return NextResponse.json(signed, { headers: {
    "Content-Disposition": `attachment; filename="econara-${workflowId}.json"`, "Cache-Control": "private, no-store",
  } });
}

export async function GET(request: Request) {
  try {
    const { query, tenant, principal, scope, admin } = await auditScope(request);
    const workflowId = new URL(request.url).searchParams.get("workflowId");
    if (workflowId !== null) {
      if (!admin) {
        const run = tenant.workflows.getExecution(workflowId);
        if (!run?.scope || scope.workspaceId !== run.scope.workspaceId || scope.projectId !== run.scope.projectId ||
            !can(tenant, principal, "core:manage", run.scope)) throw new CoreError("Workflow not found in this scope.", 404);
      }
      return await exportWorkflowEvidence(tenant, z.string().regex(/^wf-[\w-]{1,124}$/).parse(workflowId));
    }
    const start = Date.now();
    const { from, to, category, actorId, traceId, limit, offset, order } = query;
    if (from && to && Date.parse(from) > Date.parse(to)) throw new CoreError("The end of the interval must follow the start.", 400);
    const filters: AuditFilters = { sequence: query.sequence, action: query.action, footprintKey: query.footprintKey, from, to, category, actorId, traceId };
    const rollup = query.rollup === undefined ? scope.level === "company" : query.rollup === "true";
    const integrity = tenant.ledger.verifyIntegrity();
    const ledgerEntries = tenant.ledger.getEntries();
    const head = query.throughSequence === undefined ? ledgerEntries.at(-1) : ledgerEntries[query.throughSequence];
    if (!head) throw new CoreError("The requested ledger checkpoint is unavailable.", 400);
    const filtered = projectAuditRecords(ledgerEntries.slice(0, head.sequence + 1), tenant.companyId)
      .flatMap(({ record, destination }) => matchesAudit(record, scope, rollup, filters) &&
        (admin || (record.category !== "retention" && can(tenant, principal, "core:manage", record.scope) &&
          (!destination || can(tenant, principal, "core:view", destination)))) ? [record] : []);
    const page: AuditPage = {
      entries: (order === "desc" ? filtered.reverse() : filtered).slice(offset, offset + limit), totalMatches: filtered.length,
      isChainValid: integrity.isValid, corruptedIndex: integrity.corruptedIndex, executionTimeMs: Date.now() - start,
      ledgerHead: { sequence: head.sequence, hash: head.hash }, signerPublicKey: tenant.keyPair.publicKey,
    };
    if (!query.format) return NextResponse.json(page, { headers: { "Cache-Control": "private, no-store" } });

    if (!integrity.isValid) throw new CoreError("Ledger integrity verification failed.", 409);
    const tree = new MerkleTree(ledgerEntries.slice(0, head.sequence + 1).map(entry => entry.hash));
    const report: Omit<ScopedAuditEvidence, "signature"> = {
      merkle: { root: tree.getRoot(), proofs: page.entries.map(entry => tree.getProof(entry.sequence)) },
      kind: "scoped-audit", version: 2, companyId: tenant.companyId, scope, rollup, filters, offset, limit, order,
      entries: page.entries, totalMatches: page.totalMatches, ledgerHead: page.ledgerHead, signerPublicKey: page.signerPublicKey,
      generatedAt: new Date().toISOString(), generatedBy: principal.actorId,
    };
    const evidence = { ...report, signature: signPayload(report, tenant.keyPair.privateKey) };
    if (!verifyScopedAuditEvidence(evidence, tenant.keyPair.publicKey)) throw new CoreError("The selected audit evidence failed verification.", 409);
    return NextResponse.json(evidence, { headers: { "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="econara-audit-${head.sequence}-${offset}.json"` } });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { query, tenant, principal, scope, admin } = await auditScope(request);
    if (!admin || scope.level !== "company") throw new CoreError("Company administration is required.", 403);
    if (!tenant.ledger.verifyIntegrity().isValid) {
      return NextResponse.json({ error: "Ledger integrity verification failed." }, { status: 409 });
    }
    const periodStart = query.from ?? new Date(Date.now() - 30 * 86400 * 1000).toISOString();
    const periodEnd = query.to ?? new Date().toISOString();
    if (Date.parse(periodStart) >= Date.parse(periodEnd)) {
      return NextResponse.json({ error: "The period end must follow the start." }, { status: 400 });
    }
    const built = await tenant.resourceOperations.transact(async () => {
      const head = tenant.ledger.getLatestEntry();
      const approvalEvents = tenant.ledger.getEntries()
        .filter(({ timestamp, type }) => type === "CORE_RESOURCE_OPERATION" &&
          Date.parse(timestamp) >= Date.parse(periodStart) && Date.parse(timestamp) <= Date.parse(periodEnd))
        .filter(({ payload }) => (payload.event as ResourceOperationEvent).transition === "approve");
      const signer = tenant.keyPair;
      const violations: ApprovalAudit["violations"] = [];
      for (const entry of approvalEvents) {
        const { event, publicKey, signature } = entry.payload as { event: ResourceOperationEvent; publicKey: string; signature: string };
        const valid = verifyResourceReceipt({ algorithm: "Ed25519", entry, publicKey, signature }, signer.publicKey);
        if (!valid || event.operation.requester.id === event.actor.id ||
            event.operation.approver?.id !== event.actor.id) {
          violations.push({
            sequence: entry.sequence, operationId: event.operation.id,
            reason: valid ? "Requester and approver were not independently recorded." : "Invalid signed approval evidence.",
          });
        }
      }
      const report: Omit<ApprovalAudit, "signature"> = {
        version: 1, reportId: randomUUID(), companyId: tenant.companyId, periodStart, periodEnd,
        generatedAt: new Date().toISOString(), generatedBy: principal.actorId,
        approvalCount: approvalEvents.length, violations,
        ledgerHead: { sequence: head.sequence, hash: head.hash },
        signerPublicKey: signer.publicKey,
      };
      const signature = signPayload(report, signer.privateKey);
      await tenant.ledger.appendDurable("CORE_APPROVAL_AUDIT", {
        companyId: tenant.companyId, actorId: principal.actorId, reportId: report.reportId, report, signature,
      });
      return { ...report, signature };
    });
    return NextResponse.json({ report: built });
  } catch (error) {
    return coreFailure(error);
  }
}
