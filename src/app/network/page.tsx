"use client";

import { useEffect, useState } from "react";

type Peer = { id: string; name: string; publicKey: string };

export default function NetworkPage() {
  const [peers, setPeers] = useState<Peer[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/runtime?section=network", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unable to load network peers.");
        setPeers((await response.json()).peers);
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, []);

  return <div className="console-page console-stack">
    <h1>Company network</h1>
    {error && <p role="alert">{error}</p>}
    {!peers && !error && <p role="status">Loading network…</p>}
    {peers?.length === 0 && <p className="console-panel">No external companies registered.</p>}
    <div className="console-grid">{peers?.map((peer) => <section className="console-panel console-stack" key={peer.id}>
      <h2>{peer.name}</h2><code className="console-hash">{peer.publicKey}</code>
    </section>)}</div>
  </div>;
}
