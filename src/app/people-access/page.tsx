"use client";

import { useState, type FormEvent } from "react";
import { KeyRound, Plus, UserRound } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { CredentialSecret } from "@/components/console/CredentialSecret";

type Member = { actorId: string; name: string; category: "human" | "agent"; roles: string[]; offboardedAt?: string };
type Binding = { actorId: string; roleId: string; bindingId: string; scope: { workspaceId?: string; projectId?: string } };
type Credential = { id: string; actorId: string; label: string; expiresAt: string; revokedAt?: string; replacedBy?: string };
type Invitation = { id: string; actorId: string; purpose: "onboard" | "recover"; expiresAt: string; revokedAt?: string; redeemedAt?: string };
type AccessData = {
  members: Member[];
  bindings: Binding[];
  credentials: Credential[];
  invitations: Invitation[];
  roles: Array<{ id: string; name: string }>;
};

export default function PeopleAccessPage() {
  const { activeCompanyId, permissions, loading, error } = useHierarchy();
  return <div className="console-page console-stack">
    <header><h1>People & access</h1><p className="console-muted">Manage identities, scoped roles, and access keys.</p></header>
    {loading && <p role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !permissions.administer && <p className="console-panel">Company administrators manage access.</p>}
    {activeCompanyId && permissions.administer && <AccessConsole key={activeCompanyId} companyId={activeCompanyId} />}
  </div>;
}

function AccessConsole({ companyId }: { companyId: string }) {
  const { workspaces, projects } = useHierarchy();
  const url = `/api/core/access?companyId=${encodeURIComponent(companyId)}`;
  const { data, loading, error: loadError, refresh } = useConsoleQuery<AccessData>(url);
  const [selected, setSelected] = useState("");
  const [scopeId, setScopeId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [rawKey, setRawKey] = useState("");
  const [rawInvite, setRawInvite] = useState("");
  const [pendingKey, setPendingKey] = useState<{ id: string; action: "rotate_key" | "revoke_key" }>();
  const [pendingRecovery, setPendingRecovery] = useState(false);
  const [pendingOffboard, setPendingOffboard] = useState(false);
  const member = data?.members.find(({ actorId }) => actorId === selected) ?? data?.members[0];
  const scopes = [
    { id: "", label: "Company", params: "" },
    ...workspaces.map(({ id, name }) => ({ id, label: name, params: `&workspaceId=${encodeURIComponent(id)}` })),
    ...projects.map(({ id, name, workspaceId }) => ({
      id, label: `${workspaces.find((workspace) => workspace.id === workspaceId)?.name} / ${name}`,
      params: `&workspaceId=${encodeURIComponent(workspaceId)}&projectId=${encodeURIComponent(id)}`,
    })),
  ];
  const selectedScope = scopes.find(({ id }) => id === scopeId) ?? scopes[0];
  const roles = selectedScope.id
    ? data?.bindings.filter((binding) => binding.actorId === member?.actorId &&
      (binding.scope.projectId ?? binding.scope.workspaceId) === selectedScope.id).map(({ roleId }) => roleId) ?? []
    : member?.roles ?? [];
  const availableRoles = data?.roles.filter(({ id }) =>
    !roles.includes(id) && (id !== "role:admin" || (!selectedScope.id && member?.category === "human")))
    .filter(({ id }) => member?.category !== "agent" || id !== "role:core:approver") ?? [];

  async function update(body: object, success: string, params = "") {
    setBusy(true);
    setError("");
    setNotice("");
    setRawKey("");
    setRawInvite("");
    try {
      const response = await fetch(url + params, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update access.");
      if (result.key) setRawKey(result.key);
      if (result.token) setRawInvite(`${window.location.origin}/sign-in#invite=${encodeURIComponent(result.token)}`);
      if (result.member) {
        setSelected(result.member.actorId);
        setScopeId("");
      }
      await refresh();
      setNotice(success);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update access.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (await update({ action: "create_actor", name: fields.get("name"), kind: fields.get("kind") }, "Identity created.")) form.reset();
  }

  async function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    await update({ action: "grant_role", actorId: member?.actorId, roleId: fields.get("roleId") }, "Role assigned.", selectedScope.params);
  }

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (await update({ action: "issue_key", actorId: member?.actorId, label: fields.get("label") }, "Access key issued.")) form.reset();
  }

  const credentials = data?.credentials.filter((credential) => credential.actorId === member?.actorId) ?? [];
  const canChange = !member?.offboardedAt && (!member?.roles.includes("role:admin") || Boolean(data?.roles.some(({ id }) => id === "role:admin")));
  const invitations = data?.invitations.filter((invitation) => invitation.actorId === member?.actorId) ?? [];
  const pendingInvite = invitations.find(({ revokedAt, redeemedAt, expiresAt }) => !revokedAt && !redeemedAt && Date.parse(expiresAt) > Date.now());
  const hasActiveKey = credentials.some(({ revokedAt, expiresAt }) => !revokedAt && Date.parse(expiresAt) > Date.now());

  return <div className="console-stack">
    {(error || loadError) && <p role="alert">{error || loadError}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status">Loading access…</p>}
    {data && <>
      <section className="console-panel console-stack">
        <div className="console-row"><h2>Identities</h2><UserRound size={18} aria-hidden /></div>
        <form className="console-fields" onSubmit={addMember}>
          <label>Display name<input className="form-input" name="name" required maxLength={120} /></label>
          <label>Identity type<select className="form-input" name="kind"><option value="human">Person</option><option value="agent">Agent</option></select></label>
          <button className="console-button" disabled={busy}><Plus size={15} aria-hidden /> Add identity</button>
        </form>
        {member ? <label className="console-label">Manage identity<select className="form-input" value={member.actorId} disabled={busy} onChange={(event) => {
          setSelected(event.target.value);
          setRawKey("");
          setRawInvite("");
          setNotice("");
          setError("");
          setPendingKey(undefined);
          setPendingRecovery(false);
          setPendingOffboard(false);
        }}>
          {data.members.map(({ actorId, name, category, offboardedAt }) => <option key={actorId} value={actorId}>{name} · {category === "human" ? "Person" : "Agent"}{offboardedAt ? " · Offboarded" : ""}</option>)}
        </select></label> : <p className="console-muted">No people or agents have been added.</p>}
      </section>
      {member && <>
        {member.offboardedAt && <p className="console-panel">{member.name} was offboarded on {new Date(member.offboardedAt).toLocaleDateString()}.</p>}
        {member.category === "human" && !member.offboardedAt && <section className="console-panel console-stack">
          <h2>Invitation for {member.name}</h2>
          {pendingInvite && <p className="console-muted">{pendingInvite.purpose === "recover" ? "Recovery invitation" : "Invitation"} expires {new Date(pendingInvite.expiresAt).toLocaleString()}.</p>}
          {canChange && <div className="console-actions">
            {hasActiveKey ? <button className="console-button console-button-secondary" type="button" disabled={busy || pendingRecovery} onClick={() => setPendingRecovery(true)}>Recover account access</button>
              : <button className="console-button" type="button" disabled={busy} onClick={() => void update({ action: "invite", actorId: member.actorId }, "Invitation link created.")}>{pendingInvite ? "Replace invitation" : "Create invitation"}</button>}
            {pendingInvite && <button className="console-button console-button-secondary" type="button" disabled={busy} onClick={() => void update({ action: "revoke_invite", inviteId: pendingInvite.id }, "Invitation revoked.")}>Revoke invitation</button>}
          </div>}
          {canChange && pendingRecovery && <div className="console-stack">
            <p>Creating a recovery invitation revokes this person’s current access keys and signs them out on every device. Their roles stay assigned.</p>
            <div className="console-actions">
              <button className="console-button console-button-secondary" type="button" disabled={busy} onClick={() => setPendingRecovery(false)}>Cancel</button>
              <button className="console-button" type="button" disabled={busy} onClick={async () => {
                if (await update({ action: "invite", actorId: member.actorId, purpose: "recover" }, "Recovery invitation created. Previous access was revoked.")) setPendingRecovery(false);
              }}>Create recovery invitation</button>
            </div>
          </div>}
          {rawInvite && <CredentialSecret key={rawInvite} value={rawInvite} label="Share privately. This link works once and expires in 24 hours." copyLabel="Copy invitation link" onHide={() => setRawInvite("")} />}
        </section>}
        <section className="console-panel console-stack">
          <h2>Roles for {member.name}</h2>
          <label className="console-label">Scope<select className="form-input" value={selectedScope.id} disabled={busy} onChange={(event) => setScopeId(event.target.value)}>
            {scopes.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          {roles.length === 0 ? <p className="console-muted">No roles assigned directly in this scope.</p> :
            <ul className="console-list">{roles.map((roleId) => <li key={roleId} className="console-row">
              <span>{data.roles.find(({ id }) => id === roleId)?.name ?? roleId}</span>
              {canChange && data.roles.some(({ id }) => id === roleId) && <button className="console-button console-button-secondary" type="button" disabled={busy}
                onClick={() => void update({ action: "revoke_role", actorId: member.actorId, roleId }, "Role removed.", selectedScope.params)}>Remove role</button>}
            </li>)}</ul>}
          {canChange && availableRoles.length > 0 && <form className="console-fields" onSubmit={grant}>
            <label>Role<select name="roleId" className="form-input" required>
              {availableRoles.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
            </select></label>
            <button className="console-button" disabled={busy}>Assign role</button>
          </form>}
          {projects.some(({ id }) => id === selectedScope.id) && <p className="console-muted">Project permissions are limited by the identity’s workspace permissions.</p>}
        </section>
        <section className="console-panel console-stack">
          <div className="console-row"><h2>Access keys for {member.name}</h2><KeyRound size={18} aria-hidden /></div>
          <p className="console-muted">{member.category === "human" ? "People use a personal access key to sign in." : "Agents send their access key as an Authorization bearer credential."}</p>
          {canChange && <form className="console-fields" onSubmit={issue}>
            <label>Key label<input className="form-input" name="label" required maxLength={100} /></label>
            <button className="console-button" disabled={busy}>Issue key</button>
          </form>}
          {rawKey && <CredentialSecret key={rawKey} value={rawKey} label="Save this key now. It is shown once." copyLabel="Copy key" onHide={() => setRawKey("")} />}
          {credentials.length === 0 ? <p className="console-muted">No keys issued.</p> : <ul className="console-list">
            {credentials.map((credential) => {
              const expired = Date.parse(credential.expiresAt) <= Date.now();
              return (
              <li key={credential.id} className="console-row">
                <div><strong>{credential.label}</strong><p className="console-muted">{credential.replacedBy ? "Rotated" : credential.revokedAt ? "Revoked" : expired ? "Expired" : `Expires ${new Date(credential.expiresAt).toLocaleDateString()}`}</p></div>
                {canChange && !credential.revokedAt && !expired && (pendingKey?.id === credential.id ? <div className="console-actions">
                  <button type="button" className="console-button console-button-secondary" onClick={() => setPendingKey(undefined)}>Cancel</button>
                  <button type="button" className="console-button" disabled={busy} onClick={async () => {
                    if (await update({ action: pendingKey.action, credentialId: credential.id }, pendingKey.action === "rotate_key" ? "Key rotated. The previous key and its sessions were revoked." : "Access key and its sessions revoked.")) setPendingKey(undefined);
                  }}>{pendingKey.action === "rotate_key" ? "Confirm rotation" : "Confirm revoke"}</button>
                </div> : <div className="console-actions">
                  <button className="console-button console-button-secondary" type="button" disabled={busy} onClick={() => setPendingKey({ id: credential.id, action: "rotate_key" })}>Rotate key</button>
                  <button className="console-button console-button-secondary" type="button" disabled={busy} onClick={() => setPendingKey({ id: credential.id, action: "revoke_key" })}>Revoke key</button>
                </div>)}
              </li>
            ); })}
          </ul>}
        </section>
        {canChange && <section className="console-panel console-stack">
          <h2>Offboarding</h2>
          <p className="console-muted">Offboarding revokes all access, sessions, pending invitations, and role assignments for this identity.</p>
          <div className="console-actions">
            {pendingOffboard ? <>
              <button className="console-button console-button-secondary" type="button" disabled={busy} onClick={() => setPendingOffboard(false)}>Cancel</button>
              <button className="console-button" type="button" disabled={busy} onClick={async () => {
                if (await update({ action: "offboard", actorId: member.actorId }, "Identity offboarded.")) setPendingOffboard(false);
              }}>Confirm offboarding</button>
            </> : <button className="console-button console-button-secondary" type="button" disabled={busy} onClick={() => setPendingOffboard(true)}>Offboard identity</button>}
          </div>
        </section>}
      </>}
    </>}
  </div>;
}
