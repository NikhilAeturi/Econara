"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { scopeParams } from "./ResourceGovernance";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { CoreMetrics, MetricsDays } from "@/lib/core/metrics";
import type { HierarchyScope } from "@/lib/hierarchy/types";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 9 });

function duration(ms: number | null): string | undefined {
  if (ms === null) return undefined;
  if (ms < 1_000) return "<1 s";
  if (ms < 60_000) return `${Math.floor(ms / 1_000)} s`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} h ${Math.floor(ms % 3_600_000 / 60_000)} min`;
  return `${Math.floor(ms / 86_400_000)} d ${Math.floor(ms % 86_400_000 / 3_600_000)} h`;
}

function Metrics({ values }: { values: ReadonlyArray<readonly [string, number | string | undefined]> }) {
  return <dl className="console-metrics">
    {values.map(([label, value]) => <div key={label}>
      <dt>{label}</dt>
      <dd>{typeof value === "number" ? number.format(value) : value ?? "—"}</dd>
    </div>)}
  </dl>;
}

export function ScopeMetrics({ scope, rollup = false }: { scope: HierarchyScope; rollup?: boolean }) {
  const [minutes, setMinutes] = useState(5);
  const [days, setDays] = useState<MetricsDays>(30);
  const { data, error, loading, refresh } = useConsoleQuery<CoreMetrics>(
    scope.companyId ? `/api/core/metrics?${scopeParams(scope)}&rollup=${rollup}&days=${days}&minutes=${minutes}` : undefined, 30_000,
  );

  return <section className="console-panel console-stack" aria-label="Operational metrics">
    <div className="console-row">
      <h2>Operational metrics</h2>
      <div className="console-fields">
        <label>Reporting period
          <select className="form-input" value={days} onChange={(event) => setDays(Number(event.target.value) as MetricsDays)}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </label>
        <button className="console-button console-button-secondary" type="button" onClick={() => void refresh()} aria-label="Refresh metrics">
          <RefreshCw size={16} aria-hidden />
        </button>
      </div>
    </div>
    {loading && <p role="status">Loading metrics…</p>}
    {error && <p role="alert">{error}</p>}
    {data && <>
      <section className="console-stack" aria-label="Approvals">
        <h3>Approvals</h3>
        <Metrics values={[
          ["Requested", data.approvals.requested], ["Approved", data.approvals.approved], ["Rejected", data.approvals.rejected],
          ["Median decision time", duration(data.approvals.medianDecisionAgeMs)], ["Open now", data.approvals.pending],
          ["Oldest open request", duration(data.approvals.oldestPendingAgeMs)],
        ]} />
      </section>
      <section className="console-stack console-divider" aria-label="Workflow runs">
        <h3>Workflow runs</h3>
        <Metrics values={[
          ["Started", data.workflows.started], ["Completed", data.workflows.completed], ["Runs with failures", data.workflows.failed],
          ["Completed after recovery", data.workflows.recovered], ["Waiting for approval now", data.workflows.waitingForApproval],
          ["Need recovery now", data.workflows.needsRecovery],
        ]} />
      </section>
      <section className="console-stack console-divider" aria-label="Capacity activity">
        <h3>Capacity activity</h3>
        <Metrics values={[["Consumption records", data.capacity.consumed], ["Transfers", data.capacity.transferred]]} />
        {data.capacity.canView && <>
          <h3>Capacity now</h3>
          {data.capacity.resources.length === 0 ? <p className="console-muted">No resources in this scope.</p> :
            <div className="console-table-wrap">
              <table className="console-table" aria-label="Current capacity">
                <thead><tr><th>Resource</th><th>Total</th><th>Available</th><th>Reserved here</th>
                  {scope.level !== "project" && <th>Allocated to children</th>}
                </tr></thead>
                <tbody>{data.capacity.resources.map((resource) => <tr key={resource.resourceId}>
                  <th scope="row">{resource.resourceName} <span className="console-muted">{resource.unit}</span></th>
                  <td>{number.format(resource.totalCapacity)}</td>
                  <td>{number.format(resource.availableCapacity)}</td>
                  <td>{number.format(resource.reservedCapacity)}</td>
                  {scope.level !== "project" && <td>{number.format(resource.allocatedToChildren)}</td>}
                </tr>)}</tbody>
              </table>
            </div>}
        </>}
      </section>
      <section className="console-stack console-divider"><h3>Operational health</h3>
        <label>Measurement window<select className="form-input" value={minutes} onChange={event => setMinutes(Number(event.target.value))}>
          {[1,5,15,60].map(value => <option key={value} value={value}>{value} min</option>)}</select></label>
        <Metrics values={[["Concurrency conflicts", data.operational.conflicts], ["Compensations", data.operational.compensations],
          ["Failed workflow tasks", data.operational.failures], ["Runtime conflict rate", data.operational.kernelConflictRate === null ? undefined : (100 * data.operational.kernelConflictRate).toFixed(1) + "%"]]} />
        {data.operational.baselineWindows < 6 ? <p>Collecting history for anomaly detection.</p> :
          <ul className="console-list">{data.operational.bands.map(band => <li key={band.metric}>{band.metric} · {band.unusual ? "Above expected range" : "Within expected range"} · upper threshold {number.format(band.upper ?? 0)}</li>)}</ul>}
      </section>
      <p className="console-muted">As of <time dateTime={data.window.end}>{new Date(data.window.end).toLocaleString()}</time></p>
    </>}
  </section>;
}
