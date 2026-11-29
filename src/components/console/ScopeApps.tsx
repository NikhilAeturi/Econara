"use client";

import { useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppWindow, ArrowLeft, ExternalLink, Plus } from "lucide-react";
import Modal from "@/components/Modal";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { fileVersionRecordActionIds } from "@/lib/apps/record-placement";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { scopeParams } from "./ResourceGovernance";
import { FileVersionAppAction, type FileVersionSelection } from "./FileVersionAppAction";
import { useAppFrame } from "./app-frame";
import type { AppCatalog, AppInstallation, AppLaunch, AppLaunchMode, AppRelease } from "./app-console-types";

type GrantEditor = { release: AppRelease; installation?: AppInstallation };
type AppChange = "suspend" | "resume" | "uninstall";
const changes = {
  suspend: { title: "Suspend app", success: "App suspended." },
  resume: { title: "Resume app", success: "App resumed." },
  uninstall: { title: "Uninstall app", success: "App uninstalled." },
} as const;

const platformNames = { windows: "Windows", macos: "macOS", linux: "Linux", ios: "iOS", android: "Android" } as const;
function launchLabel(mode: AppLaunchMode) {
  if (mode === "embedded") return "Open embedded view";
  if (mode === "web") return "Open website";
  const platform = mode.split(":")[1] as keyof typeof platformNames;
  return `${platformNames[platform]} app`;
}

async function sendAppChange<T = unknown>(endpoint: string, body: object): Promise<T> {
  const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Unable to complete the app request.");
  return result as T;
}

function checkLaunchUrl(value: string, approvedOrigins: string[]) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      url.hostname === window.location.hostname || !approvedOrigins.includes(url.origin)) {
    throw new Error("This app destination is unavailable.");
  }
  return url;
}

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
  const recordActionId = query.get("action");
  const recordFileId = query.get("file");
  const recordVersion = Number(query.get("version"));
  const recordContext = query.has("action") || query.has("file") || query.has("version");
  const recordSelection = chosen && chosenRelease?.available && recordActionId && recordFileId && recordFileId.length <= 128 &&
    Number.isSafeInteger(recordVersion) && recordVersion >= 1 && fileVersionRecordActionIds(chosenRelease.manifest).has(recordActionId) &&
    chosen.actions.some(({ id }) => id === recordActionId) ? { actionId: recordActionId, fileId: recordFileId, version: recordVersion } : undefined;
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
                <button className="console-button console-button-secondary" type="button" key={action} onClick={() => startDialog(() => setConfirm({ action, installation, name }))}>{changes[action].title}</button>)}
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
    {publisher && <Modal title="Publish app release" onClose={() => { if (!busy) setPublisher(false); }}>
      <form className="console-stack" onSubmit={async (event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        try {
          const manifest = JSON.parse(String(values.get("manifest")));
          if (await change({ action: "publish", manifest, embeddedOrigin: String(values.get("origin")).trim() || undefined }, "App release published.")) setPublisher(false);
        } catch { setFailure("Enter a valid JSON release manifest."); }
      }}>
        <label className="console-label">Release manifest JSON<textarea className="form-input" name="manifest" rows={10} maxLength={262144} required spellCheck={false} /></label>
        <label className="console-label">Embedded origin (optional)<input className="form-input" type="url" name="origin" maxLength={255} /></label>
        {failure && <p role="alert">{failure}</p>}
        <div><button className="console-button" disabled={busy}>{busy ? "Publishing…" : "Publish release"}</button></div>
      </form>
    </Modal>}
    {editor && <InstallationEditor editor={editor} scopeName={scopeName} busy={busy} failure={failure}
      close={() => { if (!busy) setEditor(undefined); }} save={async (body) => {
        if (await change(body, editor.installation ? "App configuration updated." : "App installed.")) setEditor(undefined);
      }} />}
    {confirm && <Modal title={changes[confirm.action].title} subtitle={`${confirm.name} · ${scopeName}`} onClose={() => { if (!busy) setConfirm(undefined); }}>
      <div className="console-stack">
        <p>{confirm.action === "uninstall" ? "This will revoke the installation’s access to this scope." : confirm.action === "suspend" ? "This will block new launches and action requests in this scope." : "This will restore the installation’s current grants."}</p>
        {failure && <p role="alert">{failure}</p>}
        <div className="console-actions"><button className="console-button console-button-secondary" type="button" disabled={busy} onClick={() => setConfirm(undefined)}>Cancel</button>
          <button className="console-button" type="button" disabled={busy} onClick={async () => {
            if (await change({ action: confirm.action, installationId: confirm.installation.id, expectedRevision: confirm.installation.revision }, changes[confirm.action].success)) setConfirm(undefined);
          }}>{busy ? "Saving…" : changes[confirm.action].title}</button></div>
      </div>
    </Modal>}
  </section>;
}

function ReleaseDescription({ release }: { release: AppRelease }) {
  return <>
    <p className="console-muted console-wrap">{release.manifest.publisherId} · {release.manifest.version}</p>
    <p className="console-wrap">{release.manifest.description}</p>
  </>;
}

function InstallationEditor({ editor, scopeName, busy, failure, close, save }: {
  editor: GrantEditor; scopeName: string; busy: boolean; failure: string; close: () => void; save: (body: object) => Promise<void>;
}) {
  const { release, installation } = editor;
  const [permissions, setPermissions] = useState(() => new Set(installation?.grantedPermissions ??
    Object.entries(release.manifest.permissions).filter(([, permission]) => permission.required).map(([id]) => id)));
  const [allowAgents, setAllowAgents] = useState(installation?.allowAgents ?? false);
  const [shareEmbeddedMetadata, setShareEmbeddedMetadata] = useState(installation?.shareEmbeddedMetadata ?? false);
  const hasActions = Object.keys(release.manifest.actions).length > 0;
  const canShare = Boolean(release.manifest.interfaces?.embedded && permissions.has("files.version.metadata"));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save({ ...(installation ? { action: "configure", installationId: installation.id, expectedRevision: installation.revision }
      : { action: "install", releaseId: release.id }), grantedPermissions: Array.from(permissions).sort(),
      allowAgents: hasActions && allowAgents, shareEmbeddedMetadata: canShare && shareEmbeddedMetadata });
  };

  return <Modal title={installation ? "Configure app" : "Install app"} subtitle={`${release.manifest.name} · ${scopeName}`} onClose={close}>
    <form className="console-stack" onSubmit={submit}>
      <fieldset className="app-grants"><legend>Permissions in this scope</legend>
        {Object.entries(release.manifest.permissions).map(([id, permission]) => <label className="app-grant" key={id}>
          <input type="checkbox" checked={permission.required || permissions.has(id)} disabled={permission.required || busy} onChange={(event) => {
            const checked = event.target.checked;
            setPermissions((previous) => { const next = new Set(previous); if (checked) next.add(id); else next.delete(id); return next; });
          }} />
          <span>{permission.reason}{permission.required && <small className="console-muted"> · Required</small>}</span>
        </label>)}
        {hasActions && <label className="app-grant"><input type="checkbox" checked={allowAgents} disabled={busy} onChange={(event) => setAllowAgents(event.target.checked)} /><span>Allow authorized agents to run granted actions</span></label>}
        {canShare && <label className="app-grant">
          <input type="checkbox" checked={shareEmbeddedMetadata} disabled={busy} onChange={(event) => setShareEmbeddedMetadata(event.target.checked)} />
          <span>Allow the embedded app to inspect file metadata you select and share</span>
        </label>}
      </fieldset>
      <p className="console-wrap"><span className="console-muted">Release SHA-256</span> <code className="console-hash">{release.digest}</code></p>
      {failure && <p role="alert">{failure}</p>}
      <div className="console-actions"><button className="console-button console-button-secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="console-button" disabled={busy}>{busy ? "Saving…" : installation ? "Save configuration" : "Install app"}</button>
      </div>
    </form>
  </Modal>;
}

function AppWorkspace({ endpoint, installation, release, scope, recordSelection }: {
  endpoint: string; installation: AppInstallation; release: AppRelease; scope: HierarchyScope;
  recordSelection?: FileVersionSelection & { actionId: string };
}) {
  const [launch, setLaunch] = useState<AppLaunch>();
  const [opening, setOpening] = useState(false);
  const [failure, setFailure] = useState("");
  const frame = useAppFrame();
  const embedded = launch?.mode === "embedded";
  const actions = installation.actions.filter(({ id }) => release.manifest.actions[id]?.binding.operation === "files.version.describe" &&
    (!recordSelection || recordSelection.actionId === id));

  async function open(mode: AppLaunchMode) {
    setOpening(true);
    setFailure("");
    try {
      const response = await sendAppChange<{ launch: AppLaunch }>(endpoint, { action: "launch", installationId: installation.id, mode });
      const result = response.launch;
      const url = checkLaunchUrl(result.url, release.publisherOrigins);
      if (result.origin !== url.origin || result.mode !== mode) throw new Error("This app destination is unavailable.");
      if (result.fallbackUrl) checkLaunchUrl(result.fallbackUrl, release.publisherOrigins);
      frame.clear();
      setLaunch(result);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to open the app.");
    } finally {
      setOpening(false);
    }
  }

  return <section className="console-stack">
    <header className="console-panel console-stack"><h2>{release.manifest.name}</h2><ReleaseDescription release={release} />
      {installation.canLaunch && <div className="console-actions">{installation.launchModes.map((mode) =>
        <button className="console-button" type="button" disabled={opening || (embedded && mode === "embedded")}
          onClick={() => void open(mode)} key={mode}>{launchLabel(mode)}</button>)}</div>}
      {failure && <p role="alert">{failure}</p>}
    </header>
    {installation.status === "suspended" ? <p className="console-panel">This installation is suspended.</p> : <>
      {launch && installation.canLaunch && (embedded ? <section className="console-panel console-stack">
        <div className="console-row"><h3>Embedded app</h3><button className="console-button console-button-secondary" type="button" onClick={() => { frame.clear(); setLaunch(undefined); }}>Close embedded view</button></div>
        <iframe className="app-frame" title={release.manifest.name} src={launch.url} ref={frame.frameRef} key={launch.url}
          sandbox="allow-scripts allow-forms allow-same-origin" referrerPolicy="no-referrer"
          onLoad={() => frame.ready(installation.shareEmbeddedMetadata ? launch.origin : undefined)} />
      </section> : <section className="console-panel console-stack">
        <div className="console-row"><p className="console-wrap">Publisher destination <strong>{launch.origin}</strong></p><button className="console-button console-button-secondary" type="button" onClick={() => setLaunch(undefined)}>Dismiss</button></div>
        <div className="console-actions"><a className="console-button" href={launch.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden />
          {launch.kind === "setup" ? "Open setup instructions" : launch.kind === "app_link" ? "Open in device app" : "Continue to website"}</a>
          {launch.fallbackUrl && <a className="console-button console-button-secondary" href={launch.fallbackUrl} target="_blank" rel="noopener noreferrer">Open setup instructions</a>}</div>
      </section>)}
      {actions.map((action) => <FileVersionAppAction key={action.id} scope={scope} endpoint={endpoint} installation={installation}
        action={action} initialSelection={recordSelection} frame={embedded && installation.shareEmbeddedMetadata ? frame : undefined} />)}
      {!actions.length && !installation.launchModes.length && <p className="console-panel">No actions or views are available to this account.</p>}
    </>}
  </section>;
}
