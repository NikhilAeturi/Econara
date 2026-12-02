"use client";

import { useState, type FormEvent } from "react";
import { useConsoleQuery } from "@/hooks/use-console-query";
import { CredentialSecret } from "./CredentialSecret";

export function AccountCredentialPanel() {
  const { data, refresh } = useConsoleQuery<{ credential?: { label: string; expiresAt: string } }>("/api/session");
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [key, setKey] = useState("");

  async function rotate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const currentKey = new FormData(event.currentTarget).get("key");
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/session", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rotate", key: currentKey }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to rotate your access key.");
      setKey(result.key);
      setConfirm(false);
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to rotate your access key.");
    } finally {
      setPending(false);
    }
  }

  if (!data?.credential) return null;
  return <section id="account" className="console-panel console-stack">
    <h2>Personal access key</h2>
    <p className="console-muted">Expires {new Date(data.credential.expiresAt).toLocaleDateString()}.</p>
    {error && <p role="alert">{error}</p>}
    {key ? <CredentialSecret value={key} label="Save your new access key. It is shown once." copyLabel="Copy key" onHide={() => setKey("")} /> : confirm ? <form className="console-stack" onSubmit={rotate}>
      <p>Rotation revokes the current key and signs out other browser sessions that use it.</p>
      <label className="console-label">Current access key<input className="form-input" name="key" type="password" required maxLength={256} autoComplete="current-password" /></label>
      <div className="console-actions">
        <button className="console-button console-button-secondary" type="button" disabled={pending} onClick={() => setConfirm(false)}>Cancel</button>
        <button className="console-button" type="submit" disabled={pending}>{pending ? "Rotating…" : "Confirm rotation"}</button>
      </div>
    </form> : <div><button className="console-button console-button-secondary" type="button" onClick={() => setConfirm(true)}>Rotate my key</button></div>}
  </section>;
}
