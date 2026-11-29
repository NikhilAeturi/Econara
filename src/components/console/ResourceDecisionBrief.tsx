"use client";

import { useState } from "react";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { ResourceDecisionBrief as Brief } from "@/lib/core/resource-decision-brief";

const numbers = new Intl.NumberFormat(undefined, { maximumFractionDigits: 9 });

export function ResourceDecisionBrief({ endpoint }: { endpoint: string }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer">Decision brief</summary>
    {open && <DecisionBriefContent endpoint={endpoint} />}
  </details>;
}

function DecisionBriefContent({ endpoint }: { endpoint: string }) {
  const { data, error, loading, refresh } = useConsoleQuery<Brief>(endpoint);
  if (loading) return <p className="console-muted" role="status">Checking current capacity…</p>;
  if (error) return <p role="alert">{error}</p>;
  if (!data) return null;
  const { source, destination, approval, completion, unit, workflow } = data;
  const count = (quantity: number) => `${numbers.format(quantity)} ${unit}`;
  return <div className="console-stack mt-3">
    {source.balance && <p className="console-wrap">
      <strong>{count(source.balance.available)}</strong> available in {source.name}.
      {approval.status === "ready" && <> Approval would hold {count(approval.amount)}, leaving <strong>{count(approval.sourceAfter.available)}</strong> available.</>}
    </p>}
    {approval.status === "no_allocation" && <p>The source scope currently has no allocation for this resource.</p>}
    {approval.status === "insufficient" && <p>Current capacity is short by <strong>{count(approval.shortfall)}</strong>.</p>}
    {destination && <p className="console-wrap">
      {destination.balance ? <>{count(destination.balance.available)} currently available in {destination.name}.</>
        : <>No allocation for this resource in {destination.name}.</>}
      {!destination.active && <> The destination must be active to complete the transfer.</>}
      {completion?.kind === "transfer" && <> Completing the transfer would bring that to <strong>{count(completion.destinationAfter.available)}</strong> available.</>}
    </p>}
    {completion?.kind === "use" && <p className="console-wrap">
      Recording the use would leave <strong>{count(completion.sourceTotalAfter)}</strong> in total capacity in the source scope.
    </p>}
    {workflow && <p className="console-wrap">
      <a className="underline" href={workflow.href} target="_blank" rel="noopener noreferrer">{workflow.displayName} workflow record</a>
      {workflow.awaitingApproval && <> is awaiting review.{workflow.recordsUse && " It is configured to record use after approval."}</>}
    </p>}
    <div className="console-actions">
      <a href={data.evidenceHref} download>Signed request receipt</a>
      <button type="button" className="console-button console-button-secondary" onClick={() => void refresh()}>Refresh brief</button>
    </div>
    <p className="console-muted">Checked <time dateTime={data.checkedAt}>{new Date(data.checkedAt).toLocaleTimeString()}</time>. Approval checks capacity again.</p>
  </div>;
}
