"use client";

import { useEffect, useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Download, File, Folder, Upload } from "lucide-react";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { fileVersionRecordActionIds } from "@/lib/apps/record-placement";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { scopeParams } from "./ResourceGovernance";
import type { AppCatalog } from "./app-console-types";

type FileEntry = { id: string; name: string; sizeBytes: number; version: number; updatedAt: string };
type FileList = {
  fileList: FileEntry[];
  folders: Array<{ id: string; name: string }>;
  folder: { id: string; name: string; parentFolderId: string | null } | null;
  canUpload: boolean;
  canDelete: boolean;
  canRestore: boolean;
};

export function ScopeFiles({ scope }: { scope: HierarchyScope }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const folder = search.get("folder");
  const selected = search.get("file");
  function navigate(nextFolder: string | null, nextFile?: string) {
    const query = new URLSearchParams(search.toString());
    if (nextFolder) query.set("folder", nextFolder); else query.delete("folder");
    if (nextFile) query.set("file", nextFile); else query.delete("file");
    router.push(pathname + (query.size ? "?" + query : ""), { scroll: false });
    setDeleting(undefined);
  }
  const [trash, setTrash] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const query = scopeParams(scope);
  const endpoint = `/api/core/files?${query}`;
  if (folder && !trash) query.set("folder", folder);
  if (trash) query.set("trash", "true");
  const { data, loading, error, refresh } = useConsoleQuery<FileList>(`/api/core/files?${query}`);

  // A shared link can identify a file directly, including one that has moved to a different folder.
  const locate = Boolean(selected && !trash && (error || (data && !data.fileList.some(row => row.id === selected))));
  const location = useConsoleQuery<{ parentFolderId: string | null }>(locate ? endpoint + "&details=" + encodeURIComponent(selected!) : undefined);
  useEffect(() => {
    if (!locate || !location.data || location.data.parentFolderId === folder) return;
    const params = new URLSearchParams(search.toString());
    if (location.data.parentFolderId) params.set("folder", location.data.parentFolderId); else params.delete("folder");
    router.replace(pathname + "?" + params, { scroll: false });
  }, [locate, location.data, folder, search, router, pathname]);

  async function mutate(url: string, options: RequestInit, message: string) {
    setSaving(true);
    setFailure("");
    setNotice("");
    try {
      const result = await fetch(url, { ...options, method: "POST" });
      if (!result.ok) throw new Error((await result.json()).error || "Could not save file changes.");
      await refresh();
      setNotice(message);
      return true;
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : "Could not save file changes.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  function json(body: object) {
    return { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("file");
    if (!(file instanceof globalThis.File) || !file.name) return;
    if (file.size > 25 * 1024 * 1024) {
      setFailure("Uploads are limited to 25 MB.");
      return;
    }
    const uploadQuery = scopeParams(scope);
    uploadQuery.set("name", file.name);
    if (folder) uploadQuery.set("folder", folder);
    if (await mutate(`/api/core/files?${uploadQuery}`, {
      headers: { "Content-Type": "application/octet-stream" }, body: file,
    }, "File uploaded.")) form.reset();
  }

  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get("name");
    if (await mutate(endpoint, json({ action: "create_folder", name, parentFolderId: folder }), "Folder created.")) form.reset();
  }

  return <section className="console-panel console-stack">
    <div className="console-row">
      <h2>{trash ? "Trash" : data?.folder?.name || "Files"}</h2>
      <div className="console-actions">
        {data?.folder && !trash && <button className="console-button console-button-secondary" type="button" onClick={() => navigate(data.folder?.parentFolderId ?? null)}>Up a folder</button>}
        {data?.canRestore && <button className="console-button console-button-secondary" type="button" onClick={() => { setTrash(!trash); setDeleting(undefined); }}>{trash ? "Files" : "Trash"}</button>}
      </div>
    </div>
    {(error || failure || location.error) && <p role="alert">{error || failure || location.error}</p>}
    {(location.error || (error && folder)) && <button type="button" className="console-button console-button-secondary" onClick={() => navigate(null)}>Back to files</button>}
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status">Loading files…</p>}
    {data && <>
      {!trash && data.canUpload && <div className="console-stack">
        <form className="console-fields" onSubmit={upload}>
          <label>Upload a file <span className="console-muted">Up to 25 MB</span><input className="form-input" type="file" name="file" required /></label>
          <button className="console-button" disabled={saving}><Upload size={15} aria-hidden /> Upload</button>
        </form>
        <details className="console-disclosure">
          <summary>New folder</summary>
          <form className="console-fields" onSubmit={createFolder}>
            <label>Folder name<input className="form-input" name="name" maxLength={160} required /></label>
            <button className="console-button console-button-secondary" disabled={saving}>Create folder</button>
          </form>
        </details>
      </div>}
      {data.folders.length + data.fileList.length === 0 ? <p className="console-muted">{trash ? "Trash is empty." : "No files in this folder."}</p> :
        <ul className="console-list">
          {data.folders.map(({ id, name }) => <li key={id}>
            <button className="console-button console-button-secondary" type="button" onClick={() => navigate(id)}><Folder size={16} aria-hidden />{name}</button>
          </li>)}
          {data.fileList.map((file) => <li className="console-row" key={file.id}>
            <div className="console-file-name"><File size={16} aria-hidden />
              <div><strong className="console-wrap">{file.name}</strong><p className="console-muted">{file.sizeBytes.toLocaleString()} bytes · {new Date(file.updatedAt).toLocaleDateString()}</p></div>
            </div>
            <div className="console-actions">
              {trash ? <button type="button" className="console-button console-button-secondary" disabled={saving}
                onClick={() => void mutate(endpoint, json({ action: "restore", fileId: file.id, version: file.version }), "File restored.")}>Restore</button> : <>
                <a className="console-button console-button-secondary" href={`${endpoint}&download=${encodeURIComponent(file.id)}`} download aria-label={`Download ${file.name}`}><Download size={15} aria-hidden /> Download</a>
                <button type="button" className="console-button console-button-secondary" aria-expanded={selected === file.id}
                  onClick={() => navigate(folder, selected === file.id ? undefined : file.id)}>Versions and access</button>
                {data.canDelete && (deleting === file.id
                  ? <>
                    <button type="button" className="console-button console-button-secondary" disabled={saving} onClick={() => setDeleting(undefined)}>Cancel</button>
                    <button type="button" className="console-button" disabled={saving} onClick={async () => {
                      if (await mutate(endpoint, json({ action: "delete", fileId: file.id, version: file.version }), "File moved to trash.")) setDeleting(undefined);
                    }}>Confirm move to trash</button>
                  </>
                  : <button type="button" className="console-button console-button-secondary" disabled={saving} onClick={() => setDeleting(file.id)}>Move to trash</button>)}
              </>}
            </div>
            {!trash && selected === file.id && <FileControls endpoint={endpoint} scope={scope} file={file} saving={saving} mutate={mutate} />}
          </li>)}
        </ul>}
    </>}
  </section>;
}

type FileDetail = {
  versions: { version: number; createdAt: string; contentSha256: string }[];
  shares: { id: string; granteeActorId?: string; expiresAt?: string }[];
  members: { id: string; name: string }[]; resources: { id: string; name: string }[]; contracts: { id: string; name: string }[];
  links: { id: string; targetId: string; name: string }[];
  pins: { id: string; name: string; pinnedVersion: number; targetEnv: string; status: string }[];
  canEdit: boolean; canManage: boolean; canCopy: boolean; canPin: boolean;
};

function FileControls({ endpoint, scope, file, saving, mutate }: {
  endpoint: string; scope: HierarchyScope; file: FileEntry; saving: boolean;
  mutate: (url: string, options: RequestInit, message: string) => Promise<boolean>;
}) {
  const { data, error, refresh } = useConsoleQuery<FileDetail>(endpoint + "&details=" + encodeURIComponent(file.id));
  const apps = useConsoleQuery<AppCatalog>(data?.versions.length ? `/api/core/apps?${scopeParams(scope)}` : undefined, 15_000);
  const choices = apps.data?.installations.flatMap((installation) => {
    if (installation.status !== "active" || !installation.actions.length) return [];
    const release = apps.data?.releases.find(({ id }) => id === installation.releaseId);
    if (!release?.available) return [];
    const placed = fileVersionRecordActionIds(release.manifest);
    return installation.actions.filter(({ id }) => placed.has(id)).map((action) => ({
      installationId: installation.id, actionId: action.id, label: `${release.manifest.name} · ${action.title}`,
    }));
  }) ?? [];
  function command(action: string, fields: object) {
    return mutate(endpoint, { headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, fileId: file.id, version: file.version, ...fields }) }, "File changes saved.").then(ok => { if (ok) void refresh(); });
  }
  function form(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (action === "share") fields.expiresAt = new Date(String(fields.expiresAt)).toISOString();
    if (action === "promote") { void command(action, { ...fields, version: Number(fields.version) }); return; }
    void command(action, fields);
  }
  if (!data) return <p role={error ? "alert" : "status"}>{error || "Loading file history…"}</p>;
  return <div className="console-stack" style={{ flexBasis: "100%" }}>
    <ul className="console-list">{data.versions.map(v => <li key={v.version}>
      <a href={endpoint + "&download=" + encodeURIComponent(file.id) + "&version=" + v.version} download>Download version {v.version}</a>
      {" · "}{new Date(v.createdAt).toLocaleString()} {data.canEdit && v.version !== file.version &&
        <button type="button" className="console-button console-button-secondary" disabled={saving} onClick={() => void command("restore_version", { sourceVersion: v.version })}>Restore as new version</button>}
      {choices.length > 0 && /^[a-f0-9]{64}$/.test(v.contentSha256) && <details className="console-disclosure">
        <summary>Open with</summary>
        <ul className="console-list">{choices.map(({ installationId, actionId, label }) => {
          const selection = scopeParams(scope);
          selection.set("app", installationId);
          selection.set("action", actionId);
          selection.set("file", file.id);
          selection.set("version", String(v.version));
          const path = scope.projectId ? `/projects/${encodeURIComponent(scope.projectId)}` :
            scope.workspaceId ? `/workspaces/${encodeURIComponent(scope.workspaceId)}` : "/applications";
          if (scope.projectId) selection.set("channel", "apps");
          else if (scope.workspaceId) selection.set("tab", "apps");
          return <li key={`${installationId}:${actionId}`}><Link href={`${path}?${selection}`} prefetch={false}>{label}</Link></li>;
        })}</ul>
      </details>}
    </li>)}</ul>
    {data.canEdit && <form className="console-fields" onSubmit={async event => {
      event.preventDefault();
      const content = new FormData(event.currentTarget).get("file");
      if (!(content instanceof globalThis.File)) return;
      if (await mutate(endpoint + "&replace=" + encodeURIComponent(file.id) + "&version=" + file.version,
        { headers: { "Content-Type": "application/octet-stream" }, body: content }, "New version saved.")) await refresh();
    }}><label>New version<input className="form-input" type="file" name="file" required /></label><button className="console-button" disabled={saving}>Upload version</button></form>}
    {data.canManage && <form className="console-fields" onSubmit={e => form(e, "rename")}><label>File name<input className="form-input" name="name" defaultValue={file.name} required maxLength={160}/></label><button className="console-button console-button-secondary" disabled={saving}>Rename</button></form>}
    {data.canCopy && <form className="console-fields" onSubmit={e => form(e, "copy")}><label>Copy name<input className="form-input" name="name" required maxLength={160}/></label><button className="console-button console-button-secondary" disabled={saving}>Create copy</button></form>}
    {data.canManage && <>
      <form className="console-fields" onSubmit={e => form(e, "share")}><label>Member<select className="form-input" name="actorId" required><option value="">Select a member</option>{data.members.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Access expires<input className="form-input" type="datetime-local" name="expiresAt" required /></label><button className="console-button console-button-secondary" disabled={saving}>Grant version editing</button></form>
      {data.shares.map(grant => <p key={grant.id}>{grant.granteeActorId} · {grant.expiresAt && new Date(grant.expiresAt).toLocaleString()} <button className="console-button console-button-secondary" disabled={saving} onClick={() => void command("revoke_share", { grantId: grant.id })}>Revoke access</button></p>)}
      <form className="console-fields" onSubmit={e => form(e, "link_resource")}><label>Catalog resource<select className="form-input" name="resourceId" required><option value="">Select a resource</option>{data.resources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><button className="console-button console-button-secondary" disabled={saving}>Link resource</button></form>
      {data.contracts.length > 0 && <form className="console-fields" onSubmit={e => form(e, "link_commitment")}>
        <label>Commitment<select className="form-input" name="contractId">{data.contracts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <button className="console-button console-button-secondary" disabled={saving}>Link as evidence</button></form>}
    </>}
    {data.links.map(link => <p key={link.id}>Linked to {link.name} {data.canManage && <button className="console-button console-button-secondary" disabled={saving} onClick={() => void command("unlink", { linkId: link.id })}>Remove link</button>}</p>)}
    {data.canPin && <form className="console-fields" onSubmit={e => form(e, "promote")}>
      <label>Snapshot name<input className="form-input" required name="name" /></label>
      <label>Environment<select className="form-input" name="targetEnv"><option>staging</option><option>production</option></select></label>
      <label>Version<select className="form-input" name="version">{data.versions.map(v => <option key={v.version}>{v.version}</option>)}</select></label>
      <button className="console-button console-button-secondary" disabled={saving}>Pin snapshot</button></form>}
    {data.pins.map(pin => <p key={pin.id}>{pin.name} · {pin.targetEnv} · v{pin.pinnedVersion} · {pin.status}</p>)}
    {data.canPin && data.pins.length > 1 && <form className="console-fields" onSubmit={e => form(e, "rollback")}>
      {["current", "target"].map(key => <label key={key}>{key === "current" ? "Current snapshot" : "Restore snapshot"}<select className="form-input" name={key}>
        {data.pins.map(pin => <option value={pin.id} key={pin.id}>{pin.name} · {pin.targetEnv} · v{pin.pinnedVersion}</option>)}</select></label>)}
      <button className="console-button console-button-secondary" disabled={saving}>Roll back snapshot</button></form>}
  </div>;
}
