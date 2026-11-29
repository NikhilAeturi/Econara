"use client";

import { useState, type FormEvent } from "react";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { JournalEntry, TrialBalanceReport } from "@/lib/financial/types";

export function FinancePanel({ companyId }: { companyId: string }) {
  const endpoint = companyId ? `/api/finance?companyId=${encodeURIComponent(companyId)}` : undefined;
  const { data, loading, error, refresh } = useConsoleQuery<{
    currency: string; trialBalance: TrialBalanceReport; entries: JournalEntry[];
  }>(endpoint);
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const [formKey, setFormKey] = useState<string>();

  async function submit(event: FormEvent<HTMLFormElement>, action: "register_account" | "post_entry") {
    event.preventDefault();
    if (!endpoint) return;
    const target = event.currentTarget;
    const form = new FormData(target);
    const idempotencyKey = formKey ?? crypto.randomUUID();
    setFormKey(idempotencyKey);
    setSaving(true);
    setFailure("");
    const body = action === "register_account" ? {
      action, code: form.get("code"), name: form.get("name"), type: form.get("type"),
    } : {
      action, description: form.get("description"), idempotencyKey,
      lines: [
        { accountId: form.get("debit"), direction: "debit", amount: Number(form.get("amount")) },
        { accountId: form.get("credit"), direction: "credit", amount: Number(form.get("amount")) },
      ],
    };

    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      target.reset();
      setFormKey(undefined);
      await refresh();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to save financial record.");
    } finally {
      setSaving(false);
    }
  }

  const accounts = data?.trialBalance.accounts ?? [];
  return <section className="console-panel console-stack">
    <div className="console-row"><h2>General ledger</h2>{data && <span className="console-muted">{data.currency}</span>}</div>
    {loading && <p role="status">Loading financial records…</p>}
    {error && <p role="alert">{error}</p>}
    {failure && <p role="alert">{failure}</p>}
    {data && <>
      {accounts.length > 0 ? <div className="console-table-wrap"><table className="console-table">
        <thead><tr><th>Account</th><th>Debit</th><th>Credit</th><th>Balance</th></tr></thead>
        <tbody>{accounts.map((account) => <tr key={account.accountId}>
          <th scope="row">{account.accountCode} · {account.accountName}</th>
          <td>{account.totalDebits.toLocaleString()}</td><td>{account.totalCredits.toLocaleString()}</td><td>{account.netBalance.toLocaleString()}</td>
        </tr>)}</tbody>
      </table></div> : <p className="console-muted">No financial accounts registered.</p>}
      <form className="console-fields" onSubmit={(event) => void submit(event, "register_account")}>
        <label>Account code<input className="form-input" name="code" maxLength={32} required /></label>
        <label>Account name<input className="form-input" name="name" maxLength={140} required /></label>
        <label>Account type<select className="form-input" name="type">{["asset", "liability", "equity", "revenue", "expense"].map((type) => <option key={type}>{type}</option>)}</select></label>
        <button className="console-button" disabled={saving}>Add account</button>
      </form>
      {accounts.length > 1 && <form className="console-fields" onSubmit={(event) => void submit(event, "post_entry")}>
        <label>Journal description<input className="form-input" name="description" maxLength={300} required /></label>
        <label>Debit account<select className="form-input" name="debit">{accounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.accountName}</option>)}</select></label>
        <label>Credit account<select className="form-input" name="credit">{accounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.accountName}</option>)}</select></label>
        <label>Amount<input className="form-input" name="amount" type="number" min="0.000001" step="0.000001" required /></label>
        <button className="console-button" disabled={saving}>Post entry</button>
      </form>}
      {data.entries.length > 0 && <ul className="console-list">{data.entries.map((entry) => <li key={entry.id} className="console-row">
        <div><strong>{entry.description}</strong><p className="console-muted">{entry.lines.length} lines · ledger block {entry.sequence}</p></div>
        <time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleDateString()}</time>
      </li>)}</ul>}
    </>}
  </section>;
}
