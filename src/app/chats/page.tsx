import Link from "next/link";

export default function ChatsPage() {
  return <div className="console-page console-stack">
    <h1>Chats</h1>
    <section className="console-panel console-stack">
      <h2>No chat service connected</h2>
      <p className="console-muted">Company records, graph relationships, and institutional memory are available in Company Knowledge.</p>
      <Link href="/knowledge">Open Company Knowledge</Link>
    </section>
  </div>;
}
