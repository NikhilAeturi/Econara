"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { scopeParams } from "@/lib/hierarchy/scope-links";
import type { MyWorkPageData } from "@/lib/core/my-work-types";
import type { HierarchyScope } from "@/lib/hierarchy/types";

export function MyWork({
  scope, rollup = false, preview = true, hideWhenEmpty = false,
}: { scope: HierarchyScope; rollup?: boolean; preview?: boolean; hideWhenEmpty?: boolean }) {
  const { activeCompanyName, workspaces, projects } = useHierarchy();
  const [page, setPage] = useState(1);
  const query = scopeParams(scope);
  query.set("rollup", String(rollup));
  const { data, loading, error, refresh } = useConsoleQuery<MyWorkPageData>(
    scope.companyId ? `/api/core/my-work?${query}&page=${page}&limit=${preview ? 6 : 20}` : undefined, 12_000,
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  if (hideWhenEmpty && !error && !data?.total) return null;

  return <section className="console-panel console-stack" aria-label={preview ? "My work" : "Your action queue"}>
    <div className="console-row">
      {preview && <h2>My work</h2>}
      <div className="console-actions">
        {data && <span className="console-muted">{data.total} {data.total === 1 ? "item" : "items"}</span>}
        <button type="button" className="console-button console-button-secondary" onClick={() => void refresh()} aria-label="Refresh my work">
          <RefreshCw size={15} aria-hidden />
        </button>
      </div>
    </div>
    {loading && <p role="status">Loading your work…</p>}
    {error && <p role="alert">{error}</p>}
    {data?.total === 0 && <p className="console-muted">Nothing needs your action in this view.</p>}
    {data && data.items.length > 0 && <ul className="console-list console-operations">
      {data.items.map((item) => {
        const workspace = workspaces.find(({ id }) => id === item.scope.workspaceId);
        const project = projects.find(({ id }) => id === item.scope.projectId);
        const where = [workspace?.name, project?.name].filter(Boolean).join(" / ") || activeCompanyName;
        return <li key={item.id} className="console-row">
          <div className="min-w-0">
            <h3 className="console-wrap">{item.title}</h3>
            <p className="console-muted console-wrap">{where}{item.dueAt && <>
              {" · Due "}<time dateTime={item.dueAt}>{new Date(item.dueAt).toLocaleString()}</time>
            </>}</p>
            {item.detail && <p className="console-muted break-words line-clamp-2">{item.detail}</p>}
          </div>
          <Link className="console-button console-button-secondary" href={item.href}>
            {item.action} <ArrowUpRight size={15} aria-hidden />
          </Link>
        </li>;
      })}
    </ul>}
    {preview && data && data.total > data.items.length && <div>
      <Link href={`/my-work?${query}`}>Show all {data.total} items</Link>
    </div>}
    {!preview && data && pages > 1 && <div className="console-row" aria-label="My work pagination">
      <button type="button" className="console-button console-button-secondary" disabled={data.page === 1} onClick={() => setPage(data.page - 1)}>Previous</button>
      <span>Page {data.page} of {pages}</span>
      <button type="button" className="console-button console-button-secondary" disabled={data.page >= pages} onClick={() => setPage(data.page + 1)}>Next</button>
    </div>}
  </section>;
}
