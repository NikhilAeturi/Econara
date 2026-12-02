"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { Download, PenLine } from "lucide-react";
import { keyBindingMessage, keyReplacementMessage } from "@/lib/core/signing-message";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import type { BilateralCommitment, ContractFSMState } from "@/lib/contracts/types";
import { scopeParams } from "./ResourceGovernance";
import { createSigningKey, signingKeyFor, signCommitment } from "./commitment-signing";
import Modal from "@/components/Modal";

type Commitment = {
  id: string;
  title: string;
  terms: string;
  state: ContractFSMState;
  resourceName: string;
  contractHash: string;
  term: BilateralCommitment;
  parties: Array<{ name: string; role: string; signedAt?: string }>;
  signed?: { message: string; publicKey: string; role: "proposer" | "counterparty" };
  canActivate: boolean; canDispute: boolean; dispute?: { actorId: string; reason: string };
  canObserve: boolean; observations: { metric: string; value: number }[];
  serviceLevels: { id: string; metric: string; comparator: string; targetValue: number; description: string }[];
  canReissue: boolean;
  version: number;
  parentContractHash?: string;
  closedReason?: "withdrawn" | "declined" | "mutual_termination" | "deadline_expired" | "deadline_breached" | "sla_breached";
  completedAt?: string;
  canCancel: boolean;
  cancelAction?: "withdraw" | "decline";
  canAmend: boolean;
  canTerminate: boolean;
  proposal?: CommitmentProposal;
  replacementContractId?: string;
  replacesContractId?: string;
  evidenceOptions: Array<{ id: string; reason: string }>;
};
type CommitmentProposal = {
  id: string;
  kind: "amendment" | "termination";
  state: "draft" | "proposed";
  terms?: { title: string; terms: string; resourceId: string; amount: number; unit: string; dueDate: string };
  reason?: string;
  signed?: { message: string; publicKey: string; role: "proposer" | "counterparty" };
  canWithdraw: boolean;
};
type CommitmentData = {
  commitments: Commitment[];
  resources: Array<{ id: string; name: string; unit: string }>;
  amendmentResources?: Array<{ id: string; name: string; unit: string }>;
  counterparties: Array<{ actorId: string; name: string }>;
  canDraft: boolean;
  actorId: string;
  signingPublicKeys: string[];
  signingKeys: Array<{ keyId: string; publicKeyHex: string; validFrom: string }>;
};

const states: Record<ContractFSMState, string> = {
  draft: "Draft", proposed: "Awaiting countersignature", countersigned: "Signed by both parties",
  active: "Active", fulfilled: "Fulfilled", breached: "Breached", terminated: "Terminated", disputed: "Disputed", expired: "Expired",
};
const closureLabels = {
  withdrawn: "Withdrawn before both parties signed", declined: "Declined by the counterparty",
  mutual_termination: "Ended by mutual agreement", deadline_expired: "Deadline passed before activation",
  sla_breached: "Service level breached", deadline_breached: "Deadline passed with fulfillment outstanding",
};

const lifecycle = {
  draft_amendment: { title: "Draft an amendment", confirm: "Save amendment draft", success: "Amendment draft saved." },
  draft_termination: { title: "Propose termination", confirm: "Save termination draft", success: "Termination draft saved." },
  sign_proposal: { title: "Sign proposal", confirm: "Confirm proposal signature", success: "Proposal signature recorded." },
  withdraw_proposal: { title: "Withdraw proposal", confirm: "Confirm withdrawal", success: "Proposal withdrawn." },
  cancel: { title: "Close commitment offer", confirm: "Confirm closure", success: "Commitment closed." },
};
type LifecycleAction = keyof typeof lifecycle;

function dateInput(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

function ProposalTerms({ proposal, resource }: { proposal: CommitmentProposal; resource?: string }) {
  if (proposal.kind === "termination") return <p className="console-wrap">{proposal.reason}</p>;
  const terms = proposal.terms;
  if (!terms) return null;
  return <div className="console-stack">
    <p><strong>{terms.title}</strong></p>
    <p className="console-wrap">{terms.terms}</p>
    <p>{terms.amount.toLocaleString()} {terms.unit} of {resource ?? terms.resourceId} · Due <time dateTime={terms.dueDate}>{new Date(terms.dueDate).toLocaleString()}</time></p>
  </div>;
}

export function ScopeCommitments({ scope, focusId }: { scope: HierarchyScope; focusId?: string }) {
  const params = scopeParams(scope);
  const endpoint = `/api/core/commitments?${params}`;
  const { data, loading, error: loadError, refresh } = useConsoleQuery<CommitmentData>(endpoint, 15_000);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pendingSign, setPendingSign] = useState<Commitment>();
  const [pendingReissue, setPendingReissue] = useState<Commitment>();
  const [recoveringKey, setRecoveringKey] = useState(false);
  const [lifecycleDialog, setLifecycleDialog] = useState<{ action: LifecycleAction; commitment: Commitment }>();
  const identity = `${scope.companyId}/${data?.actorId}`;
  const scrollToFocus = useCallback((row: HTMLLIElement | null) => row?.scrollIntoView({ block: "nearest" }), []);

  const draftCommand = useRef<{ value: string; key: string }>(null);
  async function submit(url: string, body: object, accessKey?: string) {
    const headers = new Headers({ "Content-Type": "application/json" });
    const isDraft = "action" in body && body.action === "draft";
    if (isDraft) {
      const value = JSON.stringify([url, identity, body]);
      if (draftCommand.current?.value !== value) draftCommand.current = { value, key: crypto.randomUUID() };
      headers.set("Idempotency-Key", draftCommand.current.key);
    }
    if (accessKey) headers.set("Authorization", `Bearer ${accessKey}`);
    const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to save the commitment.");
    if (isDraft) draftCommand.current = null;
  }

  async function perform(message: string, action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
      setNotice(message);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to save the commitment.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function enableSigning() {
    if (!data) return;
    void perform("Signing key registered.", async () => {
      if (!crypto.subtle || !("indexedDB" in window)) throw new Error("Signing requires a secure browser with device storage.");
      const key = await createSigningKey(identity);
      const signature = await signCommitment(key, keyBindingMessage(scope.companyId, data.actorId, key.publicKey));
      await submit(`/api/core/signing-keys?${params}`, { publicKey: key.publicKey, signature });
    });
  }

  async function recoverKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const retired = data.signingKeys.find(({ keyId }) => keyId === fields.get("retiredKeyId"));
    const accessKey = String(fields.get("accessKey") ?? "").trim();
    if (!retired || !accessKey) return;
    if (await perform("Lost signing key revoked. This browser can sign new drafts.", async () => {
      if (!crypto.subtle || !("indexedDB" in window)) throw new Error("Signing requires a secure browser with device storage.");
      const key = await createSigningKey(identity, retired.keyId);
      const signature = await signCommitment(key, keyReplacementMessage(scope.companyId, data.actorId, retired.keyId, key.publicKey));
      await submit(`/api/core/signing-keys?${params}`, { action: "replace", retiredKeyId: retired.keyId, publicKey: key.publicKey, signature }, accessKey);
    })) setRecoveringKey(false);
  }

  async function reissue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingReissue) return;
    if (await perform("Replacement draft is ready for both parties to sign.", () =>
      submit(endpoint, { action: "reissue", contractId: pendingReissue.id }))) setPendingReissue(undefined);
  }

  async function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (await perform("Draft created.", async () => {
      const supplied = new Date(String(fields.get("dueDate")));
      if (!Number.isFinite(supplied.valueOf())) throw new Error("Enter a valid deadline.");
      await submit(endpoint, {
        escrowAmount: fields.get("escrowAmount") ? Number(fields.get("escrowAmount")) : undefined,
        serviceLevels: fields.get("threshold") ? [{ metric: fields.get("customMetric") ? "observed:" + fields.get("customMetric") : fields.get("metric"), comparator: fields.get("comparator"), targetValue: Number(fields.get("threshold")) }] : [],
        action: "draft", title: fields.get("title"), terms: fields.get("terms"),
        counterpartyId: fields.get("counterpartyId"), resourceId: fields.get("resourceId"),
        amount: Number(fields.get("amount")), dueDate: supplied.toISOString(),
      });
    })) form.reset();
  }

  async function sign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const request = pendingSign?.signed;
    if (!request || !pendingSign) return;
    if (await perform("Signature recorded.", async () => {
      const key = await signingKeyFor(identity, request.publicKey);
      if (!key) throw new Error("Open this commitment on the browser that holds its signing key, or replace the lost key.");
      await submit(endpoint, { action: "sign", contractId: pendingSign.id, signature: await signCommitment(key, request.message) });
    })) setPendingSign(undefined);
  }

  function openLifecycle(action: LifecycleAction, commitment: Commitment) {
    setError("");
    setLifecycleDialog({ action, commitment });
  }

  async function saveLifecycle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lifecycleDialog) return;
    const { action, commitment } = lifecycleDialog;
    const fields = new FormData(event.currentTarget);
    if (await perform(lifecycle[action].success, async () => {
      const contractId = commitment.id;
      const expectedVersion = commitment.version;
      if (action === "draft_amendment") {
        const deadline = new Date(String(fields.get("dueDate")));
        if (!Number.isFinite(deadline.valueOf())) throw new Error("Enter a valid deadline.");
        const originalDeadline = commitment.term.dueDate;
        const dueDate = deadline.valueOf() === Date.parse(dateInput(originalDeadline)) ? originalDeadline : deadline.toISOString();
        await submit(endpoint, { action, contractId, expectedVersion, title: fields.get("title"), terms: fields.get("terms"),
          resourceId: fields.get("resourceId"), amount: Number(fields.get("amount")), dueDate });
      } else if (action === "draft_termination") {
        await submit(endpoint, { action, contractId, expectedVersion, reason: fields.get("reason") });
      } else if (action === "cancel") {
        await submit(endpoint, { action, contractId });
      } else {
        if (!commitment.proposal) throw new Error("The proposal is unavailable. Refresh the commitment and try again.");
        const proposalId = commitment.proposal.id;
        if (action === "withdraw_proposal") await submit(endpoint, { action, contractId, proposalId });
        else {
          const signatureRequest = commitment.proposal.signed;
          const key = signatureRequest && await signingKeyFor(identity, signatureRequest.publicKey);
          if (!key || !signatureRequest) throw new Error("Open this proposal in the browser that holds its signing key.");
          await submit(endpoint, { action, contractId, proposalId, signature: await signCommitment(key, signatureRequest.message) });
        }
      }
    })) setLifecycleDialog(undefined);
  }

  const editing = lifecycleDialog?.commitment;
  const resources = data?.amendmentResources ?? data?.resources ?? [];
  const amendmentResources = editing && !resources.some(({ id }) => id === editing.term.resourceSpecification)
    ? [{ id: editing.term.resourceSpecification, name: editing.resourceName, unit: editing.term.quantity.unit }, ...resources]
    : resources;

  return <section className="console-panel console-stack">
    <div className="console-stack" style={{ gap: "0.25rem" }}>
      <h2>Commitments</h2>
      <p className="console-muted">
        Create bilateral agreements with optional escrowed capacity and measurable service levels. Both parties sign locally in their browser with Ed25519 keys.
      </p>
    </div>
    {(loadError || (!pendingSign && !pendingReissue && !recoveringKey && !lifecycleDialog && error)) && <p role="alert">{loadError || error}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status">Loading commitments…</p>}
    {data && <>
      {!data.signingPublicKeys.length && <div className="console-row project-banner-note">
        <p className="console-muted">Create a browser signing key once to draft, sign, and verify commitments here. Your private key stays in this browser.</p>
        <button type="button" className="console-button console-button-secondary" onClick={enableSigning} disabled={busy}><PenLine size={15} aria-hidden /> Enable signing</button>
      </div>}
      {data.signingKeys.length > 0 && <div className="console-row">
        <p className="console-muted">{data.signingKeys.length} active signing {data.signingKeys.length === 1 ? "key" : "keys"}</p>
        <button type="button" className="console-button console-button-secondary" disabled={busy}
          onClick={() => { setError(""); setRecoveringKey(true); }}>Replace lost signing key</button>
      </div>}
      {data.canDraft && data.signingPublicKeys.length > 0 && <>
        {!data.counterparties.length && <p className="console-muted">A second actor in this scope needs a signing key before you can draft a bilateral commitment. Ask a teammate in this scope to open Commitments and click Enable signing.</p>}
        {data.counterparties.length > 0 && data.resources.length > 0 && <details className="console-disclosure">
          <summary>Draft a commitment</summary>
          <form className="console-stack" onSubmit={createDraft}>
            <div className="console-fields">
              <label>Title<input className="form-input" name="title" maxLength={120} required /></label>
              <label>Other party<select className="form-input" name="counterpartyId" required>
                {data.counterparties.map(({ actorId, name }) => <option key={actorId} value={actorId}>{name}</option>)}
              </select></label>
            </div>
            <div className="console-fields">
              <label>Resource<select className="form-input" name="resourceId" required>
                {data.resources.map(({ id, name, unit }) => <option key={id} value={id}>{name} ({unit})</option>)}
              </select></label>
              <label>Amount<input className="form-input" name="amount" type="number" min="0.000000001" step="any" required /></label>
              <label>Capacity held until completion (optional)<input className="form-input" type="number" min="0.000000001" step="any" name="escrowAmount"/></label>
              <label>Service metric<select className="form-input" name="metric"><option value="fulfillmentMinutes">Request-to-fulfillment minutes</option><option value="amount">Fulfilled amount</option></select></label>
              <label>Custom measurement name (optional, confirmed by the other party)<input className="form-input" name="customMetric" pattern="[a-zA-Z][a-zA-Z0-9_\-]{0,48}" /></label>
              <label>Comparison<select name="comparator" className="form-input"><option value="lte">At most</option><option value="gte">At least</option><option value="eq">Exactly</option></select></label>
              <label>Service threshold (optional)<input className="form-input" type="number" name="threshold" min="0" step="any"/></label>
              <label>Due in your time zone<input className="form-input" name="dueDate" type="datetime-local" required /></label>
            </div>
            <label className="console-label">Terms<textarea className="form-input" name="terms" rows={3} maxLength={1500} required /></label>
            <div><button className="console-button" disabled={busy}>Save draft</button></div>
          </form>
        </details>}
      </>}
      {data.commitments.length === 0 ? <p className="console-muted">No commitments in this scope.</p> :
        <ul className="console-list console-operations">
          {data.commitments.map((commitment) => <li key={commitment.id} id={commitment.id} className="console-stack"
            ref={commitment.id === focusId ? scrollToFocus : undefined}>
            <div className="console-row">
              <div><h3>{commitment.title}</h3><p className="console-muted">
                {commitment.term.quantity.amount.toLocaleString()} {commitment.term.quantity.unit} of {commitment.resourceName}
                {commitment.version > 1 && ` · Version ${commitment.version}`}
              </p></div>
              <span className="console-status" data-state={commitment.state}>{commitment.replacementContractId ? "Reissued" : states[commitment.state]}</span>
            </div>
            <p className="console-wrap">{commitment.terms}</p>
            <p className="console-muted">Due <time dateTime={commitment.term.dueDate}>{new Date(commitment.term.dueDate).toLocaleString()}</time>
              {" · "}{commitment.parties.map((party) => party.signedAt ? `${party.name} signed` : party.name).join(" · ")}</p>
            {commitment.closedReason && <p className="console-muted">{closureLabels[commitment.closedReason]}</p>}
            <div className="console-actions">
              <a className="console-button console-button-secondary" download href={`${endpoint}&evidence=${encodeURIComponent(commitment.id)}`}><Download size={15} aria-hidden /> Evidence</a>
              {commitment.replacementContractId && <a href={`#${commitment.replacementContractId}`}>Replacement draft</a>}
              {commitment.replacesContractId && <a href={`#${commitment.replacesContractId}`}>Original commitment</a>}
              {commitment.canReissue && <button type="button" className="console-button console-button-secondary" disabled={busy}
                onClick={() => { setError(""); setPendingReissue(commitment); }}>Reissue draft</button>}
              {commitment.signed && <button className="console-button" type="button" disabled={busy}
                onClick={() => { setError(""); setPendingSign(commitment); }}>{commitment.signed.role === "proposer" ? "Sign and send" : "Countersign"}</button>}
              {commitment.canActivate && <button className="console-button" type="button" disabled={busy}
                onClick={() => void perform("Commitment activated.", () => submit(endpoint, { action: "activate", contractId: commitment.id }))}>Activate</button>}
              {commitment.canCancel && <button className="console-button console-button-secondary" type="button" disabled={busy}
                onClick={() => openLifecycle("cancel", commitment)}>{commitment.cancelAction === "decline" ? "Decline offer" : "Withdraw draft"}</button>}
              {commitment.canAmend && <button className="console-button console-button-secondary" type="button" disabled={busy}
                onClick={() => openLifecycle("draft_amendment", commitment)}>Draft amendment</button>}
              {commitment.canTerminate && <button className="console-button console-button-secondary" type="button" disabled={busy}
                onClick={() => openLifecycle("draft_termination", commitment)}>Propose termination</button>}
            </div>
            {commitment.proposal && <div className="console-divider console-stack">
              <div className="console-row">
                <h4>{commitment.proposal.kind === "amendment" ? "Amendment proposal" : "Termination proposal"}</h4>
                <span className="console-status">{commitment.proposal.state === "draft" ? "Awaiting first signature" : "Awaiting countersignature"}</span>
              </div>
              <ProposalTerms proposal={commitment.proposal} resource={resources.find(({ id }) => id === commitment.proposal?.terms?.resourceId)?.name} />
              <div className="console-actions">
                {commitment.proposal.signed && <button type="button" className="console-button" disabled={busy}
                  onClick={() => openLifecycle("sign_proposal", commitment)}>{commitment.proposal.state === "draft" ? "Sign proposal" : "Countersign proposal"}</button>}
                {commitment.proposal.canWithdraw && <button type="button" className="console-button console-button-secondary" disabled={busy}
                  onClick={() => openLifecycle("withdraw_proposal", commitment)}>Withdraw proposal</button>}
              </div>
            </div>}
            <CommitmentConditions commitment={commitment}/>
            {commitment.canObserve && commitment.serviceLevels.filter(rule => rule.metric.startsWith("observed:") &&
              !commitment.observations.some(value => value.metric === rule.metric)).map(rule => <form className="console-fields" key={rule.id} onSubmit={event => {
              event.preventDefault(); const fields = new FormData(event.currentTarget);
              const selected = data.signingKeys.find(key => key.keyId === fields.get("keyId"));
              void perform("Measurement signed.", async () => {
                const key = selected && await signingKeyFor(identity, selected.publicKeyHex);
                if (!key || !selected) throw new Error("Use the device holding this signing key.");
                const body = { contractId: commitment.id, metric: rule.metric, value: Number(fields.get("value")), keyId: selected.keyId };
                const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action: "prepare_observation" }) });
                const result = await res.json(); if (!res.ok) throw new Error(result.error || "Unable to prepare measurement.");
                await submit(endpoint, { ...body, action: "observe", signature: await signCommitment(key, result.message) });
              });
            }}><label>Observed {rule.description}<input className="form-input" name="value" type="number" step="any" required/></label>
              <label>Signing key<select className="form-input" name="keyId">{data.signingKeys.map(key => <option key={key.keyId}>{key.keyId}</option>)}</select></label>
              <button className="console-button console-button-secondary" disabled={busy}>Sign measurement</button></form>)}
            {commitment.dispute && <p className="console-wrap">Dispute reason · {commitment.dispute.reason}</p>}
            {commitment.canDispute && <details><summary>Dispute commitment</summary><form className="console-fields" onSubmit={event => {
              event.preventDefault(); const reason = new FormData(event.currentTarget).get("reason");
              void perform("Dispute recorded.", () => submit(endpoint, { action: "dispute", contractId: commitment.id, reason }));
            }}><label>Reason<textarea className="form-input" name="reason" required maxLength={500}/></label><button className="console-button console-button-secondary" disabled={busy}>Open dispute</button></form></details>}
            {commitment.evidenceOptions.length > 0 && <form className="console-fields" onSubmit={(event) => {
              event.preventDefault();
              const operationId = new FormData(event.currentTarget).get("operationId");
              void perform("Evidence evaluated.", () => submit(endpoint, { action: "fulfill", contractId: commitment.id, operationId }));
            }}>
              <label>Completed resource operation<select className="form-input" name="operationId" required>
                <CommitmentConditions commitment={commitment}/>
            {commitment.canObserve && commitment.serviceLevels.filter(rule => rule.metric.startsWith("observed:") &&
              !commitment.observations.some(value => value.metric === rule.metric)).map(rule => <form className="console-fields" key={rule.id} onSubmit={event => {
              event.preventDefault(); const fields = new FormData(event.currentTarget);
              const selected = data.signingKeys.find(key => key.keyId === fields.get("keyId"));
              void perform("Measurement signed.", async () => {
                const key = selected && await signingKeyFor(identity, selected.publicKeyHex);
                if (!key || !selected) throw new Error("Use the device holding this signing key.");
                const body = { contractId: commitment.id, metric: rule.metric, value: Number(fields.get("value")), keyId: selected.keyId };
                const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action: "prepare_observation" }) });
                const result = await res.json(); if (!res.ok) throw new Error(result.error || "Unable to prepare measurement.");
                await submit(endpoint, { ...body, action: "observe", signature: await signCommitment(key, result.message) });
              });
            }}><label>Observed {rule.description}<input className="form-input" name="value" type="number" step="any" required/></label>
              <label>Signing key<select className="form-input" name="keyId">{data.signingKeys.map(key => <option key={key.keyId}>{key.keyId}</option>)}</select></label>
              <button className="console-button console-button-secondary" disabled={busy}>Sign measurement</button></form>)}
            {commitment.dispute && <p className="console-wrap">Dispute reason · {commitment.dispute.reason}</p>}
            {commitment.canDispute && <details><summary>Dispute commitment</summary><form className="console-fields" onSubmit={event => {
              event.preventDefault(); const reason = new FormData(event.currentTarget).get("reason");
              void perform("Dispute recorded.", () => submit(endpoint, { action: "dispute", contractId: commitment.id, reason }));
            }}><label>Reason<textarea className="form-input" name="reason" required maxLength={500}/></label><button className="console-button console-button-secondary" disabled={busy}>Open dispute</button></form></details>}
            {commitment.evidenceOptions.map(({ id, reason }) => <option key={id} value={id}>{reason}</option>)}</select></label>
              <button className="console-button" disabled={busy}>Submit proof</button>
            </form>}
          </li>)}
        </ul>}
    </>}
    {lifecycleDialog && editing && <Modal title={lifecycle[lifecycleDialog.action].title} onClose={() => { if (!busy) setLifecycleDialog(undefined); }}>
      <form className="console-stack" onSubmit={saveLifecycle}>
        <p><strong>{editing.title}</strong></p>
        {lifecycleDialog.action === "draft_amendment" && <>
          <p className="console-muted">Version {editing.version} continues to apply until both parties sign.</p>
          <label className="console-label">Title<input className="form-input" name="title" defaultValue={editing.title} maxLength={120} required /></label>
          <div className="console-fields">
            <label>Resource<select className="form-input" name="resourceId" defaultValue={editing.term.resourceSpecification} required>
              {amendmentResources.map(({ id, name, unit }) => <option key={id} value={id}>{name} ({unit})</option>)}
            </select></label>
            <label>Amount<input className="form-input" name="amount" type="number" min="0.000000001" step="any" defaultValue={editing.term.quantity.amount} required /></label>
          </div>
          <label className="console-label">Due in your time zone<input className="form-input" name="dueDate" type="datetime-local" step="1" defaultValue={dateInput(editing.term.dueDate)} required /></label>
          <label className="console-label">Terms<textarea className="form-input" name="terms" rows={3} maxLength={1500} defaultValue={editing.terms} required /></label>
        </>}
        {lifecycleDialog.action === "draft_termination" && <>
          <p>Both parties must sign to end this commitment.</p>
          <label className="console-label">Reason<textarea className="form-input" name="reason" maxLength={500} rows={3} required /></label>
        </>}
        {lifecycleDialog.action === "sign_proposal" && editing.proposal && <>
          <p>{editing.proposal.state === "draft" ? "The other party will review this proposal after you sign." :
            editing.proposal.kind === "amendment" ? "Your signature puts these amended terms into effect." : "Your signature ends the commitment."}</p>
          <ProposalTerms proposal={editing.proposal} resource={amendmentResources.find(({ id }) => id === editing.proposal?.terms?.resourceId)?.name} />
        </>}
        {lifecycleDialog.action === "withdraw_proposal" && <p>The proposal will close and the current commitment terms will still apply.</p>}
        {lifecycleDialog.action === "cancel" && <p>This closes the offer and preserves any signatures already recorded.</p>}
        {error && <p role="alert">{error}</p>}
        <div><button className="console-button" disabled={busy}>{busy ? "Saving…" : lifecycle[lifecycleDialog.action].confirm}</button></div>
      </form>
    </Modal>}
    {recoveringKey && data && <Modal title="Replace lost signing key" onClose={() => { if (!busy) setRecoveringKey(false); }}>
      <form className="console-stack" onSubmit={recoverKey}>
        <p>The lost key will be revoked. Pending commitments that use it can be reissued for both parties to sign.</p>
        <label className="console-label">Lost key<select className="form-input" name="retiredKeyId" required>
          {data.signingKeys.map(({ keyId, validFrom, publicKeyHex }) => <option key={keyId} value={keyId}>
            {new Date(validFrom).toLocaleDateString()} · {publicKeyHex.slice(0, 12)}
          </option>)}
        </select></label>
        <label className="console-label">Current access key<input name="accessKey" type="password" className="form-input" autoComplete="current-password" required /></label>
        {error && <p role="alert">{error}</p>}
        <div><button className="console-button" disabled={busy}>{busy ? "Replacing…" : "Confirm key replacement"}</button></div>
      </form>
    </Modal>}
    {pendingReissue && <Modal title="Reissue commitment draft" onClose={() => { if (!busy) setPendingReissue(undefined); }}>
      <form className="console-stack" onSubmit={reissue}>
        <p><strong>{pendingReissue.title}</strong></p>
        <p>The current draft and its signatures stay in the evidence record. Both parties sign a new draft with the same terms.</p>
        {error && <p role="alert">{error}</p>}
        <div><button className="console-button" disabled={busy}>{busy ? "Reissuing…" : "Confirm reissue"}</button></div>
      </form>
    </Modal>}
    {pendingSign && <Modal title={pendingSign.signed?.role === "proposer" ? "Sign and send commitment" : "Countersign commitment"} onClose={() => { if (!busy) setPendingSign(undefined); }}>
      <form className="console-stack" onSubmit={sign}>
        <p><strong>{pendingSign.title}</strong></p><p className="console-wrap">{pendingSign.terms}</p>
        <p>{pendingSign.term.quantity.amount.toLocaleString()} {pendingSign.term.quantity.unit} of {pendingSign.resourceName} · Due {new Date(pendingSign.term.dueDate).toLocaleString()}</p>
        <CommitmentConditions commitment={pendingSign}/>
        <p className="console-muted">Contract hash <code className="console-wrap">{pendingSign.contractHash}</code></p>
        {error && <p role="alert">{error}</p>}
        <div><button className="console-button" disabled={busy}>{busy ? "Signing…" : "Confirm signature"}</button></div>
      </form>
    </Modal>}
  </section>;
}

function CommitmentConditions({ commitment }: { commitment: Commitment }) {
  return <>
    {commitment.term.escrowRequired && <p>Collateral · {commitment.term.escrowRequired.amount} units of {commitment.term.escrowRequired.resourceId}</p>}
    {commitment.observations?.map(obs => <p key={obs.metric}>Signed measurement · {obs.metric.slice(9)} · {obs.value}</p>)}
    {commitment.serviceLevels?.map(rule => <p key={rule.id}>{rule.description} · {({ lte: "at most", gte: "at least", eq: "exactly" } as Record<string, string>)[rule.comparator]} {rule.targetValue}</p>)}
  </>;
}
