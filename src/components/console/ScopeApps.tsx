"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppWindow, ArrowLeft, Plus } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { scopeParams } from "./ResourceGovernance";
import type { AppCatalog, AppInstallation, AppRelease } from "./app-console-types";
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
} from "./app-platform-ui";

export function ScopeApps({ scope, focusId }: { scope: HierarchyScope; focusId?: string }) {
  const { activeCompanyName, workspaces, projects } = useHierarchy();
  const pathname = usePathname();
  const query = useSearchParams();
  const router = useRouter();
  const endpoint = `/api/core/apps?${scopeParams(scope)}`;
  const { data, error, loading, refresh } = useConsoleQuery<AppCatalog>(endpoint, 15_000);
  const [search, setSearch] = useState("");
  const [publisher, setPublisher] = useState(false);
  const [editor, setEditor] = useState<GrantEditor>();
  const [confirm, setConfirm] = useState<{ action: AppChange; installation: AppInstallation; name: string }>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const scopeName = [activeCompanyName, workspaces.find(({ id }) => id === scope.workspaceId)?.name,
    projects.find(({ id }) => id === scope.projectId)?.name].filter(Boolean).join(" / ") || scope.level;
  const installed = data?.installations.filter(({ status }) => status !== "uninstalled") ?? [];
  const releases = new Map(data?.releases.map((release) => [release.id, release]));
  const focus = focusId ?? query.get("app");
  const chosen = focus ? installed.find(({ id }) => id === focus) : undefined;
  const chosenRelease = chosen ? releases.get(chosen.releaseId) : undefined;
  const recordContext = query.has("action") || query.has("file") || query.has("version");
  const recordSelection = selectRecordAction(chosen, chosenRelease, {
    actionId: query.get("action"),
    fileId: query.get("file"),
    version: Number(query.get("version")),
  });
  const term = search.trim().toLowerCase();
  const matches = ({ manifest }: AppRelease) => !term || [manifest.name, manifest.publisherId, manifest.description].some((value) => value.toLowerCase().includes(term));
  const installedApps = new Set(installed.flatMap(({ releaseId }) => {
    const release = releases.get(releaseId);
    return release ? [`${release.manifest.publisherId}/${release.manifest.appId}`] : [];
  }));
  const available = data?.releases.filter((release) => release.available && matches(release) &&
    !installedApps.has(`${release.manifest.publisherId}/${release.manifest.appId}`)) ?? [];
  const visibleInstalled = installed.filter(({ releaseId }) => {
    const release = releases.get(releaseId);
    return release ? matches(release) : !term;
  });

  function open(id?: string) {
    const current = new URLSearchParams(query);
    for (const name of ["action", "file", "version"]) current.delete(name);
    if (id) current.set("app", id);
    else {
      current.delete("app");
      if (scope.level === "project" && current.has("channel") && current.get("channel") !== "apps") current.set("channel", "apps");
    }
    router.replace(current.size ? `${pathname}?${current}` : pathname, { scroll: false });
  }

  function startDialog(update: () => void) {
    setFailure("");
    setNotice("");
    update();
  }

  async function change(body: object, success: string) {
    if (busy) return false;
    setBusy(true);
    setFailure("");
    try {
      await sendAppChange(endpoint, body);
      await refresh();
      setNotice(success);
      return true;
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to complete the app request.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return <section className="console-stack" aria-label="Scoped apps">
    <header className="console-row">
      {chosen && chosenRelease ? <button className="console-button console-button-secondary" type="button" onClick={() => open()}><ArrowLeft size={16} aria-hidden /> All apps</button>
        : <div><h2>Apps</h2><p className="console-muted">{scopeName}</p></div>}
      {data?.canPublish && !chosen && <button className="console-button" type="button" onClick={() => startDialog(() => setPublisher(true))}><Plus size={16} aria-hidden /> Publish release</button>}
    </header>
    {error && <p role="alert">{error}</p>}
    {failure && !editor && !publisher && !confirm && <p role="alert">{failure}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status">Loading apps…</p>}
    {data && chosen && chosenRelease ? <>
      {recordContext && !recordSelection && <p role="status">The selected file action is unavailable.</p>}
      <AppWorkspace key={JSON.stringify([chosen.id, chosen.revision, recordSelection])} endpoint={endpoint}
        installation={chosen} release={chosenRelease} scope={scope} recordSelection={recordSelection} />
    </> : data && <>
      {focus && <p className="console-panel">This app is unavailable in the selected scope.</p>}
      {(installed.length > 0 || data.releases.some(({ available }) => available)) &&
        <label className="console-label">Find apps<input className="form-input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>}
      {visibleInstalled.length > 0 && <section className="console-stack"><h3>Installed</h3><div className="console-grid">
        {visibleInstalled.map((installation) => {
          const release = releases.get(installation.releaseId);
          const name = release?.manifest.name ?? "Unavailable release";
          const status = installation.status === "suspended" ? "Suspended" : release?.available ? "Installed" : "Unavailable";
          return <article key={installation.id} className="console-panel console-stack">
            <div className="console-row"><h4>{name}</h4><span className="console-muted">{status}</span></div>
            {release && <ReleaseDescription release={release} />}
            <div className="console-actions">
              {release && installation.status === "active" && (installation.canLaunch || installation.actions.length > 0) &&
                <button className="console-button" type="button" onClick={() => open(installation.id)}>Open app</button>}
              {release && data.canManage && <button className="console-button console-button-secondary" type="button"
                onClick={() => startDialog(() => setEditor({ release, installation }))}>Configure</button>}
              {data.canManage && (installation.status === "active" ? ["suspend", "uninstall"] as const : ["resume", "uninstall"] as const).map((action) =>
                <button className="console-button console-button-secondary" type="button" key={action} onClick={() => startDialog(() => setConfirm({ action, installation, name }))}>{appChanges[action].title}</button>)}
            </div>
          </article>;
        })}
      </div></section>}
      {available.length > 0 && <section className="console-stack"><h3>Available releases</h3><div className="console-grid">
        {available.map((release) => <article className="console-panel console-stack" key={release.id}>
          <h4>{release.manifest.name}</h4><ReleaseDescription release={release} />
          {data.canManage && <div><button className="console-button" type="button" onClick={() => startDialog(() => setEditor({ release }))}>Review permissions</button></div>}
        </article>)}
      </div></section>}
      {!visibleInstalled.length && !available.length && <div className="console-panel console-stack"><AppWindow size={23} aria-hidden /><p>{term ? "No apps match your search." : "No apps are available in this scope."}</p></div>}
    </>}
    {publisher && <PublishReleaseModal busy={busy} failure={failure} close={() => setPublisher(false)} publish={async (manifest, embeddedOrigin) => {
      if (await change({ action: "publish", manifest, embeddedOrigin }, "App release published.")) setPublisher(false);
    }} />}
    {editor && <InstallationEditor editor={editor} scopeName={scopeName} busy={busy} failure={failure}
      close={() => { if (!busy) setEditor(undefined); }} save={async (body) => {
        if (await change(body, editor.installation ? "App configuration updated." : "App installed.")) setEditor(undefined);
      }} />}
    {confirm && <ConfirmAppModal confirm={confirm} scopeName={scopeName} busy={busy} failure={failure}
      close={() => setConfirm(undefined)} apply={async () => {
        if (await change({ action: confirm.action, installationId: confirm.installation.id, expectedRevision: confirm.installation.revision }, appChanges[confirm.action].success)) {
          setConfirm(undefined);
        }
      }} />}
  </section>;
}
