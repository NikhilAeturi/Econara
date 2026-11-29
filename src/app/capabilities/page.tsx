"use client";

import { useState } from "react";
import Link from "next/link";
import { scopeParams } from "@/components/console/ResourceGovernance";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { HierarchyScope } from "@/lib/hierarchy/types";

type Action = {
  name: string;
  displayName: string;
  description: string;
  version: string;
  inputSchema: Record<string, unknown>;
};

export default function CapabilitiesPage() {
  const { activeCompanyId, activeCompanyName, permissions, workspaces, projects, loading, error } = useHierarchy();
  const [selection, setSelection] = useState("");
  const options: Array<{ id: string; label: string; scope: HierarchyScope }> = [
    ...(permissions.viewCompany ? [{
      id: activeCompanyId, label: activeCompanyName,
      scope: { level: "company" as const, companyId: activeCompanyId },
    }] : []),
    ...workspaces.map(({ id, name }) => ({
      id, label: name, scope: { level: "workspace" as const, companyId: activeCompanyId, workspaceId: id },
    })),
    ...projects.map(({ id, name, workspaceId }) => ({
      id, label: [workspaces.find(({ id }) => id === workspaceId)?.name, name].filter(Boolean).join(" / "),
      scope: { level: "project" as const, companyId: activeCompanyId, workspaceId, projectId: id },
    })),
  ];
  const selected = options.find(({ id }) => id === selection) ?? options[0];
  const discovery = useConsoleQuery<{ actions: Action[]; canStart: boolean }>(selected && !loading
    ? `/api/core/workflows?${scopeParams(selected.scope)}` : undefined);

  return <main className="console-page console-stack">
    <header className="console-row">
      <h1>Built-in actions</h1>
      {selected && options.length > 1 && <div className="console-fields min-w-0 max-w-full">
        <label>Scope<select className="form-input" value={selected.id} onChange={(event) => setSelection(event.target.value)}>
          {options.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
        </select></label>
      </div>}
    </header>
    {(loading || discovery.loading) && <p role="status">Loading available actions…</p>}
    {(error || discovery.error) && <p role="alert">{error || discovery.error}</p>}
    {!loading && !error && !selected && <p className="console-panel">You have no accessible scopes.</p>}
    {discovery.data && <section className="console-stack" aria-label="Action contracts">
      {discovery.data.actions.length === 0 && <p className="console-panel">No built-in actions are available in this scope.</p>}
      {discovery.data.actions.map((action) => <article className="console-panel console-stack" key={action.name}>
        <div><h2>{action.displayName}</h2><p className="console-muted"><code>{action.name}</code> · Version {action.version}</p></div>
        <p>{action.description}</p>
        <p className="console-muted">{discovery.data?.canStart ? "Your role can start this action." : "Starting this action requires request access in an active scope."}</p>
        <details className="console-disclosure">
          <summary>Input schema</summary>
          <pre className="console-wrap">{JSON.stringify(action.inputSchema, null, 2)}</pre>
        </details>
      </article>)}
    </section>}
    {selected && <Link href={`/automations?${scopeParams(selected.scope)}`}>Open workflows</Link>}
  </main>;
}
