"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { scopeParams } from "@/lib/hierarchy/scope-links";
import type { MyWorkKind, MyWorkPageData } from "@/lib/core/my-work-types";
import type { HierarchyScope } from "@/lib/hierarchy/types";

const kindMeta: Record<MyWorkKind, { label: string; dot: string; tag: string }> = {
  approval: { label: "Review", dot: "ui-dot-amber", tag: "ui-tag-amber" },
  recovery: { label: "Recovery", dot: "ui-dot-red", tag: "ui-tag-red" },
  handoff: { label: "Handoff", dot: "ui-dot-accent", tag: "ui-tag-accent" },
  commitment: { label: "Commitment", dot: "ui-dot-amber", tag: "ui-tag-amber" },
  reservation: { label: "Reservation", dot: "ui-dot-green", tag: "ui-tag-green" },
};

export function MyWork({
  scope, rollup = false, preview = true, hideWhenEmpty = false,
}: { scope: HierarchyScope; rollup?: boolean; preview?: boolean; hideWhenEmpty?: boolean }) {
  const { activeCompanyName, workspaces, projects } = useHierarchy();
  const [page, setPage] = useState(1);
  const [filterKind, setFilterKind] = useState<MyWorkKind | "all">("all");
  const query = scopeParams(scope);
  query.set("rollup", String(rollup));
  const { data, loading, error, refresh } = useConsoleQuery<MyWorkPageData>(
    scope.companyId ? `/api/core/my-work?${query}&page=${page}&limit=${preview ? 6 : 20}` : undefined, 12_000,
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  if (hideWhenEmpty && !error && !data?.total) return null;

  const visibleItems = data?.items.filter((item) => filterKind === "all" || item.kind === filterKind) ?? [];
  const availableKinds = data ? (Object.keys(kindMeta) as MyWorkKind[]).filter((k) => data.items.some((i) => i.kind === k)) : [];

  return (
    <section className="ui-section" aria-label={preview ? "My work" : "Your action queue"}>
      <div className="ui-section-head">
        <div className="ui-header-actions">
          {preview ? <h2>My work</h2> : <span className="ui-meta-count">{data ? `${data.total} ${data.total === 1 ? "item" : "items"}` : ""}</span>}
          {preview && data && <span className="ui-meta-count">{data.total}</span>}
        </div>
        <div className="ui-header-actions">
          {!preview && availableKinds.length > 1 && (
            <div className="ui-pill-row" role="group" aria-label="Filter by type">
              <button type="button" className="ui-pill-filter" aria-pressed={filterKind === "all"} onClick={() => setFilterKind("all")}>
                All
              </button>
              {availableKinds.map((kind) => (
                <button key={kind} type="button" className="ui-pill-filter" aria-pressed={filterKind === kind} onClick={() => setFilterKind(kind)}>
                  {kindMeta[kind].label}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="ui-icon-btn" onClick={() => void refresh()} aria-label="Refresh my work" title="Refresh">
            <RefreshCw size={14} aria-hidden />
          </button>
        </div>
      </div>

      {loading && <p className="console-muted" role="status">Loading your work…</p>}
      {error && <p role="alert">{error}</p>}

      {data && (
        <div className="ui-surface">
          {data.total === 0 ? (
            <p className="ui-empty">Nothing needs your action in this view.</p>
          ) : visibleItems.length === 0 ? (
            <p className="ui-empty">No matching items on this page.</p>
          ) : (
            <ul className="ui-list">
              {visibleItems.map((item) => {
                const workspace = workspaces.find(({ id }) => id === item.scope.workspaceId);
                const project = projects.find(({ id }) => id === item.scope.projectId);
                const where = [workspace?.name, project?.name].filter(Boolean).join(" / ") || activeCompanyName;
                const meta = kindMeta[item.kind];
                return (
                  <li key={item.id} className="ui-list-row">
                    <div className="ui-row-main">
                      <div className="ui-row-title-line">
                        <span className={`ui-dot ${meta.dot}`} aria-hidden />
                        <h3 className="console-wrap">{item.title}</h3>
                        <span className={`ui-tag ${meta.tag}`}>{meta.label}</span>
                      </div>
                      <p className="ui-row-meta console-wrap">
                        {where}
                        {item.dueAt && <> · Due <time dateTime={item.dueAt}>{new Date(item.dueAt).toLocaleString()}</time></>}
                      </p>
                      {item.detail && <p className="ui-row-detail break-words line-clamp-2">{item.detail}</p>}
                    </div>
                    <Link className="ui-btn-sm" href={item.href}>
                      <span>{item.action}</span>
                      <ArrowUpRight size={14} aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {preview && data && data.total > data.items.length && (
        <div>
          <Link className="ui-meta-count" href={`/my-work?${query}`}>Show all {data.total} items →</Link>
        </div>
      )}
      {!preview && data && pages > 1 && (
        <div className="console-row" aria-label="My work pagination">
          <button type="button" className="ui-btn-sm" disabled={data.page === 1} onClick={() => setPage(data.page - 1)}>Previous</button>
          <span className="ui-meta-count">Page {data.page} of {pages}</span>
          <button type="button" className="ui-btn-sm" disabled={data.page >= pages} onClick={() => setPage(data.page + 1)}>Next</button>
        </div>
      )}
    </section>
  );
}
