"use client";

import { useRef, useState, type FormEvent } from "react";
import { Folder } from "lucide-react";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { scopeParams } from "./ResourceGovernance";
import type { AppAction, AppInstallation, FileAppResult } from "./app-console-types";
import type { AppFrame } from "./app-frame";

type ListedFile = { id: string; name: string; version: number };
export type FileVersionSelection = { fileId: string; version: number };
type FileDetail = { file: ListedFile; versions: Array<{ version: number; contentSha256: string }> };
type FileChoices = {
  fileList: ListedFile[];
  folders: Array<{ id: string; name: string }>;
  folder: { id: string; name: string; parentFolderId: string | null } | null;
};

export function FileVersionAppAction({ scope, endpoint, installation, action, frame, initialSelection }: {
  scope: HierarchyScope; endpoint: string; installation: AppInstallation; action: AppAction; frame?: AppFrame;
  initialSelection?: FileVersionSelection;
}) {
  const [folder, setFolder] = useState<string | null>(null);
  const [chosenFileId, setFileId] = useState("");
  const [chosenVersion, setVersion] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FileAppResult>();
  const [handoff, setHandoff] = useState("");
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState("");
  const [permitted, setPermitted] = useState(false);
  const command = useRef<{ request: string; key: string }>(null);
  const params = scopeParams(scope);
  if (folder) params.set("folder", folder);
  const files = useConsoleQuery<FileChoices>(initialSelection ? undefined : `/api/core/files?${params}`);
  const detail = useConsoleQuery<FileDetail>(initialSelection ? `/api/core/files?${params}&details=${encodeURIComponent(initialSelection.fileId)}` : undefined);
  const { data } = files;
  const { loading, error } = initialSelection ? detail : files;
  const fileId = initialSelection?.fileId ?? chosenFileId;
  const version = initialSelection ? String(initialSelection.version) : chosenVersion;
  const selected = initialSelection ? detail.data?.file : data?.fileList.find(({ id }) => id === fileId);
  const selectedVersion = Number(version);
  const ready = selected?.id === fileId && Number.isSafeInteger(selectedVersion) && selectedVersion >= 1 && selectedVersion <= selected.version &&
    (!initialSelection || detail.data?.versions.some((item) => item.version === selectedVersion && /^[a-f0-9]{64}$/.test(item.contentSha256)));

  function clearSelectionResult() {
    setResult(undefined);
    setHandoff("");
    setCopied(false);
    setFailure("");
    setPermitted(false);
    frame?.cancel();
  }

  function openFolder(id: string | null) {
    clearSelectionResult();
    setFolder(id);
    setFileId("");
    setVersion("");
  }

  function selectFile(id: string) {
    clearSelectionResult();
    setFileId(id);
    const file = data?.fileList.find((candidate) => candidate.id === id);
    setVersion(file ? String(file.version) : "");
  }

  function requestForSelection(channel?: "embedded") {
    if (!ready) throw new Error("Select a stored file and version first.");
    const request = JSON.stringify({ action: "invoke", installationId: installation.id, actionId: action.id,
      input: { fileId, version: selectedVersion }, channel });
    if (command.current?.request !== request) command.current = { request, key: globalThis.crypto.randomUUID() };
    return command.current;
  }

  async function inspect({ request, key }: { request: string; key: string }) {
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: "POST", headers: {
        "Content-Type": "application/json", "Idempotency-Key": key,
      }, body: request });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to inspect this file version.");
      if (data.result?.fileId !== fileId || data.result?.version !== selectedVersion || !/^[a-f0-9]{64}$/.test(data.result?.contentSha256)) {
        throw new Error("The result does not match the selected version.");
      }
      setResult(data as FileAppResult);
      return data.result as FileAppResult["result"];
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to inspect this file version.");
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    clearSelectionResult();
    try {
      await inspect(requestForSelection());
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to inspect this file version.");
    }
  }

  function permit() {
    try {
      clearSelectionResult();
      const request = requestForSelection("embedded");
      if (!frame?.permit(() => { setPermitted(false); return inspect(request); })) throw new Error("The embedded app is not connected.");
      setPermitted(true);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to share this file version.");
    }
  }

  function prepareHandoff() {
    try {
      const { request, key } = requestForSelection();
      setHandoff([
        `POST ${new URL(endpoint, window.location.origin).href}`, "Authorization: Bearer <agent access key>",
        "Content-Type: application/json", `Idempotency-Key: ${key}`, "", JSON.stringify(JSON.parse(request), null, 2),
      ].join("\n"));
      setCopied(false);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to prepare the request.");
    }
  }

  return <section className="console-panel console-stack" aria-label={action.title}>
    <h3>{action.title}</h3>
    <p className="console-muted">{action.description}</p>
    {loading && <p role="status">Loading files…</p>}
    {(error || failure) && <p role="alert">{error || failure}</p>}
    {initialSelection && detail.data && !ready && <p role="alert">The selected file version is unavailable.</p>}
    {data && <>
      <div className="console-row">
        <p><strong>{data.folder?.name ?? "Files"}</strong></p>
        {data.folder && <button className="console-button console-button-secondary" type="button" disabled={busy} onClick={() => openFolder(data.folder?.parentFolderId ?? null)}>Up a folder</button>}
      </div>
      {data.folders.length > 0 && <div className="console-actions" aria-label="Folders">
        {data.folders.map(({ id, name }) => <button key={id} className="console-button console-button-secondary" type="button" disabled={busy} onClick={() => openFolder(id)}><Folder size={15} aria-hidden /> {name}</button>)}
      </div>}
      {data.fileList.length === 0 && <p className="console-muted">No files in this folder.</p>}
    </>}
    {(initialSelection ? ready : Boolean(data?.fileList.length)) && <form className="console-stack" onSubmit={run}>
        {initialSelection ? <p className="console-wrap"><strong>{selected?.name}</strong> · Version {selectedVersion}</p> : <div className="console-fields">
          <label>File<select aria-label="File" className="form-input" value={fileId} required disabled={busy} onChange={(event) => selectFile(event.target.value)}>
            <option value="">Select a file</option>
            {data?.fileList.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
          </select></label>
          <label>Version<input className="form-input" type="number" min="1" max={selected?.version} step="1" required value={version}
            disabled={!selected || busy} onChange={(event) => { clearSelectionResult(); setVersion(event.target.value); }} /></label>
        </div>}
        <div className="console-actions">
          <button className="console-button" disabled={!ready || busy}>{busy ? "Inspecting…" : action.title}</button>
          {installation.allowAgents && <button className="console-button console-button-secondary" type="button" disabled={!ready || busy} onClick={prepareHandoff}>Prepare agent request</button>}
          {frame?.connected && <button className="console-button console-button-secondary" type="button" disabled={!ready || busy}
            onClick={permitted ? clearSelectionResult : permit}>{permitted ? "Cancel selection sharing" : "Allow one embedded inspection"}</button>}
        </div>
        {permitted && frame?.connected && <p role="status">The app can read this version’s recorded digest once.</p>}
    </form>}
    {result && <div className="console-divider console-stack" role="status">
      <strong>{selected?.name ?? result.result.fileId} · Version {result.result.version}</strong>
      <div>Recorded SHA-256 <code className="console-hash">{result.result.contentSha256}</code></div>
      <p className="console-muted console-wrap">Operation {result.operationId} · Ledger block {result.evidence.sequence}</p>
    </div>}
    {handoff && <div className="console-divider console-stack">
      <label className="console-label">Agent request<textarea aria-label="Agent request" className="form-input" readOnly value={handoff} rows={9} spellCheck={false} /></label>
      <div className="console-actions"><button className="console-button console-button-secondary" type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(handoff); setCopied(true); }
        catch { setFailure("Select and copy the request from the text field."); }
      }}>Copy agent request</button>{copied && <span role="status">Copied.</span>}</div>
    </div>}
  </section>;
}
