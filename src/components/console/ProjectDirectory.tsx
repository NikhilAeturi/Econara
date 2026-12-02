"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowUpRight, FolderKanban, Plus } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";

export function ProjectDirectory({ workspaceId }: { workspaceId?: string }) {
  const { activeCompanyId, workspaces, projects, loading, error, refreshHierarchy, permissions } = useHierarchy();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const [search, setSearch] = useState("");
  const [filterWorkspace, setFilterWorkspace] = useState("");

  const scopedProjects = workspaceId ? projects.filter((project) => project.workspaceId === workspaceId) : projects;
  const term = search.trim().toLowerCase();
  const visibleProjects = scopedProjects.filter((project) =>
    (!filterWorkspace || project.workspaceId === filterWorkspace) &&
    (!term || [project.name, project.description, project.id].some((value) => value.toLowerCase().includes(term)))
  );

  const writableWorkspaces = workspaces.filter((workspace) =>
    workspace.status === "active" && permissions.manageWorkspaces.includes(workspace.id) &&
    (!workspaceId || workspace.id === workspaceId));
  const canCreate = writableWorkspaces.length > 0;

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setFailure("");
    try {
      const targetWorkspace = workspaceId ?? String(fields.get("workspaceId") ?? "");
      const params = new URLSearchParams({ companyId: activeCompanyId, workspaceId: targetWorkspace });
      const response = await fetch(`/api/core/hierarchy?${params}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_project",
          name: fields.get("name"),
          description: fields.get("description"),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to create project.");
      await refreshHierarchy();
      router.push(`/projects/${result.project.id}`);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to create project.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="console-stack">
      <div className="console-row">
        <div>
          <h2>Projects</h2>
          <p className="console-muted">
            Each project is a daily working room with its own budget capacity, workflows, approvals, commitments, and versioned files.
          </p>
        </div>
        {canCreate && <button className="console-button" type="button" onClick={() => setCreating(!creating)} aria-expanded={creating}>
          <Plus size={16} aria-hidden /> {creating ? "Cancel" : "New project"}
        </button>}
      </div>
      {creating && canCreate && <form className="console-panel console-stack" onSubmit={create}>
        <div className="console-fields">
          {!workspaceId && <label>Workspace<select className="form-input" name="workspaceId" required>
            {writableWorkspaces.map((workspace) => <option value={workspace.id} key={workspace.id}>{workspace.name}</option>)}</select></label>}
          <label>Project name<input className="form-input" name="name" required maxLength={120} placeholder="e.g. Q4 Fleet Dispatch" /></label>
          <label>Description<input className="form-input" name="description" maxLength={2000} placeholder="What this project delivers" /></label>
          <button className="console-button" disabled={saving}>{saving ? "Creating…" : "Create project"}</button>
        </div>
        {failure && <p role="alert">{failure}</p>}
      </form>}
      {scopedProjects.length > 0 && (
        <div className="console-fields">
          <label>Find projects
            <input className="form-input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name or description" />
          </label>
          {!workspaceId && workspaces.length > 1 && (
            <label>Workspace
              <select className="form-input" value={filterWorkspace} onChange={(event) => setFilterWorkspace(event.target.value)}>
                <option value="">All workspaces</option>
                {workspaces.map((ws) => <option key={ws.id} value={ws.id}>{ws.name}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {loading && <p role="status">Loading projects…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && visibleProjects.length === 0 && (
        <div className="console-panel console-stack">
          <p>{scopedProjects.length ? "No projects match your filters." : "No projects yet."}</p>
          {workspaces.length === 0
            ? <p className="console-muted">Projects live inside Workspaces (business units). <Link href="/workspaces">Create a workspace to get started</Link>.</p>
            : !scopedProjects.length && <p className="console-muted">Create a project above to organize capacity, workflows, approvals, and files for a specific initiative.</p>}
        </div>
      )}
      <div className="console-grid">
        {visibleProjects.map((project) => {
          const ws = workspaces.find((workspace) => workspace.id === project.workspaceId);
          const enabledTabs = project.channels.filter((ch) => ch.enabled).length;
          return (
            <article key={project.id} className="console-panel console-stack project-directory-card">
              <div className="console-stack" style={{ gap: "0.45rem" }}>
                <div className="console-row">
                  <Link href={`/projects/${project.id}`} className="project-directory-title">
                    <FolderKanban size={17} aria-hidden />
                    <span>{project.name}</span>
                    <ArrowUpRight size={16} aria-hidden />
                  </Link>
                  <div className="console-actions">
                    <span className="console-status" data-state={project.status === "active" ? "fulfilled" : undefined}>{project.status}</span>
                    <span className="console-status" data-state={project.health === "healthy" ? "reserved" : project.health === "warning" ? "requested" : undefined}>{project.health}</span>
                  </div>
                </div>
                <p className="console-muted">
                  {ws?.name ?? "Workspace"} · {enabledTabs} active {enabledTabs === 1 ? "tab" : "tabs"}
                </p>
                {project.description && <p className="console-wrap">{project.description}</p>}
              </div>
              <div className="console-actions project-directory-links">
                <Link className="project-quick-chip" href={`/projects/${project.id}?channel=mission-control`}>Mission Control</Link>
                <Link className="project-quick-chip" href={`/projects/${project.id}?channel=approvals`}>Approvals</Link>
                <Link className="project-quick-chip" href={`/projects/${project.id}?channel=resources-budget`}>Resources</Link>
                <Link className="project-quick-chip" href={`/projects/${project.id}?channel=agent-operations`}>Workflows</Link>
                <Link className="project-quick-chip" href={`/projects/${project.id}?channel=files`}>Files</Link>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
