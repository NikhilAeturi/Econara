"use client";

import { useEffect, useState, type FormEvent } from "react";
import { returnToWork } from "@/lib/core/return-link";
import { CredentialSecret } from "@/components/console/CredentialSecret";

export default function SignInPage() {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [invitation, setInvitation] = useState("");
  const [destination, setDestination] = useState("/overview?start=1");
  const [issuedKey, setIssuedKey] = useState("");

  useEffect(() => {
    setDestination(returnToWork(new URLSearchParams(window.location.search).get("next")) ?? "/overview?start=1");
    const token = new URLSearchParams(window.location.hash.slice(1)).get("invite");
    if (token) {
      setInvitation(token);
      window.history.replaceState(window.history.state, "", window.location.pathname);
    }
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    const key = new FormData(event.currentTarget).get("key");
    const token = invitation || (typeof key === "string" && key.startsWith("eci1.") ? key : undefined);
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(token ? { action: "redeem_invite", token } : { key }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (token) {
        setIssuedKey(result.key);
        setInvitation("");
        return;
      }
      window.location.assign(destination);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to sign in.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="console-sign-in">
      {issuedKey ? <section className="console-panel console-stack">
        <div><p className="console-kicker">ECONARA</p><h1>Save your access key</h1></div>
        <p className="console-muted">Save this key securely. You’ll need it the next time you sign in.</p>
        <CredentialSecret value={issuedKey} label="Personal access key" copyLabel="Copy key" />
        <a className="console-button" href={destination}>Continue to Econara</a>
      </section> : <form method="post" action="/api/session" className="console-panel console-stack" onSubmit={signIn}>
        <div>
          <p className="console-kicker">ECONARA</p>
          <h1>{invitation ? "Accept your invitation" : "Sign in to your instance"}</h1>
        </div>
        {invitation ? <p className="console-muted">Use this invitation to sign in and receive a personal access key.</p> : <label className="console-stack" htmlFor="access-key">
          Access key
          <input className="form-input" id="access-key" name="key" type="password" required autoComplete="current-password" maxLength={256} />
        </label>}
        {error && <p role="alert">{error}</p>}
        <button className="console-button" type="submit" disabled={pending}>{pending ? "Signing in…" : invitation ? "Accept invitation" : "Sign in"}</button>
        {invitation && <button className="console-button console-button-secondary" type="button" onClick={() => { setInvitation(""); setError(""); }}>Use an access key</button>}
      </form>}
    </div>
  );
}
