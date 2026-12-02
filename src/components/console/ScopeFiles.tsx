"use client";

import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Download, File, Folder, FolderPlus, Trash2, Upload, X } from "lucide-react";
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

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
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const query = scopeParams(scope);
  const endpoint = `/api/core/files?${query}`;
  if (folder && !trash) query.set("folder", folder);
  if (trash) query.set("trash", "true");
  const { data, loading, error, refresh } = useConsoleQuery<FileList>(`/api/core/files?${query}`);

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

  async function handleFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      setFailure("Uploads are limited to 25 MB.");
      input.value = "";
      return;
    }
    const uploadQuery = scopeParams(scope);
    uploadQuery.set("name", file.name);
    if (folder) uploadQuery.set("folder", folder);
    await mutate(`/api/core/files?${uploadQuery}`, {
      headers: { "Content-Type": "application/octet-stream" }, body: file,
    }, "File uploaded.");
    input.value = "";
  }

  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get("name");
    if (await mutate(endpoint, json({ action: "create_folder", name, parentFolderId: folder }), "Folder created.")) {
      form.reset();
      setNewFolderOpen(false);
    }
  }

  const selectedFile = !trash ? data?.fileList.find((row) => row.id === selected) : undefined;

  return (
    <section className="ui-section" aria-label="Files">
      <div className="ui-section-head">
        <div className="ui-header-actions">
          {data?.folder && !trash && (
            <button className="ui-btn-sm" type="button" onClick={() => navigate(data.folder?.parentFolderId ?? null)}>
              <ArrowLeft size={13} aria-hidden />
              <span>Up a folder</span>
            </button>
          )}
          <h2>{trash ? "Trash" : data?.folder?.name || "All files"}</h2>
          {data && <span className="ui-meta-count">{data.folders.length + data.fileList.length} items</span>}
        </div>
        <div className="ui-header-actions">
          {!trash && data?.canUpload && (
            <>
              <button type="button" className="ui-btn-sm" aria-expanded={newFolderOpen} onClick={() => setNewFolderOpen((prev) => !prev)}>
                <FolderPlus size={14} aria-hidden />
                <span>New folder</span>
              </button>
              <label className="ui-btn-sm ui-btn-primary-sm ui-file-upload-btn">
                <Upload size={14} aria-hidden />
                <span>{saving ? "Uploading…" : "Upload file"}</span>
                <input type="file" onChange={(e) => void handleFileUpload(e)} disabled={saving} aria-label="Upload file" />
              </label>
            </>
          )}
          {data?.canRestore && (
            <button className="ui-btn-sm" type="button" onClick={() => { setTrash(!trash); setDeleting(undefined); }}>
              <Trash2 size={13} aria-hidden />
              <span>{trash ? "Back to files" : "Trash"}</span>
            </button>
          )}
        </div>
      </div>

      {(error || failure || location.error) && <p role="alert">{error || failure || location.error}</p>}
      {(location.error || (error && folder)) && (
        <div><button type="button" className="ui-btn-sm" onClick={() => navigate(null)}>Back to files</button></div>
      )}
      {notice && <p className="ui-meta-count" role="status">{notice}</p>}
      {loading && <p className="console-muted" role="status">Loading files…</p>}

      {!trash && newFolderOpen && data?.canUpload && (
        <div className="ui-surface" style={{ padding: "12px 16px" }}>
          <form className="console-fields" onSubmit={createFolder}>
            <label>Folder name<input className="form-input" name="name" maxLength={160} placeholder="e.g. Contracts" required /></label>
            <button className="ui-btn-sm ui-btn-primary-sm" disabled={saving}>Create folder</button>
            <button type="button" className="ui-btn-sm" onClick={() => setNewFolderOpen(false)}>Cancel</button>
          </form>
        </div>
      )}

      {data && (
        <div className={selectedFile ? "ui-files-layout with-inspector" : "ui-files-layout"}>
          <div className="ui-surface">
            {data.folders.length > 0 && (
              <div className="ui-folder-strip">
                {data.folders.map(({ id, name }) => (
                  <button key={id} className="ui-folder-chip" type="button" onClick={() => navigate(id)}>
                    <Folder size={14} aria-hidden style={{ color: "var(--accent)" }} />
                    <span>{name}</span>
                  </button>
                ))}
              </div>
            )}

            {data.folders.length + data.fileList.length === 0 ? (
              <p className="ui-empty">{trash ? "Trash is empty." : "No files in this folder yet."}</p>
            ) : data.fileList.length === 0 ? (
              <p className="ui-empty">Select a folder above or upload a file.</p>
            ) : (
              <ul className="ui-list">
                {data.fileList.map((file) => {
                  const isSelected = selected === file.id;
                  return (
                    <li className="ui-list-row" key={file.id} style={isSelected ? { background: "var(--bg-active)" } : undefined}>
                      <div className="ui-row-main">
                        <div className="ui-row-title-line">
                          <File size={14} style={{ color: "var(--accent)", flexShrink: 0 }} aria-hidden />
                          <strong className="console-wrap" style={{ fontSize: "13.5px" }}>{file.name}</strong>
                          <span className="ui-tag">v{file.version}</span>
                        </div>
                        <p className="ui-row-meta">
                          {formatBytes(file.sizeBytes)} · Updated {new Date(file.updatedAt).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="ui-header-actions">
                        {trash ? (
                          <button type="button" className="ui-btn-sm" disabled={saving}
                            onClick={() => void mutate(endpoint, json({ action: "restore", fileId: file.id, version: file.version }), "File restored.")}>
                            Restore
                          </button>
                        ) : (
                          <>
                            <a className="ui-btn-sm" href={`${endpoint}&download=${encodeURIComponent(file.id)}`} download aria-label={`Download ${file.name}`}>
                              <Download size={13} aria-hidden />
                              <span>Download</span>
                            </a>
                            <button type="button" className={`ui-btn-sm ${isSelected ? "ui-btn-primary-sm" : ""}`} aria-expanded={isSelected}
                              onClick={() => navigate(folder, isSelected ? undefined : file.id)}>
                              Versions and access
                            </button>
                            {data.canDelete && (deleting === file.id ? (
                              <>
                                <button type="button" className="ui-btn-sm" disabled={saving} onClick={() => setDeleting(undefined)}>Cancel</button>
                                <button type="button" className="ui-btn-sm ui-btn-primary-sm" disabled={saving} onClick={async () => {
                                  if (await mutate(endpoint, json({ action: "delete", fileId: file.id, version: file.version }), "File moved to trash.")) setDeleting(undefined);
                                }}>Confirm trash</button>
                              </>
                            ) : (
                              <button type="button" className="ui-icon-btn" disabled={saving} onClick={() => setDeleting(file.id)} aria-label={`Move ${file.name} to trash`} title="Move to trash">
                                <Trash2 size={13} aria-hidden />
                              </button>
                            ))}
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {selectedFile && (
            <FileControls
              endpoint={endpoint}
              scope={scope}
              file={selectedFile}
              saving={saving}
              mutate={mutate}
              onClose={() => navigate(folder, undefined)}
            />
          )}
        </div>
      )}
    </section>
  );
}

type FileDetail = {
  versions: { version: number; createdAt: string; contentSha256: string }[];
  shares: { id: string; granteeActorId?: string; expiresAt?: string }[];
  members: { id: string; name: string }[]; resources: { id: string; name: string }[]; contracts: { id: string; name: string }[];
  links: { id: string; targetId: string; name: string }[];
  pins: { id: string; name: string; pinnedVersion: number; targetEnv: string; status: string }[];
  canEdit: boolean; canManage: boolean; canCopy: boolean; canPin: boolean;
};

function FileControls({ endpoint, scope, file, saving, mutate, onClose }: {
  endpoint: string; scope: HierarchyScope; file: FileEntry; saving: boolean;
  mutate: (url: string, options: RequestInit, message: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"versions" | "access" | "snapshots">("versions");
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

  return (
    <aside className="ui-file-inspector" aria-label={`Details for ${file.name}`}>
      <div className="ui-inspector-head">
        <div className="min-w-0">
          <strong className="console-wrap" style={{ fontSize: "13.5px", color: "var(--text-bright)" }}>{file.name}</strong>
          <p className="ui-meta-count">Version {file.version} · {formatBytes(file.sizeBytes)}</p>
        </div>
        <button type="button" className="ui-icon-btn" onClick={onClose} aria-label="Close file details">
          <X size={14} aria-hidden />
        </button>
      </div>

      <div className="ui-inspector-tabs" role="tablist" aria-label="File inspector sections">
        <button type="button" role="tab" className="ui-inspector-tab" aria-selected={tab === "versions"} onClick={() => setTab("versions")}>Versions</button>
        <button type="button" role="tab" className="ui-inspector-tab" aria-selected={tab === "access"} onClick={() => setTab("access")}>Access & links</button>
        <button type="button" role="tab" className="ui-inspector-tab" aria-selected={tab === "snapshots"} onClick={() => setTab("snapshots")}>Snapshots</button>
      </div>

      {!data ? (
        <div className="ui-inspector-body"><p role={error ? "alert" : "status"} className="console-muted">{error || "Loading file history…"}</p></div>
      ) : (
        <div className="ui-inspector-body">
          {tab === "versions" && (
            <>
              <div className="ui-inspector-section">
                <h4>Version history</h4>
                <div>
                  {data.versions.map((v) => (
                    <div key={v.version} className="ui-file-version-row">
                      <a href={endpoint + "&download=" + encodeURIComponent(file.id) + "&version=" + v.version} download style={{ color: "var(--accent)", fontWeight: 550 }}>
                        Download version {v.version}
                      </a>
                      <span className="ui-meta-count">{new Date(v.createdAt).toLocaleString()}</span>
                      {data.canEdit && v.version !== file.version && (
                        <button type="button" className="ui-btn-sm" disabled={saving} onClick={() => void command("restore_version", { sourceVersion: v.version })}>
                          Restore
                        </button>
                      )}
                      {choices.length > 0 && /^[a-f0-9]{64}$/.test(v.contentSha256) && (
                        <details className="console-disclosure">
                          <summary>Open with</summary>
                          <ul className="console-list">
                            {choices.map(({ installationId, actionId, label }) => {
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
                            })}
                          </ul>
                        </details>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              {data.canEdit && (
                <div className="ui-inspector-section">
                  <h4>Upload new version</h4>
                  <form className="console-fields" onSubmit={async event => {
                    event.preventDefault();
                    const content = new FormData(event.currentTarget).get("file");
                    if (!(content instanceof globalThis.File)) return;
                    if (await mutate(endpoint + "&replace=" + encodeURIComponent(file.id) + "&version=" + file.version,
                      { headers: { "Content-Type": "application/octet-stream" }, body: content }, "New version saved.")) await refresh();
                  }}>
                    <label>File<input className="form-input" type="file" name="file" required /></label>
                    <button className="ui-btn-sm ui-btn-primary-sm" disabled={saving}>Upload version</button>
                  </form>
                </div>
              )}
            </>
          )}

          {tab === "access" && (
            <>
              {(data.canManage || data.canCopy) && (
                <div className="ui-inspector-section">
                  <h4>File actions</h4>
                  {data.canManage && (
                    <form className="console-fields" onSubmit={e => form(e, "rename")}>
                      <label>Rename<input className="form-input" name="name" defaultValue={file.name} required maxLength={160}/></label>
                      <button className="ui-btn-sm" disabled={saving}>Rename</button>
                    </form>
                  )}
                  {data.canCopy && (
                    <form className="console-fields" onSubmit={e => form(e, "copy")}>
                      <label>Duplicate as<input className="form-input" name="name" required maxLength={160}/></label>
                      <button className="ui-btn-sm" disabled={saving}>Create copy</button>
                    </form>
                  )}
                </div>
              )}

              {data.canManage && (
                <div className="ui-inspector-section">
                  <h4>Temporary edit access</h4>
                  <form className="console-fields" onSubmit={e => form(e, "share")}>
                    <label>Member<select className="form-input" name="actorId" required><option value="">Select member</option>{data.members.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                    <label>Expires<input className="form-input" type="datetime-local" name="expiresAt" required /></label>
                    <button className="ui-btn-sm" disabled={saving}>Grant edit access</button>
                  </form>
                  {data.shares.map(grant => (
                    <div key={grant.id} className="ui-file-version-row">
                      <span>{grant.granteeActorId} · {grant.expiresAt && new Date(grant.expiresAt).toLocaleString()}</span>
                      <button className="ui-btn-sm" disabled={saving} onClick={() => void command("revoke_share", { grantId: grant.id })}>Revoke</button>
                    </div>
                  ))}
                </div>
              )}

              <div className="ui-inspector-section">
                <h4>Linked records</h4>
                {data.canManage && (
                  <>
                    <form className="console-fields" onSubmit={e => form(e, "link_resource")}>
                      <label>Resource<select className="form-input" name="resourceId" required><option value="">Select resource</option>{data.resources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                      <button className="ui-btn-sm" disabled={saving}>Link resource</button>
                    </form>
                    {data.contracts.length > 0 && (
                      <form className="console-fields" onSubmit={e => form(e, "link_commitment")}>
                        <label>Commitment<select className="form-input" name="contractId">{data.contracts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                        <button className="ui-btn-sm" disabled={saving}>Link evidence</button>
                      </form>
                    )}
                  </>
                )}
                {data.links.length === 0 ? <p className="ui-meta-count">No linked resources or commitments.</p> : data.links.map(link => (
                  <div key={link.id} className="ui-file-version-row">
                    <span>{link.name}</span>
                    {data.canManage && <button className="ui-btn-sm" disabled={saving} onClick={() => void command("unlink", { linkId: link.id })}>Unlink</button>}
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === "snapshots" && (
            <>
              {data.canPin && (
                <div className="ui-inspector-section">
                  <h4>Pin snapshot</h4>
                  <form className="console-fields" onSubmit={e => form(e, "promote")}>
                    <label>Name<input className="form-input" required name="name" /></label>
                    <label>Environment<select className="form-input" name="targetEnv"><option>staging</option><option>production</option></select></label>
                    <label>Version<select className="form-input" name="version">{data.versions.map(v => <option key={v.version}>{v.version}</option>)}</select></label>
                    <button className="ui-btn-sm ui-btn-primary-sm" disabled={saving}>Pin snapshot</button>
                  </form>
                </div>
              )}
              <div className="ui-inspector-section">
                <h4>Pinned snapshots</h4>
                {data.pins.length === 0 ? <p className="ui-meta-count">No snapshots pinned yet.</p> : data.pins.map(pin => (
                  <div key={pin.id} className="ui-file-version-row">
                    <span>{pin.name} · {pin.targetEnv} · v{pin.pinnedVersion}</span>
                    <span className="ui-tag">{pin.status}</span>
                  </div>
                ))}
                {data.canPin && data.pins.length > 1 && (
                  <form className="console-fields" onSubmit={e => form(e, "rollback")}>
                    {["current", "target"].map(key => (
                      <label key={key}>{key === "current" ? "Current" : "Restore"}
                        <select className="form-input" name={key}>
                          {data.pins.map(pin => <option value={pin.id} key={pin.id}>{pin.name} · {pin.targetEnv} · v{pin.pinnedVersion}</option>)}
                        </select>
                      </label>
                    ))}
                    <button className="ui-btn-sm" disabled={saving}>Roll back</button>
                  </form>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
