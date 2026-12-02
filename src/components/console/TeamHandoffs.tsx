"use client";

import { useRef, useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Plus } from "lucide-react";
import Modal from "@/components/Modal";
import { useCapBACAuth } from "@/context/CapBACAuthContext";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { handoffNextStepLimit, handoffPageSize, type HandoffPerson, type TeamHandoff } from "@/lib/core/handoff-types";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import { scopeParams } from "./ResourceGovernance";

type HandoffList = {
  handoffs?: TeamHandoff[];
  handoff?: TeamHandoff;
  total?: number;
  actorId: string;
  canCreate: boolean;
};
const statuses = { open: "Open", completed: "Completed", cancelled: "Cancelled" } as const;

export function TeamHandoffs({ scope }: { scope: HierarchyScope }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { operator } = useCapBACAuth();
  const [open, setOpen] = useState(false);
  const focused = search.get("handoffId");

  function leaveFocusedView(showAll: boolean) {
    setOpen(showAll);
    if (!focused) return;
    const params = new URLSearchParams(search);
    params.delete("handoffId");
    router.replace(params.size ? `${pathname}?${params}` : pathname, { scroll: false });
  }

  if (scope.level === "company") return null;
  return <>
    <button type="button" className="console-button console-button-secondary" onClick={() => setOpen(true)}>
      <ArrowRight size={15} aria-hidden /> Team handoffs
    </button>
    {(open || focused) && <HandoffDialog key={focused ?? "all"} scope={scope} focused={focused} isOperator={operator}
      close={() => leaveFocusedView(false)} showAll={() => leaveFocusedView(true)} />}
  </>;
}

function HandoffDialog({ scope, focused, isOperator, close, showAll }: {
  scope: HierarchyScope;
  focused: string | null;
  isOperator: boolean;
  close: () => void;
  showAll: () => void;
}) {
  const endpoint = `/api/core/handoffs?${scopeParams(scope)}`;
  const [history, setHistory] = useState(false);
  const [page, setPage] = useState(1);
  const [composing, setComposing] = useState(false);
  const [working, setWorking] = useState(false);
  const [confirmation, setConfirmation] = useState<TeamHandoff>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const requestKey = useRef<{ command: string; key: string }>(null);

  const list = useConsoleQuery<HandoffList>(focused
    ? `${endpoint}&id=${encodeURIComponent(focused)}`
    : `${endpoint}&page=${page}${history ? "" : "&status=open"}`, 10_000);
  const people = useConsoleQuery<{ recipients: HandoffPerson[] }>(composing ? `${endpoint}&recipients=true` : undefined);
  const rows = list.data?.handoff ? [list.data.handoff] : list.data?.handoffs;
  const total = list.data?.total ?? 0;

  async function change(payload: object, success: string) {
    const command = JSON.stringify(payload);
    if (requestKey.current?.command !== command) requestKey.current = { command, key: crypto.randomUUID() };
    setWorking(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", body: command,
        headers: { "Content-Type": "application/json", "Idempotency-Key": requestKey.current.key },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The handoff could not be saved.");
      requestKey.current = null;
      setMessage(success);
      if (!focused && page > 1) setPage(1);
      else await list.refresh();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The handoff could not be saved.");
      return false;
    } finally {
      setWorking(false);
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (await change({
      action: "create", recipientId: data.get("recipient"), nextStep: String(data.get("nextStep") ?? "").trim(),
    }, "Handoff sent.")) setComposing(false);
  }

  return <Modal title="Team handoffs" onClose={() => { if (!working) close(); }}>
    <div className="console-stack">
      {isOperator && (
        <p className="console-muted">
          You are signed in with the instance operator key. Sign in as a named team member (created in People &amp; access) to send or complete personal handoffs.
        </p>
      )}
      <div className="console-actions">
        {focused
          ? <button type="button" className="console-button console-button-secondary" disabled={working} onClick={showAll}>All handoffs</button>
          : <>
            {list.data?.canCreate && !composing && <button type="button" className="console-button" onClick={() => setComposing(true)}>
              <Plus size={15} aria-hidden /> New handoff
            </button>}
            <button type="button" className="console-button console-button-secondary" disabled={working} aria-pressed={history}
              onClick={() => { setHistory(!history); setPage(1); }}>{history ? "Show open only" : "Show history"}</button>
          </>}
      </div>
      {composing && <form className="console-stack console-divider" onSubmit={create}>
        {people.loading && <p role="status">Loading teammates…</p>}
        {people.error && <p role="alert">{people.error}</p>}
        {people.data?.recipients.length === 0 && <p className="console-muted">Invite or grant scope access to a teammate before sending a handoff.</p>}
        {Boolean(people.data?.recipients.length) && <>
          <label className="console-label">Send to
            <select className="form-input" name="recipient" defaultValue="" required>
              <option value="" disabled>Choose a teammate</option>
              {people.data?.recipients.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="console-label">Next step
            <textarea className="form-input" name="nextStep" rows={3} maxLength={handoffNextStepLimit} required />
          </label>
        </>}
        <div className="console-actions">
          {Boolean(people.data?.recipients.length) && <button type="submit" className="console-button" disabled={working}>
            {working ? "Sending…" : "Send handoff"}
          </button>}
          <button type="button" className="console-button console-button-secondary" disabled={working} onClick={() => setComposing(false)}>Close form</button>
        </div>
      </form>}
      {list.loading && <p role="status">Loading handoffs…</p>}
      {(error || list.error) && <p role="alert">{error || list.error}</p>}
      {message && <p role="status">{message}</p>}
      {rows?.length === 0 && <p className="console-muted">{history ? "No handoff history in this scope." : "No open handoffs in this scope."}</p>}
      {Boolean(rows?.length) && <ul className="console-list console-operations">
        {rows?.map((record) => <li className="console-stack" key={record.id}>
          <div className="console-row">
            <p className="console-muted">{record.author.name} → {record.recipient.name}</p>
            <span className="console-status">{statuses[record.status]}</span>
          </div>
          <p className="console-wrap">{record.nextStep}</p>
          <p className="console-muted">
            {record.closedBy ? <>{statuses[record.status]} by {record.closedBy.name} · </> : "Sent "}
            <time dateTime={record.updatedAt}>{new Date(record.updatedAt).toLocaleString()}</time>
          </p>
          {record.status === "open" && record.recipient.id === list.data?.actorId &&
            <div><button type="button" className="console-button" disabled={working}
              onClick={() => void change({ action: "complete", id: record.id }, "Handoff completed.")}>Complete handoff</button></div>}
          {record.status === "open" && record.author.id === list.data?.actorId && confirmation?.id !== record.id &&
            <div><button type="button" className="console-button console-button-secondary" disabled={working}
              onClick={() => setConfirmation(record)}>Cancel handoff</button></div>}
          {record.status === "open" && confirmation?.id === record.id && <div className="console-stack">
            <p>Cancel this handoff and remove it from the recipient’s open work?</p>
            <div className="console-actions">
              <button type="button" className="console-button" disabled={working} onClick={() => void change(
                { action: "cancel", id: record.id }, "Handoff cancelled.",
              ).then((saved) => { if (saved) setConfirmation(undefined); })}>Confirm cancellation</button>
              <button type="button" className="console-button console-button-secondary" disabled={working}
                onClick={() => setConfirmation(undefined)}>Keep open</button>
            </div>
          </div>}
        </li>)}
      </ul>}
      {!focused && (page > 1 || total > handoffPageSize) && <div className="console-row" aria-label="Handoff pages">
        <button type="button" className="console-button console-button-secondary" disabled={working || page === 1}
          onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {Math.max(1, Math.ceil(total / handoffPageSize))}</span>
        <button type="button" className="console-button console-button-secondary" disabled={working || page * handoffPageSize >= total}
          onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </div>
  </Modal>;
}
