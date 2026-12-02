"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AppWindow,
  ArrowLeft,
  ArrowRight,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Store,
  X,
} from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { buildStatePath } from "@/lib/hierarchy/state-paths";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { scopeParams } from "@/components/console/ResourceGovernance";
import type { AppCatalog, AppInstallation, AppRelease } from "@/components/console/app-console-types";
import type { FileVersionSelection } from "@/components/console/FileVersionAppAction";
import {
  AppWorkspace,
  ConfirmAppModal,
  InstallationEditor,
  PublishReleaseModal,
  ReleaseDescription,
  appChanges,
  selectRecordAction,
  sendAppChange,
  type AppChange,
  type GrantEditor,
} from "@/components/console/app-platform-ui";

interface ScopeChoice {
  id: string;
  label: string;
  scope: HierarchyScope;
}

interface AppTab {
  tabId: string;
  installationId: string;
  title: string;
  publisherId: string;
  scope: HierarchyScope;
  scopeLabel: string;
  recordContext?: boolean;
  recordSelection?: { actionId: string; fileId: string; version: number };
}

type StoreFilter = "all" | "installed" | "available";

const STORE_TAB_ID = "store";

function tabKey(scope: HierarchyScope, installationId: string) {
  return `${buildStatePath(scope)}::${installationId}`;
}

function capabilityTags(release: AppRelease): string[] {
  const tags: string[] = [];
  if (release.manifest.interfaces?.embedded) tags.push("Embedded");
  if (release.manifest.interfaces?.web) tags.push("Web");
  if (release.manifest.interfaces?.native) tags.push("Native");
  if (Object.keys(release.manifest.actions).length > 0) tags.push("Actions");
  return tags;
}

export function ApplicationsWorkbench() {
  const { activeCompanyId, activeCompanyName, permissions, workspaces, projects, loading: hierarchyLoading, error: hierarchyError } = useHierarchy();
  const query = useSearchParams();

  const choices = useMemo<ScopeChoice[]>(() => {
    if (!activeCompanyId) return [];
    const list: ScopeChoice[] = [];
    if (permissions.administer || permissions.viewCompany) {
      list.push({
        id: "company",
        label: activeCompanyName || "Company",
        scope: { level: "company", companyId: activeCompanyId },
      });
    }
    for (const workspace of workspaces) {
      list.push({
        id: workspace.id,
        label: workspace.name,
        scope: { level: "workspace", companyId: activeCompanyId, workspaceId: workspace.id },
      });
    }
    for (const project of projects) {
      const wsName = workspaces.find(({ id }) => id === project.workspaceId)?.name ?? "Workspace";
      list.push({
        id: project.id,
        label: `${wsName} / ${project.name}`,
        scope: { level: "project", companyId: activeCompanyId, workspaceId: project.workspaceId, projectId: project.id },
      });
    }
    return list;
  }, [activeCompanyId, activeCompanyName, permissions.administer, permissions.viewCompany, workspaces, projects]);

  const queryWorkspaceId = query.get("workspaceId");
  const queryProjectId = query.get("projectId");
  const queryAppId = query.get("app");

  const [selectedScopeId, setSelectedScopeId] = useState<string>("");
  const chosenScope = useMemo(() => {
    if (selectedScopeId) {
      const explicit = choices.find(({ id }) => id === selectedScopeId);
      if (explicit) return explicit;
    }
    if (queryWorkspaceId || queryProjectId) {
      const matched = choices.find(({ scope }) =>
        scope.workspaceId === (queryWorkspaceId ?? undefined) && (scope.projectId ?? null) === queryProjectId);
      if (matched) return matched;
    }
    return choices[0];
  }, [choices, queryProjectId, queryWorkspaceId, selectedScopeId]);

  const storeEndpoint = chosenScope ? `/api/core/apps?${scopeParams(chosenScope.scope)}` : undefined;
  const { data, error, loading, refresh } = useConsoleQuery<AppCatalog>(storeEndpoint, 15_000);

  const [tabs, setTabs] = useState<AppTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>(STORE_TAB_ID);
  const [history, setHistory] = useState<string[]>([STORE_TAB_ID]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StoreFilter>("all");
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  const [publisher, setPublisher] = useState(false);
  const [editor, setEditor] = useState<GrantEditor>();
  const [editorScope, setEditorScope] = useState<{ scope: HierarchyScope; label: string }>();
  const [confirm, setConfirm] = useState<{ action: AppChange; installation: AppInstallation; name: string; scope: HierarchyScope; label: string }>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const handledDeepLinkRef = useRef<string>("");

  // Reset tabs when company changes so cross-company state never leaks.
  useEffect(() => {
    setTabs([]);
    setActiveTabId(STORE_TAB_ID);
    setHistory([STORE_TAB_ID]);
    setHistoryIndex(0);
    setSelectedScopeId("");
    handledDeepLinkRef.current = "";
  }, [activeCompanyId]);

  // Close overflow menu on outside click or Escape.
  useEffect(() => {
    if (!moreOpen) return;
    function onPointerDown(event: MouseEvent) {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) setMoreOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMoreOpen(false);
    }
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [moreOpen]);

  function activateTab(nextId: string) {
    setActiveTabId(nextId);
    setHistory((prev) => {
      const sliced = prev.slice(0, historyIndex + 1);
      if (sliced[sliced.length - 1] === nextId) return sliced;
      const updated = [...sliced, nextId];
      setHistoryIndex(updated.length - 1);
      return updated;
    });
  }

  function openAppTab(
    installation: AppInstallation,
    release: AppRelease | undefined,
    scope: HierarchyScope,
    scopeLabel: string,
    extra?: { recordContext?: boolean; recordSelection?: FileVersionSelection & { actionId: string } },
  ) {
    const id = tabKey(scope, installation.id);
    const title = release?.manifest.name ?? "Application";
    const publisherId = release?.manifest.publisherId ?? "";
    setTabs((prev) => {
      const exists = prev.find((tab) => tab.tabId === id);
      if (exists) {
        return prev.map((tab) =>
          tab.tabId === id
            ? { ...tab, title, publisherId, ...(extra ? { recordContext: extra.recordContext, recordSelection: extra.recordSelection } : {}) }
            : tab,
        );
      }
      return [...prev, { tabId: id, installationId: installation.id, title, publisherId, scope, scopeLabel, ...extra }];
    });
    activateTab(id);
  }

  function closeTab(tabId: string) {
    if (tabId === STORE_TAB_ID) return;
    setTabs((prev) => {
      const index = prev.findIndex((tab) => tab.tabId === tabId);
      if (index === -1) return prev;
      const nextTabs = prev.filter((tab) => tab.tabId !== tabId);
      if (activeTabId === tabId) {
        const fallback = nextTabs[index] ?? nextTabs[index - 1];
        activateTab(fallback ? fallback.tabId : STORE_TAB_ID);
      }
      return nextTabs;
    });
  }

  function closeOtherTabs() {
    setMoreOpen(false);
    if (activeTabId === STORE_TAB_ID) {
      setTabs([]);
      return;
    }
    setTabs((prev) => prev.filter((tab) => tab.tabId === activeTabId));
  }

  function closeAllTabs() {
    setMoreOpen(false);
    setTabs([]);
    activateTab(STORE_TAB_ID);
  }

  const validTabIds = useMemo(() => new Set([STORE_TAB_ID, ...tabs.map((tab) => tab.tabId)]), [tabs]);

  function stepHistory(direction: -1 | 1) {
    let cursor = historyIndex + direction;
    while (cursor >= 0 && cursor < history.length) {
      const candidate = history[cursor];
      if (validTabIds.has(candidate)) {
        setHistoryIndex(cursor);
        setActiveTabId(candidate);
        return;
      }
      cursor += direction;
    }
  }

  const canGoBack = useMemo(() => {
    for (let i = historyIndex - 1; i >= 0; i--) {
      if (validTabIds.has(history[i])) return true;
    }
    return false;
  }, [history, historyIndex, validTabIds]);

  const canGoForward = useMemo(() => {
    for (let i = historyIndex + 1; i < history.length; i++) {
      if (validTabIds.has(history[i])) return true;
    }
    return false;
  }, [history, historyIndex, validTabIds]);

  // Open deep-linked ?app=... installation once its catalog loads.
  useEffect(() => {
    if (!queryAppId || !chosenScope || !data) return;
    const signature = query.toString();
    if (handledDeepLinkRef.current === signature) return;
    const installation = data.installations.find(({ id, status }) => id === queryAppId && status !== "uninstalled");
    if (!installation) return;
    const release = data.releases.find(({ id }) => id === installation.releaseId);
    const recordContext = query.has("action") || query.has("file") || query.has("version");
    const recordSelection = selectRecordAction(installation, release, {
      actionId: query.get("action"),
      fileId: query.get("file"),
      version: Number(query.get("version")),
    });
    handledDeepLinkRef.current = signature;
    openAppTab(installation, release, chosenScope.scope, chosenScope.label, { recordContext, recordSelection });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryAppId, chosenScope, data, query]);

  const installed = data?.installations.filter(({ status }) => status !== "uninstalled") ?? [];
  const releases = useMemo(() => new Map(data?.releases.map((release) => [release.id, release])), [data?.releases]);
  const term = search.trim().toLowerCase();
  const matches = ({ manifest }: AppRelease) =>
    !term || [manifest.name, manifest.publisherId, manifest.description].some((value) => value.toLowerCase().includes(term));

  const installedApps = new Set(installed.flatMap(({ releaseId }) => {
    const release = releases.get(releaseId);
    return release ? [`${release.manifest.publisherId}/${release.manifest.appId}`] : [];
  }));
  const available = data?.releases.filter((release) =>
    release.available && matches(release) && !installedApps.has(`${release.manifest.publisherId}/${release.manifest.appId}`)) ?? [];
  const visibleInstalled = installed.filter(({ releaseId }) => {
    const release = releases.get(releaseId);
    return release ? matches(release) : !term;
  });

  const showInstalled = filter === "all" || filter === "installed";
  const showAvailable = filter === "all" || filter === "available";
  const activeTab = tabs.find((tab) => tab.tabId === activeTabId);
  const canPublishCompany = Boolean(data?.canPublish && chosenScope?.scope.level === "company");

  function startDialog(update: () => void) {
    setFailure("");
    setNotice("");
    update();
  }

  async function mutate(endpoint: string, body: object, success: string) {
    if (busy) return undefined;
    setBusy(true);
    setFailure("");
    try {
      const result = await sendAppChange(endpoint, body);
      await refresh();
      setNotice(success);
      return result;
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Unable to complete the app request.");
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="apps-workbench">
      {/* ── VS Code-style Tab Strip ── */}
      <div className="apps-tabbar">
        <div className="apps-tab-strip" role="tablist" aria-label="Application tabs">
          <div
            role="tab"
            tabIndex={0}
            aria-selected={activeTabId === STORE_TAB_ID}
            className={activeTabId === STORE_TAB_ID ? "apps-tab active" : "apps-tab"}
            onClick={() => activateTab(STORE_TAB_ID)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                activateTab(STORE_TAB_ID);
              }
            }}
          >
            <Store size={14} className="apps-tab-icon apps-tab-icon-store" aria-hidden />
            <span className="apps-tab-label">App Store</span>
          </div>

          {tabs.map((tab) => {
            const isActive = activeTabId === tab.tabId;
            return (
              <div
                key={tab.tabId}
                role="tab"
                tabIndex={0}
                aria-selected={isActive}
                title={`${tab.title}${tab.scopeLabel ? ` · ${tab.scopeLabel}` : ""}`}
                className={isActive ? "apps-tab active" : "apps-tab"}
                onClick={() => activateTab(tab.tabId)}
                onAuxClick={(event) => {
                  if (event.button === 1) {
                    event.preventDefault();
                    closeTab(tab.tabId);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    activateTab(tab.tabId);
                  }
                }}
              >
                <AppWindow size={14} className="apps-tab-icon" aria-hidden />
                <span className="apps-tab-label">{tab.title}</span>
                <button
                  type="button"
                  className="apps-tab-close"
                  aria-label={`Close ${tab.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    closeTab(tab.tabId);
                  }}
                >
                  <X size={13} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>

        {/* ── Right Tab Bar Actions (History + Utilities) ── */}
        <div className="apps-tabbar-actions">
          {canPublishCompany && (
            <button
              type="button"
              className="apps-tabbar-btn"
              title="Publish release"
              aria-label="Publish release"
              onClick={() => startDialog(() => setPublisher(true))}
            >
              <Plus size={15} aria-hidden />
            </button>
          )}
          <button
            type="button"
            className="apps-tabbar-btn"
            title="Refresh catalog"
            aria-label="Refresh catalog"
            onClick={() => void refresh()}
          >
            <RefreshCw size={14} aria-hidden />
          </button>
          <button
            type="button"
            className="apps-tabbar-btn"
            title="Go Back"
            aria-label="Previous tab"
            disabled={!canGoBack}
            onClick={() => stepHistory(-1)}
          >
            <ArrowLeft size={15} aria-hidden />
          </button>
          <button
            type="button"
            className="apps-tabbar-btn"
            title="Go Forward"
            aria-label="Next tab"
            disabled={!canGoForward}
            onClick={() => stepHistory(1)}
          >
            <ArrowRight size={15} aria-hidden />
          </button>
          <div className="apps-tabbar-more" ref={moreRef}>
            <button
              type="button"
              className="apps-tabbar-btn"
              title="More Actions"
              aria-label="More tab actions"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((prev) => !prev)}
            >
              <MoreHorizontal size={15} aria-hidden />
            </button>
            {moreOpen && (
              <div className="apps-tabbar-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="apps-tabbar-menu-item"
                  disabled={tabs.length === 0}
                  onClick={closeOtherTabs}
                >
                  Close other app tabs
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="apps-tabbar-menu-item"
                  disabled={tabs.length === 0}
                  onClick={closeAllTabs}
                >
                  Close all app tabs
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Active Tab Content Pane ── */}
      <div className="apps-pane">
        {activeTab ? (
          <AppTabPane
            key={activeTab.tabId}
            tab={activeTab}
            onConfigure={(release, installation) =>
              startDialog(() => {
                setEditorScope({ scope: activeTab.scope, label: activeTab.scopeLabel });
                setEditor({ release, installation });
              })
            }
            onConfirmChange={(action, installation, name) =>
              startDialog(() =>
                setConfirm({ action, installation, name, scope: activeTab.scope, label: activeTab.scopeLabel }))
            }
            onCloseTab={() => closeTab(activeTab.tabId)}
          />
        ) : (
          <div className="apps-store" role="tabpanel" aria-label="App Store">
            <header className="apps-store-header">
              <div className="apps-store-title-block">
                <h1>App Store</h1>
                <p className="console-muted">Browse, install, and launch scoped applications as tabs.</p>
              </div>
              <div className="apps-store-controls">
                {choices.length > 0 && (
                  <label className="apps-store-scope">
                    <span className="console-muted">Scope</span>
                    <select
                      className="form-input"
                      aria-label="App scope"
                      value={chosenScope?.id ?? ""}
                      onChange={(event) => setSelectedScopeId(event.target.value)}
                    >
                      {choices.map(({ id, label }) => (
                        <option key={id} value={id}>{label}</option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="apps-store-search-wrap">
                  <Search size={14} className="apps-store-search-icon" aria-hidden />
                  <input
                    className="form-input apps-store-search"
                    type="search"
                    placeholder="Search apps…"
                    aria-label="Search apps"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </div>
                {canPublishCompany && (
                  <button
                    type="button"
                    className="console-button"
                    onClick={() => startDialog(() => setPublisher(true))}
                  >
                    <Plus size={15} aria-hidden /> Publish release
                  </button>
                )}
              </div>
            </header>

            <div className="apps-store-filters" role="group" aria-label="Filter applications">
              {(["all", "installed", "available"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  className={filter === key ? "apps-filter-pill active" : "apps-filter-pill"}
                  onClick={() => setFilter(key)}
                >
                  {key === "all" ? "All" : key === "installed" ? `Installed (${visibleInstalled.length})` : `Available (${available.length})`}
                </button>
              ))}
            </div>

            {(hierarchyError || error) && <p role="alert">{hierarchyError || error}</p>}
            {failure && !editor && !publisher && !confirm && <p role="alert">{failure}</p>}
            {notice && <p role="status">{notice}</p>}
            {(hierarchyLoading || loading) && <p role="status">Loading apps…</p>}

            {!hierarchyLoading && !hierarchyError && !chosenScope && (
              <div className="apps-empty console-panel">
                <Store size={24} aria-hidden />
                <p>No authorized scope is available for applications.</p>
              </div>
            )}

            {data && chosenScope && (
              <>
                {showInstalled && visibleInstalled.length > 0 && (
                  <section className="console-stack" aria-label="Installed apps">
                    <h2 className="apps-section-heading">Installed in {chosenScope.label}</h2>
                    <div className="apps-store-grid">
                      {visibleInstalled.map((installation) => {
                        const release = releases.get(installation.releaseId);
                        const name = release?.manifest.name ?? "Unavailable release";
                        const status = installation.status === "suspended" ? "Suspended" : release?.available ? "Active" : "Unavailable";
                        const isOpen = tabs.some((tab) => tab.tabId === tabKey(chosenScope.scope, installation.id));
                        return (
                          <article key={installation.id} className="apps-card">
                            <div className="apps-card-top">
                              <div className="apps-card-icon"><AppWindow size={18} aria-hidden /></div>
                              <div className="apps-card-meta">
                                <div className="apps-card-title-row">
                                  <h3>{name}</h3>
                                  <span className="console-status" data-state={status === "Active" ? "reserved" : status === "Suspended" ? "requested" : undefined}>
                                    {status}
                                  </span>
                                </div>
                                {release && <p className="console-muted apps-card-sub">{release.manifest.publisherId} · v{release.manifest.version}</p>}
                              </div>
                            </div>
                            {release && <p className="apps-card-desc">{release.manifest.description}</p>}
                            {release && (
                              <div className="apps-card-tags">
                                {capabilityTags(release).map((tag) => (
                                  <span key={tag} className="console-pill">{tag}</span>
                                ))}
                              </div>
                            )}
                            <div className="apps-card-actions">
                              {release && installation.status === "active" && (installation.canLaunch || installation.actions.length > 0) && (
                                <button
                                  type="button"
                                  className="console-button"
                                  onClick={() => openAppTab(installation, release, chosenScope.scope, chosenScope.label)}
                                >
                                  {isOpen ? "Switch to tab" : "Open"}
                                </button>
                              )}
                              {release && data.canManage && (
                                <button
                                  type="button"
                                  className="console-button console-button-secondary"
                                  onClick={() =>
                                    startDialog(() => {
                                      setEditorScope({ scope: chosenScope.scope, label: chosenScope.label });
                                      setEditor({ release, installation });
                                    })
                                  }
                                >
                                  Configure
                                </button>
                              )}
                              {data.canManage && (installation.status === "active" ? (["suspend", "uninstall"] as const) : (["resume", "uninstall"] as const)).map((action) => (
                                <button
                                  key={action}
                                  type="button"
                                  className="console-button console-button-secondary"
                                  onClick={() =>
                                    startDialog(() =>
                                      setConfirm({ action, installation, name, scope: chosenScope.scope, label: chosenScope.label }))
                                  }
                                >
                                  {appChanges[action].title}
                                </button>
                              ))}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                )}

                {showAvailable && available.length > 0 && (
                  <section className="console-stack" aria-label="Available releases">
                    <h2 className="apps-section-heading">Available in Store</h2>
                    <div className="apps-store-grid">
                      {available.map((release) => (
                        <article key={release.id} className="apps-card">
                          <div className="apps-card-top">
                            <div className="apps-card-icon"><AppWindow size={18} aria-hidden /></div>
                            <div className="apps-card-meta">
                              <div className="apps-card-title-row">
                                <h3>{release.manifest.name}</h3>
                                <span className="console-pill">v{release.manifest.version}</span>
                              </div>
                              <p className="console-muted apps-card-sub">{release.manifest.publisherId}</p>
                            </div>
                          </div>
                          <p className="apps-card-desc">{release.manifest.description}</p>
                          <div className="apps-card-tags">
                            {capabilityTags(release).map((tag) => (
                              <span key={tag} className="console-pill">{tag}</span>
                            ))}
                          </div>
                          {data.canManage && (
                            <div className="apps-card-actions">
                              <button
                                type="button"
                                className="console-button"
                                onClick={() =>
                                  startDialog(() => {
                                    setEditorScope({ scope: chosenScope.scope, label: chosenScope.label });
                                    setEditor({ release });
                                  })
                                }
                              >
                                Install
                              </button>
                            </div>
                          )}
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {((showInstalled ? visibleInstalled.length : 0) + (showAvailable ? available.length : 0)) === 0 && (
                  <div className="apps-empty console-panel">
                    <Store size={24} aria-hidden />
                    <p>{term ? "No apps match your search." : "No apps are available in this scope."}</p>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* ── Modals ── */}
      {publisher && storeEndpoint && (
        <PublishReleaseModal
          busy={busy}
          failure={failure}
          close={() => setPublisher(false)}
          publish={async (manifest, embeddedOrigin) => {
            if (await mutate(storeEndpoint, { action: "publish", manifest, embeddedOrigin }, "App release published.")) {
              setPublisher(false);
            }
          }}
        />
      )}

      {editor && editorScope && (
        <InstallationEditor
          editor={editor}
          scopeName={editorScope.label}
          busy={busy}
          failure={failure}
          close={() => { if (!busy) setEditor(undefined); }}
          save={async (body) => {
            const endpoint = `/api/core/apps?${scopeParams(editorScope.scope)}`;
            const result = await mutate(
              endpoint,
              body,
              editor.installation ? "App configuration updated." : "App installed.",
            ) as { installation?: AppInstallation } | undefined;
            if (result) {
              if (!editor.installation && result.installation) {
                openAppTab(result.installation, editor.release, editorScope.scope, editorScope.label);
              }
              setEditor(undefined);
            }
          }}
        />
      )}

      {confirm && (
        <ConfirmAppModal
          confirm={confirm}
          scopeName={confirm.label}
          busy={busy}
          failure={failure}
          close={() => setConfirm(undefined)}
          apply={async () => {
            const endpoint = `/api/core/apps?${scopeParams(confirm.scope)}`;
            const ok = await mutate(
              endpoint,
              { action: confirm.action, installationId: confirm.installation.id, expectedRevision: confirm.installation.revision },
              appChanges[confirm.action].success,
            );
            if (ok) {
              if (confirm.action === "uninstall") {
                closeTab(tabKey(confirm.scope, confirm.installation.id));
              }
              setConfirm(undefined);
            }
          }}
        />
      )}
    </div>
  );
}

function AppTabPane({
  tab,
  onConfigure,
  onConfirmChange,
  onCloseTab,
}: {
  tab: AppTab;
  onConfigure: (release: AppRelease, installation: AppInstallation) => void;
  onConfirmChange: (action: AppChange, installation: AppInstallation, name: string) => void;
  onCloseTab: () => void;
}) {
  const endpoint = `/api/core/apps?${scopeParams(tab.scope)}`;
  const { data, error, loading } = useConsoleQuery<AppCatalog>(endpoint, 15_000);
  const installation = data?.installations.find(({ id, status }) => id === tab.installationId && status !== "uninstalled");
  const release = installation ? data?.releases.find(({ id }) => id === installation.releaseId) : undefined;

  return (
    <div className="apps-tab-pane" role="tabpanel" aria-label={tab.title}>
      {error && <p role="alert">{error}</p>}
      {loading && !data && <p role="status">Loading {tab.title}…</p>}
      {data && (!installation || !release) && (
        <div className="apps-empty console-panel">
          <AppWindow size={24} aria-hidden />
          <p>This app is no longer available in {tab.scopeLabel}.</p>
          <button type="button" className="console-button console-button-secondary" onClick={onCloseTab}>
            Close tab
          </button>
        </div>
      )}
      {data && installation && release && (
        <>
          {tab.recordContext && !tab.recordSelection && (
            <p role="status">The selected file action is unavailable.</p>
          )}
          <AppWorkspace
            key={JSON.stringify([installation.id, installation.revision, tab.recordSelection])}
            endpoint={endpoint}
            installation={installation}
            release={release}
            scope={tab.scope}
            recordSelection={tab.recordSelection}
            headerExtra={
              <div className="console-actions">
                <span className="console-pill">{tab.scopeLabel}</span>
                {data.canManage && (
                  <>
                    <button
                      type="button"
                      className="console-button console-button-secondary"
                      onClick={() => onConfigure(release, installation)}
                    >
                      Configure
                    </button>
                    <button
                      type="button"
                      className="console-button console-button-secondary"
                      onClick={() =>
                        onConfirmChange(
                          installation.status === "active" ? "suspend" : "resume",
                          installation,
                          release.manifest.name,
                        )
                      }
                    >
                      {appChanges[installation.status === "active" ? "suspend" : "resume"].title}
                    </button>
                  </>
                )}
              </div>
            }
          />
        </>
      )}
    </div>
  );
}
