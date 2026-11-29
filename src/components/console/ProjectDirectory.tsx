"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";

export function ProjectDirectory({ workspaceId }: { workspaceId?: string }) {
  const { activeCompanyId, workspaces, projects, loading, error, refreshHierarchy, permissions } = useHierarchy();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const visibleProjects = workspaceId ? projects.filter((project) => project.workspaceId === workspaceId) : projects;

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
        <h2>Projects</h2>
        {canCreate && <button className="console-button" type="button" onClick={() => setCreating(!creating)} aria-expanded={creating}>
          <Plus size={16} aria-hidden /> {creating ? "Cancel" : "New project"}
        </button>}
      </div>
      {creating && canCreate && <form className="console-panel console-stack" onSubmit={create}>
        <div className="console-fields">
          {!workspaceId && <label>Workspace<select className="form-input" name="workspaceId" required>
            {writableWorkspaces.map((workspace) => <option value={workspace.id} key={workspace.id}>{workspace.name}</option>)}</select></label>}
          <label>Project name<input className="form-input" name="name" required maxLength={120} /></label>
          <label>Description<input className="form-input" name="description" maxLength={2000} /></label>
          <button className="console-button" disabled={saving}>{saving ? "Creating…" : "Create project"}</button>
        </div>
        {failure && <p role="alert">{failure}</p>}
      </form>}
      {loading && <p role="status">Loading projects…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && visibleProjects.length === 0 && (
        <div className="console-panel console-stack">
          <p>No projects yet.</p>
          {workspaces.length === 0 && <Link href="/workspaces">Create a workspace to get started</Link>}
        </div>
      )}
      <div className="console-grid">
        {visibleProjects.map((project) => (
          <Link key={project.id} href={`/projects/${project.id}`} className="console-panel console-card-link">
            <div className="console-row"><h3>{project.name}</h3><ArrowUpRight size={18} aria-hidden /></div>
            <p className="console-muted">{workspaces.find((workspace) => workspace.id === project.workspaceId)?.name}</p>
            {project.description && <p>{project.description}</p>}
          </Link>
        ))}
      </div>
    </section>
  );
}
