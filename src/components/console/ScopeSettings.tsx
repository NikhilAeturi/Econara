"use client";

import { useState, type FormEvent } from "react";
import { useHierarchy } from "@/context/HierarchyContext";
import { scopeParams } from "./ResourceGovernance";
import type { HierarchyScope, Workspace, Project } from "@/lib/hierarchy/types";

const statuses = ["active", "standby", "completed", "archived", "suspended"] as const;

export function ScopeSettings({ scope, entity }: { scope: HierarchyScope; entity?: Workspace | Project }) {
  const { permissions, activeCompanyName, refreshHierarchy } = useHierarchy();
  const editable = scope.level === "company" ? permissions.manageCompany : scope.projectId
    ? permissions.manageProjects.includes(scope.projectId)
    : permissions.manageWorkspaces.includes(scope.workspaceId || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/core/hierarchy?${scopeParams(scope)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: `update_${scope.level}`, name: fields.get("name"),
          description: fields.get("description") ?? undefined, status: fields.get("status") ?? undefined,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to save settings.");
      await refreshHierarchy();
      setNotice("Settings saved.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to save settings.");
    } finally {
      setSaving(false);
    }
  }

  return <section className="console-panel console-stack">
    <h2>{scope.level === "company" ? "Company" : scope.level === "workspace" ? "Workspace" : "Project"} details</h2>
    <form className="console-stack" onSubmit={save}>
      <div className="console-fields">
        <label>Name<input name="name" className="form-input" defaultValue={entity?.name ?? activeCompanyName} required maxLength={120} readOnly={!editable} /></label>
        {entity && <label>Status<select name="status" className="form-input" defaultValue={entity.status} disabled={!editable}>
          {statuses.map((status) => <option key={status} value={status}>{status}</option>)}
        </select></label>}
      </div>
      {entity && <label className="console-label">Description<textarea name="description" className="form-input" defaultValue={entity.description} maxLength={2000} rows={3} readOnly={!editable} /></label>}
      {editable && <div><button className="console-button" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button></div>}
    </form>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <code className="console-muted console-wrap">{entity?.id ?? scope.companyId}</code>
  </section>;
}
