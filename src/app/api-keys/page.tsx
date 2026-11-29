import Link from "next/link";

export default function ApiKeysPage() {
  return <main className="console-page console-stack">
    <h1>API access</h1>
    <section className="console-panel console-stack">
      <h2>Actor credentials</h2>
      <p>Use an agent’s access key as a bearer credential. Requests run with that agent’s scoped roles.</p>
      <Link href="/people-access">Manage access keys</Link>
      <p className="console-muted">Save each issued key in your secret manager. It expires after 90 days and can be revoked by a company administrator.</p>
    </section>
  </main>;
}
