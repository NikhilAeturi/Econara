"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { ScopeCatchUpCommand, ScopeCatchUpItem, ScopeCatchUpPage } from "@/lib/core/scope-catch-up-types";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { scopeParams } from "./ResourceGovernance";

function sourceLink(item: ScopeCatchUpItem, filesEnabled: boolean) {
  const query = scopeParams(item.scope);
  if (item.source === "operation") {
    query.set("receipt", item.sourceId);
    return { href: `/api/core/operations?${query}`, label: "Download signed receipt", download: true };
  }
  if (item.source === "workflow") {
    query.set("workflowId", item.sourceId);
    return { href: `/automations?${query}`, label: "Open workflow" };
  }
  if (item.source === "commitment") {
    query.set("commitmentId", item.sourceId);
    return { href: `/commitments?${query}`, label: "Open commitment" };
  }
  if (!filesEnabled) {
    query.set("download", item.sourceId);
    return { href: `/api/core/files?${query}`, label: "Download file", download: true };
  }
  query.set("file", item.sourceId);
  if (item.folderId) query.set("folder", item.folderId);
  if (item.scope.projectId) {
    query.set("channel", "files");
    return { href: `/projects/${encodeURIComponent(item.scope.projectId)}?${query}`, label: "Open file" };
  }
  query.set("tab", "files");
  return { href: `/workspaces/${encodeURIComponent(item.scope.workspaceId!)}?${query}`, label: "Open file" };
}

export function ScopeCatchUp({ scope }: { scope: HierarchyScope }) {
  const { projects } = useHierarchy();
  const endpoint = `/api/core/catch-up?${scopeParams(scope)}`;
  const { data, error, loading, refresh } = useConsoleQuery<ScopeCatchUpPage>(endpoint);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const initialized = useRef<string | undefined>(undefined);

  const submit = useCallback(async (command: ScopeCatchUpCommand) => {
    setBusy(true);
    setSaveError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
      });
      if (!response.ok) {
        const failure = await response.json();
        throw new Error(failure.error ?? "Could not update your catch-up.");
      }
      await refresh();
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : "Could not update your catch-up.");
    } finally {
      setBusy(false);
    }
  }, [endpoint, refresh]);

  useEffect(() => {
    if (data?.since === null && initialized.current !== endpoint) {
      initialized.current = endpoint;
      void submit({ action: "start" });
    }
  }, [data, endpoint, submit]);

  const items = data?.items ?? [];
  return <section className="console-panel console-stack" aria-label="Since your last visit">
    <div className="console-row">
      <h2>Since your last visit</h2>
      <button className="console-button console-button-secondary" type="button" disabled={busy}
        onClick={() => { setSaveError(""); void refresh(); }} aria-label="Refresh catch-up">
        <RefreshCw size={15} aria-hidden />
      </button>
    </div>
    {loading && <p role="status">Checking for changes…</p>}
    {(error || saveError) && <p role="alert">{error || saveError}</p>}
    {data?.since === null &&
      <p className="console-muted">New activity will appear here after this visit.</p>}
    {data?.since === null && saveError &&
      <button className="console-button console-button-secondary" type="button" disabled={busy}
        onClick={() => void submit({ action: "start" })}>Retry setup</button>}
    {data?.since && items.length === 0 && <p className="console-muted">You’re caught up here.</p>}
    {items.length > 0 && <ul className="console-list">
      {items.map((item) => {
        const project = projects.find(({ id }) => id === item.scope.projectId);
        const filesEnabled = !item.scope.projectId || Boolean(project?.channels.some(({ slug, enabled }) => slug === "files" && enabled));
        const source = sourceLink(item, filesEnabled);
        return <li key={item.id} className="console-stack">
          <div className="console-row">
            <strong>{item.title}</strong>
            <time className="console-muted" dateTime={item.timestamp}>{new Date(item.timestamp).toLocaleString()}</time>
          </div>
          <p className="console-wrap">{item.subject}{scope.level === "workspace" && project ? ` · ${project.name}` : ""}</p>
          <p className="console-muted console-wrap">{item.detail}</p>
          <div className="console-actions">
            {source.download ? <a href={source.href} download>{source.label}</a> : <Link href={source.href}>{source.label}</Link>}
          </div>
        </li>;
      })}
    </ul>}
    {items.length > 0 && <div className="console-row">
      {data?.hasMore && <p className="console-muted">More changes are waiting after this batch.</p>}
      <button className="console-button console-button-secondary" type="button" disabled={busy}
        onClick={() => void submit({ action: "mark_reviewed", ids: items.map(({ id }) => id) })}>
        {busy ? "Saving…" : data?.hasMore ? "Mark this batch reviewed" : "Mark caught up"}
      </button>
    </div>}
  </section>;
}
