"use client";

import { useRef, useState, type FormEvent } from "react";
import type { CapBACAuthorityToken } from "@/lib/identity/types";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { signingKeyFor, signCommitment } from "./commitment-signing";

type Choice = { id: string; name: string };
type Grants = { members: Choice[]; resources: Choice[]; manager: boolean; actorId: string; keys: { keyId: string; publicKeyHex: string }[];
  grants: { token: CapBACAuthorityToken; active: boolean; canRevoke: boolean }[] };

export function ScopeDelegations({ query, companyId }: { query: string; companyId: string }) {
  const endpoint = "/api/core/delegations?" + query;
  const { data, error, refresh } = useConsoleQuery<Grants>(endpoint);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const retry = useRef<{ body: string; key: string }>(null);
  const owned = data?.grants.filter(g => g.active && g.token.subjectActorId === data.actorId) ?? [];
  async function post(url: string, body: object, key?: string) {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(key && { "Idempotency-Key": key }) }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to save this change.");
    return result;
  }
  async function act(event: FormEvent<HTMLFormElement>, action: "issue" | "request" | "revoke", token?: CapBACAuthorityToken) {
    event.preventDefault();
    if (!data) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true); setMessage("");
    try {
      if (action === "issue") {
        const key = data.keys.find(item => item.keyId === fields.get("keyId"));
        const local = key && await signingKeyFor(companyId + "/" + data.actorId, key.publicKeyHex);
        if (!local || !key) throw new Error("Use the device holding your registered signing key.");
        const draft = await post(endpoint, { action: "prepare", subject: fields.get("subject"), resourceId: fields.get("resourceId"),
          amount: Number(fields.get("amount")), until: new Date(String(fields.get("until"))).toISOString(), depth: Number(fields.get("depth")),
          parent: fields.get("parent") || undefined, keyId: key.keyId });
        await post(endpoint, { action: "issue", token: { ...draft.token, signature: await signCommitment(local, draft.message) } });
      } else if (action === "revoke" && token) {
        await post(endpoint, { action, tokenId: token.tokenId, reason: fields.get("reason") });
      } else if (action === "request" && token) {
        const body = { action, delegationId: token.tokenId, resourceId: token.constraints.resourceIds![0], amount: Number(fields.get("amount")), reason: fields.get("reason") };
        const fingerprint = JSON.stringify([query, body]);
        if (retry.current?.body !== fingerprint) retry.current = { body: fingerprint, key: crypto.randomUUID() };
        await post("/api/core/operations?" + query, body, retry.current.key); retry.current = null;
      }
      await refresh(); form.reset();
      setMessage(action === "request" ? "Request sent for independent approval." : action === "issue" ? "Signed delegation issued." : "Delegation revoked.");
    } catch (failure) { setMessage(failure instanceof Error ? failure.message : "Could not complete the request."); }
    finally { setBusy(false); }
  }
  return <details className="console-panel console-stack"><summary>Delegated authority</summary>
    {(error || message) && <p role="status">{error || message}</p>}
    {data && <>
      {(data.manager || owned.some(g => g.token.delegationDepth > 0)) && (data.keys.length ? <form className="console-fields" onSubmit={e => void act(e, "issue")}>
        <label>Authority<select className="form-input" name="parent">{data.manager && <option value="">Scope manager</option>}
          {owned.filter(g => g.token.delegationDepth > 0).map(g => <option key={g.token.tokenId}>{g.token.tokenId}</option>)}</select></label>
        <label>Signing key<select className="form-input" name="keyId">{data.keys.map(k => <option key={k.keyId}>{k.keyId}</option>)}</select></label>
        <label>Recipient<select className="form-input" required name="subject"><option value="">Select a member</option>{data.members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        <label>Resource<select className="form-input" required name="resourceId"><option value="">Select a resource</option>{data.resources.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label>Maximum per request<input className="form-input" name="amount" required type="number" min="0.000000001" step="any"/></label>
        <label>Expires<input className="form-input" name="until" required type="datetime-local"/></label><label>Further delegation levels<input className="form-input" name="depth" type="number" required min={0} max={4} defaultValue={0}/></label>
        <button className="console-button" disabled={busy}>Sign and issue</button></form> : <p>Register a signing key in Commitments to issue a delegation.</p>)}
      {!data.grants.length && <p>No delegations in this scope.</p>}
      {data.grants.map(({ token, active, canRevoke }) => <div key={token.tokenId} className="console-stack">
        <strong>{token.subjectActorId} · {active ? "Active" : "Inactive"}</strong>
        <p className="console-wrap">{token.issuerActorId} delegated up to {token.constraints.maxAmount} of {token.constraints.resourceIds?.join(", ")} per request through {new Date(token.validUntil).toLocaleString()}.</p>
        <details><summary>Inspect signed token</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(token, null, 2)}</pre></details>
        {active && token.subjectActorId === data.actorId && <form className="console-fields" onSubmit={e => void act(e, "request", token)}>
          <label>Amount<input className="form-input" name="amount" type="number" min="0.000000001" step="any" max={token.constraints.maxAmount} required/></label><label>Purpose<input className="form-input" required name="reason" maxLength={500}/></label>
          <button className="console-button console-button-secondary" disabled={busy}>Request under delegation</button></form>}
        {active && canRevoke && <form className="console-fields" onSubmit={e => void act(e, "revoke", token)}>
          <label>Revocation reason<input className="form-input" required name="reason" maxLength={500}/></label><button className="console-button console-button-secondary" disabled={busy}>Revoke delegation</button></form>}
      </div>)}
    </>}
  </details>;
}
