"use client";

import { useState, type FormEvent } from "react";
import { ExternalLink } from "lucide-react";
import Modal from "@/components/Modal";
import { fileVersionRecordActionIds } from "@/lib/apps/record-placement";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { FileVersionAppAction, type FileVersionSelection } from "./FileVersionAppAction";
import { useAppFrame } from "./app-frame";
import type { AppInstallation, AppLaunch, AppLaunchMode, AppRelease } from "./app-console-types";

export type GrantEditor = { release: AppRelease; installation?: AppInstallation };
export type AppChange = "suspend" | "resume" | "uninstall";

export const appChanges = {
  suspend: { title: "Suspend app", success: "App suspended." },
  resume: { title: "Resume app", success: "App resumed." },
  uninstall: { title: "Uninstall app", success: "App uninstalled." },
} as const;

const platformNames = { windows: "Windows", macos: "macOS", linux: "Linux", ios: "iOS", android: "Android" } as const;

export function launchLabel(mode: AppLaunchMode) {
  if (mode === "embedded") return "Open embedded view";
  if (mode === "web") return "Open website";
  const platform = mode.split(":")[1] as keyof typeof platformNames;
  return `${platformNames[platform]} app`;
}

export async function sendAppChange<T = unknown>(endpoint: string, body: object): Promise<T> {
  const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Unable to complete the app request.");
  return result as T;
}

export function checkLaunchUrl(value: string, approvedOrigins: string[]) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      url.hostname === window.location.hostname || !approvedOrigins.includes(url.origin)) {
    throw new Error("This app destination is unavailable.");
  }
  return url;
}

export function selectRecordAction(
  installation: AppInstallation | undefined,
  release: AppRelease | undefined,
  params: { actionId: string | null; fileId: string | null; version: number },
): (FileVersionSelection & { actionId: string }) | undefined {
  const { actionId, fileId, version } = params;
  if (!installation || !release?.available || !actionId || !fileId || fileId.length > 128) return undefined;
  if (!Number.isSafeInteger(version) || version < 1) return undefined;
  if (!fileVersionRecordActionIds(release.manifest).has(actionId)) return undefined;
  if (!installation.actions.some(({ id }) => id === actionId)) return undefined;
  return { actionId, fileId, version };
}

export function ReleaseDescription({ release }: { release: AppRelease }) {
  return <>
    <p className="console-muted console-wrap">{release.manifest.publisherId} · {release.manifest.version}</p>
    <p className="console-wrap">{release.manifest.description}</p>
  </>;
}

export function PublishReleaseModal({ busy, failure, close, publish }: {
  busy: boolean;
  failure: string;
  close: () => void;
  publish: (manifest: unknown, embeddedOrigin?: string) => Promise<void>;
}) {
  const [parseError, setParseError] = useState("");

  return <Modal title="Publish app release" onClose={() => { if (!busy) close(); }}>
    <form className="console-stack" onSubmit={async (event) => {
      event.preventDefault();
      setParseError("");
      const values = new FormData(event.currentTarget);
      let manifest: unknown;
      try {
        manifest = JSON.parse(String(values.get("manifest")));
      } catch {
        setParseError("Enter a valid JSON release manifest.");
        return;
      }
      await publish(manifest, String(values.get("origin")).trim() || undefined);
    }}>
      <label className="console-label">Release manifest JSON<textarea className="form-input" name="manifest" rows={10} maxLength={262144} required spellCheck={false} /></label>
      <label className="console-label">Embedded origin (optional)<input className="form-input" type="url" name="origin" maxLength={255} /></label>
      {(parseError || failure) && <p role="alert">{parseError || failure}</p>}
      <div><button className="console-button" disabled={busy}>{busy ? "Publishing…" : "Publish release"}</button></div>
    </form>
  </Modal>;
}

export function InstallationEditor({ editor, scopeName, busy, failure, close, save }: {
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
    void save({
      ...(installation ? { action: "configure", installationId: installation.id, expectedRevision: installation.revision }
        : { action: "install", releaseId: release.id }),
      grantedPermissions: Array.from(permissions).sort(),
      allowAgents: hasActions && allowAgents,
      shareEmbeddedMetadata: canShare && shareEmbeddedMetadata,
    });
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

export function ConfirmAppModal({ confirm, scopeName, busy, failure, close, apply }: {
  confirm: { action: AppChange; installation: AppInstallation; name: string };
  scopeName: string;
  busy: boolean;
  failure: string;
  close: () => void;
  apply: () => Promise<void>;
}) {
  return <Modal title={appChanges[confirm.action].title} subtitle={`${confirm.name} · ${scopeName}`} onClose={() => { if (!busy) close(); }}>
    <div className="console-stack">
      <p>{confirm.action === "uninstall"
        ? "This will revoke the installation’s access to this scope."
        : confirm.action === "suspend"
          ? "This will block new launches and action requests in this scope."
          : "This will restore the installation’s current grants."}</p>
      {failure && <p role="alert">{failure}</p>}
      <div className="console-actions">
        <button className="console-button console-button-secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="console-button" type="button" disabled={busy} onClick={() => void apply()}>
          {busy ? "Saving…" : appChanges[confirm.action].title}
        </button>
      </div>
    </div>
  </Modal>;
}

export function AppWorkspace({ endpoint, installation, release, scope, recordSelection, headerExtra }: {
  endpoint: string;
  installation: AppInstallation;
  release: AppRelease;
  scope: HierarchyScope;
  recordSelection?: FileVersionSelection & { actionId: string };
  headerExtra?: React.ReactNode;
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
    <header className="console-panel console-stack">
      <div className="console-row">
        <div>
          <h2>{release.manifest.name}</h2>
          <ReleaseDescription release={release} />
        </div>
        {headerExtra}
      </div>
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
