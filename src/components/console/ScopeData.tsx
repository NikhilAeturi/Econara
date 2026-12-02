"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useHierarchy } from "@/context/HierarchyContext";
import { RefreshCw } from "lucide-react";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { ResourceGovernance } from "./ResourceGovernance";

type ScopeSnapshot = {
  parentResources: Array<{ id: string; name: string; unit: string; available: number }>;
  canAllocate: boolean;
  bindings: Array<{ bindingId: string; actorId?: string; roleId?: string; name: string; role: string }>;
  entries: Array<{ sequence: number; type: string; timestamp: string; hash: string }>;
};

type AccessDirectory = {
  members: Array<{ actorId: string; name: string; category: "human" | "agent"; offboardedAt?: string }>;
  roles: Array<{ id: string; name: string }>;
};

const roleGuides = [
  { name: "Viewer", summary: "Read capacity, files, workflows, commitments, and activity in this scope." },
  { name: "Requester", summary: "Everything in Viewer, plus submit capacity requests and start workflows." },
  { name: "Approver", summary: "Everything in Viewer, plus independently approve or reject capacity holds in Approvals." },
  { name: "Scope manager", summary: "Allocate capacity, manage files and workflows, and configure scope settings." },
] as const;

const names = {
  resources: "Resource allocations",
  access: "People & access",
  activity: "Activity",
} as const;

export function ScopedResources({ scope }: { scope: HierarchyScope }) {
  const [revision, setRevision] = useState(0);
  return <><ResourceGovernance scope={scope} key={revision} /><ScopeData scope={scope} view="resources" onChange={() => setRevision((value) => value + 1)} /></>;
}

export function ScopeData({ scope, view, onChange }: { scope: HierarchyScope; view: keyof typeof names; onChange?: () => void }) {
  const params = new URLSearchParams({ companyId: scope.companyId });
  if (scope.workspaceId) params.set("workspaceId", scope.workspaceId);
  if (scope.projectId) params.set("projectId", scope.projectId);
  const endpoint = `/api/hierarchy/snapshot?${params}`;
  const [snapshot, setSnapshot] = useState<ScopeSnapshot | null>(null);
  const [accessDirectory, setAccessDirectory] = useState<AccessDirectory | null>(null);
  const { permissions } = useHierarchy();
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);

  const [notice, setNotice] = useState("");
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(endpoint, { signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load scope.");
      setSnapshot(data);
      setFailure("");
    } catch (error) {
      if (!signal?.aborted) setFailure(error instanceof Error ? error.message : "Unable to load scope.");
    }
  }, [endpoint]);

  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(null);
    setFailure("");
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (view !== "access" || !permissions.administer || scope.level === "company") {
      setAccessDirectory(null);
      return;
    }
    const controller = new AbortController();
    fetch(`/api/core/access?companyId=${encodeURIComponent(scope.companyId)}`, { signal: controller.signal })
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (data && !controller.signal.aborted) {
          setAccessDirectory({
            members: (data.members ?? []).filter((m: { offboardedAt?: string }) => !m.offboardedAt),
            roles: (data.roles ?? []).filter((r: { id: string }) => r.id !== "role:admin"),
          });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [view, permissions.administer, scope.companyId, scope.level]);

  useEffect(() => {
    if (view !== "activity") return;
    const controller = new AbortController();
    const live = (event: Event) => {
      const detail = (event as CustomEvent<{ params: string; entries: ScopeSnapshot["entries"] }>).detail;
      if (endpoint === "/api/hierarchy/snapshot?" + detail.params) setSnapshot(current => current && { ...current, entries: detail.entries });
    };
    window.addEventListener("econara:scope_activity", live);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(controller.signal);
    }, 60_000);
    return () => { window.removeEventListener("econara:scope_activity", live); clearInterval(timer); controller.abort(); };
  }, [load, view, endpoint]);

  async function update(change: Record<string, unknown>) {
    setSaving(true);
    setNotice("");
    setFailure("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to save changes.");
      await load();
      setNotice("Allocation updated.");
      onChange?.();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to save changes.");
    } finally {
      setSaving(false);
    }
  }

  async function updateScopedRole(action: "grant_role" | "revoke_role", actorId: string, roleId: string) {
    setSaving(true);
    setNotice("");
    setFailure("");
    try {
      const response = await fetch(`/api/core/access?${params}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, actorId, roleId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to update role.");
      await load();
      setNotice(action === "grant_role" ? "Role assigned in this scope." : "Role removed from this scope.");
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to update role.");
    } finally {
      setSaving(false);
    }
  }

  function submitAllocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void update({ action: form.get("action"), resourceId: form.get("resourceId"), amount: Number(form.get("amount")) });
  }

  function submitRoleGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void updateScopedRole("grant_role", String(form.get("actorId")), String(form.get("roleId")));
  }

  return (
    <section className="console-panel console-stack">
      <div className="console-row">
        <h2>{names[view]}</h2>
        <div className="console-actions">
          {view === "activity" && (permissions.administer || (scope.projectId ? permissions.manageProjects.includes(scope.projectId)
            : scope.workspaceId && permissions.manageWorkspaces.includes(scope.workspaceId))) && <Link href={`/security?${params}`}>Open audit ledger</Link>}
          <button className="console-button console-button-secondary" type="button" onClick={() => void load()} aria-label="Refresh">
            <RefreshCw size={15} aria-hidden />
          </button>
        </div>
      </div>
      {failure && <p role="alert">{failure}</p>}
      {notice && <p role="status">{notice}</p>}
      {!snapshot && !failure && <p role="status">Loading…</p>}
      {snapshot && view === "resources" && <>
        {!snapshot.canAllocate && <p className="console-muted">Allocations are managed in the parent scope.</p>}
        {snapshot.canAllocate && snapshot.parentResources.length === 0 && (
          <p className="console-muted">
            No resources available from the parent scope.
            {scope.level === "project" ? " Allocate capacity to the parent workspace first." : " Register a resource under Company resources first."}
          </p>
        )}
        {snapshot.canAllocate && snapshot.parentResources.length > 0 && (
          <form className="console-fields" onSubmit={submitAllocation}>
            <label>Resource<select className="form-input" name="resourceId" required>
              {snapshot.parentResources.map((resource) => <option value={resource.id} key={resource.id}>{resource.name} ({resource.available.toLocaleString()} {resource.unit} available in parent)</option>)}
            </select></label>
            <label>Amount<input className="form-input" name="amount" type="number" step="any" min="0" required /></label>
            <label>Change<select className="form-input" name="action"><option value="allocate">Allocate</option><option value="reclaim">Return to parent</option></select></label>
            <button className="console-button" disabled={saving}>Apply</button>
          </form>
        )}
      </>}
      {snapshot && view === "access" && <>
        {snapshot.bindings.length === 0 ? (
          <p className="console-muted">
            No roles assigned directly in this scope.
            {scope.level === "project" && " Workspace members inherit workspace permissions only up to what is granted here."}
          </p>
        ) : (
          <ul className="console-list">{snapshot.bindings.map((binding) => (
            <li key={binding.bindingId} className="console-row">
              <div>
                <strong>{binding.name}</strong>
                <p className="console-muted">{binding.role}</p>
              </div>
              {permissions.administer && binding.actorId && binding.roleId && scope.level !== "company" && (
                <button
                  type="button"
                  className="console-button console-button-secondary"
                  disabled={saving}
                  onClick={() => void updateScopedRole("revoke_role", binding.actorId!, binding.roleId!)}
                >
                  Remove
                </button>
              )}
            </li>
          ))}</ul>
        )}
        {permissions.administer && scope.level !== "company" && accessDirectory && (
          accessDirectory.members.length > 0 ? (
            <form className="console-fields console-divider" onSubmit={submitRoleGrant}>
              <label>Person or agent
                <select className="form-input" name="actorId" required defaultValue="">
                  <option value="" disabled>Select an identity</option>
                  {accessDirectory.members.map((member) => (
                    <option key={member.actorId} value={member.actorId}>
                      {member.name} ({member.category === "human" ? "Person" : "Agent"})
                    </option>
                  ))}
                </select>
              </label>
              <label>Role in this scope
                <select className="form-input" name="roleId" required>
                  {accessDirectory.roles.map((role) => (
                    <option key={role.id} value={role.id}>{role.name}</option>
                  ))}
                </select>
              </label>
              <button className="console-button" disabled={saving}>{saving ? "Saving…" : "Assign role"}</button>
            </form>
          ) : (
            <p className="console-muted console-divider">
              No people or agents have been created yet. <Link href="/people-access">Create identities and keys in People &amp; access</Link>.
            </p>
          )
        )}
        <details className="console-disclosure">
          <summary>What each role allows</summary>
          <ul className="console-list">
            {roleGuides.map((guide) => (
              <li key={guide.name}>
                <strong>{guide.name}</strong>
                <p className="console-muted">{guide.summary}</p>
              </li>
            ))}
          </ul>
        </details>
        {permissions.administer && <Link href="/people-access">Create identities &amp; manage company-wide access</Link>}
      </>}
      {snapshot && view === "activity" && (
        snapshot.entries.length === 0 ? <p className="console-muted">No ledger activity recorded in this scope.</p> :
        <ol className="console-list">{snapshot.entries.map((entry) => (
          <li key={entry.sequence} className="console-row">
            <div><strong className="console-event-name">{entry.type.replaceAll("_", " ")}</strong><br />
              <code className="console-muted" title={entry.hash}>#{entry.sequence} · {entry.hash.slice(0, 16)}</code></div>
            <time className="console-muted" dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString()}</time>
          </li>
        ))}</ol>
      )}
    </section>
  );
}
