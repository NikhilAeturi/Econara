"use client";

import { useCallback, useEffect, useState } from "react";
import { Plug } from "lucide-react";
import { useRuntimeStream } from "@/context/RuntimeStreamContext";

type Connector = {
  id: string;
  name: string;
  description: string;
  protocol: string;
  authType: string;
  stats: { acceptedPackets: number; rejectedPackets: number; lastPacketAt: string | null } | null;
};

export default function IntegrationsPage() {
  const { latestTelemetry } = useRuntimeStream();
  const [connectors, setConnectors] = useState<Connector[]>();
  const [error, setError] = useState("");

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await fetch("/api/ingress/connectors", { signal });
      if (!response.ok) throw new Error("Unable to load connectors.");
      setConnectors((await response.json()).connectors);
      setError("");
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : "Unable to load connectors.");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, latestTelemetry]);

  return (
    <div className="console-page console-stack">
      <header><h1>Integrations</h1><p className="console-muted">Services that send verified updates to your company.</p></header>
      {error && <p role="alert">{error}</p>}
      {!connectors && !error && <p role="status">Loading connectors…</p>}
      {connectors?.length === 0 && <section className="console-panel console-stack"><Plug size={24} aria-hidden /><h2>No connectors configured</h2><p className="console-muted">To connect a service, add its signing key to the server settings.</p></section>}
      <div className="console-grid">{connectors?.map((connector) => (
        <section className="console-panel console-stack" key={connector.id}>
          <h2>{connector.name}</h2>
          <p className="console-muted">{connector.description}</p>
          <code className="console-hash">/api/ingress/webhook?connector={connector.id}</code>
          {connector.stats && <p>{connector.stats.acceptedPackets} accepted · {connector.stats.rejectedPackets} rejected</p>}
          <p className="console-muted">{connector.stats?.lastPacketAt ? `Last received ${new Date(connector.stats.lastPacketAt).toLocaleString()}` : "Awaiting first verified event"}</p>
        </section>
      ))}</div>
    </div>
  );
}
