"use client";

import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Bot,
  CheckCircle2,
  Circle,
  FileText,
  Handshake,
  Inbox,
  Plus,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { scopeParams } from "@/lib/hierarchy/scope-links";
import type { HierarchyScope, Project, ScopedResourceAllocation, Workspace } from "@/lib/hierarchy/types";
import type { ResourceOperation } from "@/lib/core/resource-types";
import type { WorkflowState } from "@/lib/workflows/types";
import { MyWork } from "@/components/console/MyWork";
import { ScopeCatchUp } from "@/components/console/ScopeCatchUp";

type OperationsSnapshot = {
  resources: ScopedResourceAllocation[];
  operations: Array<ResourceOperation & { canReview: boolean }>;
  canViewResources: boolean;
  canRequest: boolean;
  pending: number;
  total: number;
};

type WorkflowsSnapshot = {
  executions: Array<{
    workflowId: string;
    workflowName: string;
    displayName?: string;
    state: WorkflowState;
    waitingReason?: string;
    startedAt: string;
  }>;
  total: number;
};

type CommitmentsSnapshot = {
  commitments: Array<{
    id: string;
    title: string;
    state: string;
    resourceName: string;
    term: { quantity: { amount: number; unit: string }; dueDate: string };
  }>;
};

type FilesSnapshot = {
  fileList: Array<{ id: string; name: string; sizeBytes: number; version: number; updatedAt: string }>;
  folders: Array<{ id: string; name: string }>;
};

type SnapshotMeta = {
  bindings: Array<{ bindingId: string; name: string; role: string }>;
  canAllocate: boolean;
};

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });

export function ProjectMissionControl({
  scope,
  project,
  workspace,
  canManage,
}: {
  scope: HierarchyScope;
  project: Project;
  workspace?: Workspace;
  canManage: boolean;
}) {
  const query = scopeParams(scope).toString();
  const baseHref = `/projects/${encodeURIComponent(project.id)}`;
  const channelHref = (channel: string) => `${baseHref}?channel=${encodeURIComponent(channel)}`;

  const ops = useConsoleQuery<OperationsSnapshot>(`/api/core/operations?${query}&rollup=false`, 15_000);
  const workflows = useConsoleQuery<WorkflowsSnapshot>(`/api/core/workflows?${query}&rollup=false&page=1`, 15_000);
  const commitments = useConsoleQuery<CommitmentsSnapshot>(`/api/core/commitments?${query}`, 20_000);
  const files = useConsoleQuery<FilesSnapshot>(`/api/core/files?${query}`, 20_000);
  const snapshot = useConsoleQuery<SnapshotMeta>(`/api/hierarchy/snapshot?${query}`, 20_000);

  const resources = ops.data?.resources ?? [];
  const executions = workflows.data?.executions ?? [];
  const contractList = commitments.data?.commitments ?? [];
  const fileList = files.data?.fileList ?? [];
  const folderList = files.data?.folders ?? [];
  const bindings = snapshot.data?.bindings ?? [];

  const pendingApprovals = ops.data?.pending ?? 0;
  const activeWorkflows = executions.filter((run) => ["pending", "running", "paused"].includes(run.state)).length;
  const awaitingApprovalWorkflows = executions.filter((run) => run.waitingReason === "approval").length;
  const activeCommitments = contractList.filter((c) => ["draft", "proposed", "countersigned", "active", "disputed"].includes(c.state)).length;

  const isBrandNew =
    !ops.loading &&
    !workflows.loading &&
    resources.length === 0 &&
    executions.length === 0 &&
    contractList.length === 0 &&
    fileList.length === 0;

  const checklist = [
    {
      done: resources.length > 0,
      title: "Allocate capacity from workspace",
      detail: resources.length > 0
        ? `${resources.length} resource ${resources.length === 1 ? "pool" : "pools"} ready in this project.`
        : `Carve out budget, compute, or units from ${workspace?.name ?? "the parent workspace"} so work can be reserved safely.`,
      href: channelHref("resources-budget"),
      cta: resources.length > 0 ? "View capacity" : "Allocate capacity",
    },
    {
      done: bindings.length > 0,
      title: "Confirm team & AI agent access",
      detail: bindings.length > 0
        ? `${bindings.length} direct role ${bindings.length === 1 ? "assignment" : "assignments"} configured here.`
        : "Assign Viewer, Requester, Approver, or Manager roles so people and agents have scoped authority.",
      href: channelHref("team-access"),
      cta: "Manage team",
    },
    {
      done: (ops.data?.total ?? 0) > 0 || executions.length > 0,
      title: "Launch a workflow or request capacity",
      detail: executions.length > 0 || (ops.data?.total ?? 0) > 0
        ? `${executions.length} workflow ${executions.length === 1 ? "run" : "runs"} and ${ops.data?.total ?? 0} capacity operations recorded.`
        : "Agents or teammates submit work here; holds automatically pause for human sign-off before deducting capacity.",
      href: channelHref("agent-operations"),
      cta: "Open workflows",
    },
    {
      done: contractList.length > 0 || fileList.length > 0,
      title: "Store deliverables & sign commitments",
      detail: contractList.length > 0 || fileList.length > 0
        ? `${fileList.length} ${fileList.length === 1 ? "file" : "files"} and ${contractList.length} ${contractList.length === 1 ? "commitment" : "commitments"} tracked.`
        : "Upload versioned files, pin snapshots, or draft tamper-proof bilateral SLAs with counterparties.",
      href: channelHref(fileList.length > 0 ? "commitments-slas" : "files"),
      cta: fileList.length > 0 ? "View commitments" : "Upload files",
    },
  ];

  return (
    <div className="console-stack">
      {/* ── 1. Project Vital Signs Strip ── */}
      <section className="project-kpi-grid" aria-label="Project vital signs">
        <Link href={channelHref("resources-budget")} className="console-panel project-kpi-card">
          <div className="console-row">
            <span className="project-kpi-label"><Wallet size={15} aria-hidden /> Capacity pools</span>
            <ArrowRight size={15} className="console-muted" aria-hidden />
          </div>
          <strong className="project-kpi-value">
            {ops.loading ? "…" : resources.length}
          </strong>
          <span className="console-muted project-kpi-sub">
            {resources.length === 0
              ? "None allocated yet — click to allocate"
              : `${resources.filter((r) => r.availableCapacity > 0).length} with available balance`}
          </span>
        </Link>

        <Link href={channelHref("approvals")} className="console-panel project-kpi-card" data-highlight={pendingApprovals > 0 ? "amber" : undefined}>
          <div className="console-row">
            <span className="project-kpi-label"><Inbox size={15} aria-hidden /> Pending approvals</span>
            <ArrowRight size={15} className="console-muted" aria-hidden />
          </div>
          <strong className="project-kpi-value">
            {ops.loading ? "…" : pendingApprovals}
          </strong>
          <span className="console-muted project-kpi-sub">
            {pendingApprovals > 0 ? "Waiting for independent review" : "No requests waiting"}
          </span>
        </Link>

        <Link href={channelHref("agent-operations")} className="console-panel project-kpi-card">
          <div className="console-row">
            <span className="project-kpi-label"><Bot size={15} aria-hidden /> Active workflows</span>
            <ArrowRight size={15} className="console-muted" aria-hidden />
          </div>
          <strong className="project-kpi-value">
            {workflows.loading ? "…" : activeWorkflows}
          </strong>
          <span className="console-muted project-kpi-sub">
            {awaitingApprovalWorkflows > 0
              ? `${awaitingApprovalWorkflows} paused for approval`
              : `${executions.length} total runs`}
          </span>
        </Link>

        <Link href={channelHref(contractList.length > 0 ? "commitments-slas" : "files")} className="console-panel project-kpi-card">
          <div className="console-row">
            <span className="project-kpi-label"><Handshake size={15} aria-hidden /> Agreements & files</span>
            <ArrowRight size={15} className="console-muted" aria-hidden />
          </div>
          <strong className="project-kpi-value">
            {commitments.loading || files.loading ? "…" : `${activeCommitments} · ${fileList.length}`}
          </strong>
          <span className="console-muted project-kpi-sub">
            {activeCommitments} active {activeCommitments === 1 ? "commitment" : "commitments"} · {fileList.length} {fileList.length === 1 ? "file" : "files"}
            {folderList.length > 0 ? `, ${folderList.length} folders` : ""}
          </span>
        </Link>
      </section>

      {/* ── 2. Quick Day-to-Day Actions ── */}
      <section className="console-panel project-quick-actions" aria-label="Quick project actions">
        <div className="console-row">
          <div className="project-quick-title">
            <strong>Day-to-day actions</strong>
            <span className="console-muted">Jump directly to common project work</span>
          </div>
          <div className="console-actions">
            <Link className="console-button" href={channelHref("agent-operations")}>
              <Plus size={15} aria-hidden /> Start workflow
            </Link>
            <Link className="console-button console-button-secondary" href={channelHref("resources-budget")}>
              <Wallet size={15} aria-hidden /> Request capacity
            </Link>
            <Link className="console-button console-button-secondary" href={channelHref("approvals")}>
              <ShieldCheck size={15} aria-hidden /> Review approvals{pendingApprovals > 0 ? ` (${pendingApprovals})` : ""}
            </Link>
            <Link className="console-button console-button-secondary" href={channelHref("files")}>
              <FileText size={15} aria-hidden /> Upload file
            </Link>
            <Link className="console-button console-button-secondary" href={channelHref("commitments-slas")}>
              <Handshake size={15} aria-hidden /> Commitments
            </Link>
            {canManage && (
              <Link className="console-button console-button-secondary" href={channelHref("team-access")}>
                <Users size={15} aria-hidden /> Team
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* ── 3. Project Workflow Checklist (auto-open for brand-new projects) ── */}
      <details className="console-panel console-guide" open={isBrandNew}>
        <summary className="console-guide-summary">
          <span className="console-guide-title">
            <Activity size={16} aria-hidden />
            <span>Project operational guide</span>
            <span className="console-muted console-guide-sub">
              {checklist.filter((item) => item.done).length} of {checklist.length} areas active in {project.name}
            </span>
          </span>
        </summary>
        <div className="console-guide-grid console-guide-body">
          {checklist.map((step) => (
            <div key={step.title} className="console-guide-card">
              <div className="console-row">
                <span className={step.done ? "console-pill console-pill-success" : "console-pill"}>
                  {step.done ? <CheckCircle2 size={13} aria-hidden /> : <Circle size={13} aria-hidden />}
                  {step.done ? "Ready" : "Next step"}
                </span>
              </div>
              <h3>{step.title}</h3>
              <p className="console-muted">{step.detail}</p>
              <Link className="console-guide-link" href={step.href}>
                {step.cta} <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
          ))}
        </div>
      </details>

      {/* ── 4. Two-Column Daily Operations Workspace ── */}
      <div className="project-mission-grid">
        <div className="console-stack">
          <MyWork scope={scope} />
          <ScopeCatchUp scope={scope} />
        </div>

        <div className="console-stack">
          {/* Allocated Capacity Summary */}
          <section className="console-panel console-stack" aria-label="Allocated capacity">
            <div className="console-row">
              <h2>Allocated capacity</h2>
              <Link href={channelHref("resources-budget")}>Manage capacity</Link>
            </div>
            {ops.loading && <p role="status">Loading capacity…</p>}
            {!ops.loading && resources.length === 0 && (
              <div className="console-stack">
                <p className="console-muted">
                  No capacity has been allocated to this project yet. Allocate a share from {workspace?.name ?? "the parent workspace"} to run requests or workflows.
                </p>
                <div>
                  <Link className="console-button console-button-secondary" href={channelHref("resources-budget")}>
                    Allocate capacity <ArrowRight size={15} aria-hidden />
                  </Link>
                </div>
              </div>
            )}
            {resources.length > 0 && (
              <ul className="console-list">
                {resources.map((item) => {
                  const pctAvailable = item.totalCapacity > 0
                    ? Math.max(0, Math.min(100, (item.availableCapacity / item.totalCapacity) * 100))
                    : 0;
                  const pctReserved = item.totalCapacity > 0
                    ? Math.max(0, Math.min(100 - pctAvailable, (item.reservedCapacity / item.totalCapacity) * 100))
                    : 0;
                  return (
                    <li key={item.resourceId} className="console-stack">
                      <div className="console-row">
                        <strong>{item.resourceName}</strong>
                        <span className="console-muted">
                          {number.format(item.availableCapacity)} / {number.format(item.totalCapacity)} {item.unit} available
                        </span>
                      </div>
                      <div className="capacity-bar" role="progressbar" aria-valuenow={Math.round(pctAvailable)} aria-valuemin={0} aria-valuemax={100}>
                        <div className="capacity-bar-available" style={{ width: `${pctAvailable}%` }} />
                        <div className="capacity-bar-reserved" style={{ width: `${pctReserved}%` }} />
                      </div>
                      {item.reservedCapacity > 0 && (
                        <span className="console-muted" style={{ fontSize: "0.82rem" }}>
                          {number.format(item.reservedCapacity)} {item.unit} currently held in pending/active reservations
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Recent Workflows & Deliverables */}
          <section className="console-panel console-stack" aria-label="Recent workflows and deliverables">
            <div className="console-row">
              <h2>Recent workflows & files</h2>
              <Link href={channelHref("activity")}>Activity & metrics</Link>
            </div>
            {executions.length === 0 && fileList.length === 0 && contractList.length === 0 ? (
              <p className="console-muted">
                Workflow runs, commitments, and uploaded files will appear here as your team works in this project.
              </p>
            ) : (
              <ul className="console-list">
                {executions.slice(0, 3).map((run) => (
                  <li key={run.workflowId} className="console-row">
                    <div className="min-w-0">
                      <strong className="console-wrap">{run.displayName || run.workflowName}</strong>
                      <p className="console-muted">
                        Workflow · {run.waitingReason === "approval" ? "Awaiting approval" : run.state} · {new Date(run.startedAt).toLocaleDateString()}
                      </p>
                    </div>
                    <Link href={`${channelHref("agent-operations")}&workflowId=${encodeURIComponent(run.workflowId)}`}>Open</Link>
                  </li>
                ))}
                {contractList.slice(0, 2).map((contract) => (
                  <li key={contract.id} className="console-row">
                    <div className="min-w-0">
                      <strong className="console-wrap">{contract.title}</strong>
                      <p className="console-muted">
                        Commitment · {contract.state} · {number.format(contract.term.quantity.amount)} {contract.term.quantity.unit}
                      </p>
                    </div>
                    <Link href={`${channelHref("commitments-slas")}#${encodeURIComponent(contract.id)}`}>Open</Link>
                  </li>
                ))}
                {fileList.slice(0, 3).map((file) => (
                  <li key={file.id} className="console-row">
                    <div className="min-w-0">
                      <strong className="console-wrap">{file.name}</strong>
                      <p className="console-muted">
                        File v{file.version} · {file.sizeBytes.toLocaleString()} bytes
                      </p>
                    </div>
                    <Link href={`${channelHref("files")}&file=${encodeURIComponent(file.id)}`}>Inspect</Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
