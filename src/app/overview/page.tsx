"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, FolderKanban, Layers } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { MyWork } from "@/components/console/MyWork";
import { ResumeWork } from "@/components/console/Workplace";
import { ScopeMetrics } from "@/components/console/ScopeMetrics";

export default function OverviewPage() {
  const { activeCompanyId, activeCompanyName, workspaces, projects, permissions, loading, error } = useHierarchy();
  const [reports, setReports] = useState(false);
  const scope = { companyId: activeCompanyId, level: "company" as const };
  const needsInitialSetup = !loading && !error && workspaces.length === 0 && projects.length === 0;

  return (
    <div className="console-page ui-page">
      <header className="ui-header">
        <div className="ui-header-title">
          <h1>{activeCompanyName || "Overview"}</h1>
          {!loading && activeCompanyId && (
            <span className="ui-meta-count">
              {workspaces.length} {workspaces.length === 1 ? "workspace" : "workspaces"} · {projects.length} {projects.length === 1 ? "project" : "projects"}
            </span>
          )}
        </div>
        {!loading && activeCompanyId && (
          <div className="ui-header-actions">
            <Link className="ui-btn-sm" href="/inbox">Open Inbox</Link>
            {permissions.viewCompany && <Link className="ui-btn-sm" href="/analytics">Resources</Link>}
          </div>
        )}
      </header>

      {loading && <p className="console-muted" role="status">Opening your workspace…</p>}
      {error && <p role="alert">{error}</p>}

      {!loading && !error && activeCompanyId && (
        <>
          <ResumeWork key={activeCompanyId} companyId={activeCompanyId} hasWorkspaces={workspaces.length > 0} canCreate={permissions.manageCompany} />

          {needsInitialSetup && (
            <section className="ui-section" aria-label="Initial setup">
              <div className="ui-section-head">
                <h2>Get started</h2>
              </div>
              <div className="ui-setup-strip">
                <Link className="ui-setup-step" href="/analytics">
                  <span><span className="ui-setup-num">01</span>Register resources</span>
                  <ArrowRight size={14} aria-hidden />
                </Link>
                <Link className="ui-setup-step" href="/workspaces">
                  <span><span className="ui-setup-num">02</span>Create a workspace</span>
                  <ArrowRight size={14} aria-hidden />
                </Link>
                <Link className="ui-setup-step" href="/projects">
                  <span><span className="ui-setup-num">03</span>Open a project room</span>
                  <ArrowRight size={14} aria-hidden />
                </Link>
              </div>
            </section>
          )}

          <div className="ui-overview-grid">
            <MyWork key={"work-" + activeCompanyId} scope={scope} rollup />

            <section className="ui-section" aria-label="Active workspaces and projects">
              <div className="ui-section-head">
                <h2>{projects.length > 0 ? "Active projects" : "Workspaces"}</h2>
                <div className="ui-header-actions">
                  <Link className="ui-meta-count" href="/workspaces">Workspaces ({workspaces.length})</Link>
                  <Link className="ui-meta-count" href="/projects">Projects ({projects.length})</Link>
                </div>
              </div>
              <div className="ui-surface">
                {projects.length > 0 ? (
                  projects.slice(0, 6).map((project) => {
                    const ws = workspaces.find((item) => item.id === project.workspaceId);
                    return (
                      <Link key={project.id} href={`/projects/${encodeURIComponent(project.id)}`} className="ui-room-link">
                        <span className="ui-room-left">
                          <FolderKanban size={15} className="ui-room-icon" aria-hidden />
                          <span className="min-w-0">
                            <span className="ui-room-name">{project.name}</span>
                            {ws && <span className="ui-room-sub"> · {ws.name}</span>}
                          </span>
                        </span>
                        <span className="ui-header-actions">
                          <span className={`ui-dot ${project.status === "active" ? "ui-dot-green" : ""}`} aria-hidden />
                          <ArrowRight size={14} className="ui-room-icon" aria-hidden />
                        </span>
                      </Link>
                    );
                  })
                ) : workspaces.length > 0 ? (
                  workspaces.slice(0, 6).map((workspace) => (
                    <Link key={workspace.id} href={`/workspaces/${encodeURIComponent(workspace.id)}`} className="ui-room-link">
                      <span className="ui-room-left">
                        <Layers size={15} className="ui-room-icon" aria-hidden />
                        <span className="ui-room-name">{workspace.name}</span>
                      </span>
                      <ArrowRight size={14} className="ui-room-icon" aria-hidden />
                    </Link>
                  ))
                ) : (
                  <p className="ui-empty">No workspaces or projects yet.</p>
                )}
              </div>
            </section>
          </div>

          {permissions.viewCompany && (
            <details className="console-disclosure work-reports" open={reports} onToggle={(e) => setReports(e.currentTarget.open)}>
              <summary className="ui-btn-sm" style={{ width: "fit-content" }}>
                <ChevronDown size={14} aria-hidden />
                <span>Company reporting</span>
              </summary>
              {reports && <div style={{ marginTop: "12px" }}><ScopeMetrics scope={scope} rollup /></div>}
            </details>
          )}
        </>
      )}
    </div>
  );
}
