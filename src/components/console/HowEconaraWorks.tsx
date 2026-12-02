"use client";

import Link from "next/link";
import { ArrowRight, CheckCircle2, FolderKanban, Layers, ShieldCheck, Sparkles, Wallet } from "lucide-react";

const steps = [
  {
    number: "01",
    title: "Register shared resources",
    description: "Define budgets, GPU hours, inventory, or team capacity once. Econara enforces strict math so capacity can never be double-spent.",
    href: "/analytics",
    cta: "Open Resources",
    icon: Wallet,
  },
  {
    number: "02",
    title: "Organize workspaces & projects",
    description: "Split company capacity into departments (Workspaces) and daily execution rooms (Projects) where teams and AI agents work together.",
    href: "/workspaces",
    cta: "Open Workspaces",
    icon: Layers,
  },
  {
    number: "03",
    title: "Run daily work inside projects",
    description: "Inside a project, launch workflows, request capacity holds, sign bilateral SLAs, exchange handoffs, and manage versioned deliverables.",
    href: "/projects",
    cta: "Browse Projects",
    icon: FolderKanban,
  },
  {
    number: "04",
    title: "Approve & verify everything",
    description: "Independent reviewers approve holds with live capacity impact briefs. Every transition creates an offline-verifiable signed receipt.",
    href: "/inbox",
    cta: "Open Inbox",
    icon: ShieldCheck,
  },
] as const;

export function HowEconaraWorks({
  defaultOpen,
  hasWorkspaces,
  hasProjects,
}: {
  defaultOpen?: boolean;
  hasWorkspaces: boolean;
  hasProjects: boolean;
}) {
  const showExpanded = defaultOpen ?? (!hasWorkspaces || !hasProjects);

  return (
    <details className="console-panel console-guide" open={showExpanded}>
      <summary className="console-guide-summary">
        <span className="console-guide-title">
          <Sparkles size={16} aria-hidden />
          <span>How Econara works</span>
          <span className="console-muted console-guide-sub">
            One shared operating room for resources, AI workflows, approvals, files, and signed proof
          </span>
        </span>
      </summary>
      <div className="console-stack console-guide-body">
        <p className="console-muted">
          Instead of scattering budgets in spreadsheets, approvals in chat, agreements in external PDF tools, and files in separate drives, Econara keeps every project&apos;s live capacity, agent workflows, human sign-offs, contracts, and deliverables in one verifiable place.
        </p>
        <div className="console-guide-grid">
          {steps.map((step) => {
            const Icon = step.icon;
            const done =
              (step.number === "02" && hasWorkspaces) ||
              (step.number === "03" && hasProjects);
            return (
              <div key={step.number} className="console-guide-card">
                <div className="console-row">
                  <span className="console-guide-badge">
                    <Icon size={14} aria-hidden /> Step {step.number}
                  </span>
                  {done && (
                    <span className="console-pill console-pill-success">
                      <CheckCircle2 size={12} aria-hidden /> Active
                    </span>
                  )}
                </div>
                <h3>{step.title}</h3>
                <p className="console-muted">{step.description}</p>
                <Link className="console-guide-link" href={step.href}>
                  {step.cta} <ArrowRight size={14} aria-hidden />
                </Link>
              </div>
            );
          })}
        </div>
      </div>
    </details>
  );
}
