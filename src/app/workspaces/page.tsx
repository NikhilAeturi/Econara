"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowUpRight, Plus } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";

export default function WorkspacesPage() {
  const { workspaces, projects, activeCompanyId, refreshHierarchy, loading, error, permissions } = useHierarchy();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const query = search.trim().toLowerCase();
  const visible = workspaces.filter((workspace) =>
    (!status || workspace.status === status) &&
    [workspace.name, workspace.description, workspace.id].some((item) => item.toLowerCase().includes(query))
  );

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setFailure("");
    try {
      const response = await fetch(`/api/core/hierarchy?companyId=${encodeURIComponent(activeCompanyId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_workspace",
          name: form.get("name"), description: form.get("description"),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to create workspace.");
      setCreating(false);
      setSearch("");
      setStatus("");
      await refreshHierarchy();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to create workspace.");
    } finally {
      setSaving(false);
    }
  }

  return <div className="console-page console-stack">
    <header className="console-row">
      <div><h1>Workspaces</h1><p className="console-muted">Organize business units and their projects.</p></div>
      {permissions.manageCompany && <button type="button" className="console-button" disabled={!activeCompanyId} aria-expanded={creating} onClick={() => setCreating(!creating)}>
        <Plus size={16} aria-hidden /> {creating ? "Cancel" : "New workspace"}
      </button>}
    </header>
    {creating && permissions.manageCompany && <form method="post" className="console-panel console-stack" onSubmit={create}>
      <div className="console-fields">
        <label>Workspace name<input name="name" className="form-input" required maxLength={120} /></label>
        <label>Description<input name="description" className="form-input" maxLength={2000} /></label>
        <button className="console-button" disabled={saving}>{saving ? "Creating…" : "Create workspace"}</button>
      </div>
      {failure && <p role="alert">{failure}</p>}
    </form>}
    {workspaces.length > 0 && <div className="console-fields">
      <label>Search workspaces<input className="form-input" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <label>Status<select className="form-input" value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="">All statuses</option>
        {Array.from(new Set(workspaces.map((workspace) => workspace.status))).map((value) => <option value={value} key={value}>{value}</option>)}
      </select></label>
    </div>}
    {loading && <p role="status">Loading workspaces…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && visible.length === 0 && <p className="console-panel">{workspaces.length ? "No workspaces match your filters." : "No workspaces yet."}</p>}
    <div className="console-grid">{visible.map((workspace) => {
      const projectCount = projects.filter((item) => item.workspaceId === workspace.id).length;
      return <Link href={`/workspaces/${workspace.id}`} className="console-panel console-card-link" key={workspace.id}>
        <div className="console-row"><h2>{workspace.name}</h2><ArrowUpRight size={18} aria-hidden /></div>
        <p className="console-muted">{workspace.status} · {projectCount} {projectCount === 1 ? "project" : "projects"}</p>
        {workspace.description && <p>{workspace.description}</p>}
      </Link>;
    })}</div>
  </div>;
}
