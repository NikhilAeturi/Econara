"use client";

import { useState, type FormEvent } from "react";
import { useHierarchy } from "@/context/HierarchyContext";

export function CreateCompanyForm({
  onCreated, onBusyChange,
}: { onCreated?: () => void; onBusyChange?: (busy: boolean) => void }) {
  const { setCompany } = useHierarchy();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");

  async function createCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    onBusyChange?.(true);
    setFailure("");
    try {
      const response = await fetch("/api/core/hierarchy", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_company", name: fields.get("name") }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to create company.");
      setCompany(result.companyId);
      onCreated?.();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Unable to create company.");
    } finally {
      setSaving(false);
      onBusyChange?.(false);
    }
  }

  return <form className="console-stack" onSubmit={createCompany}>
    <label className="console-label">Company name<input className="form-input" name="name" maxLength={120} required autoFocus /></label>
    {failure && <p role="alert">{failure}</p>}
    <div><button className="console-button" disabled={saving}>{saving ? "Creating…" : "Create company"}</button></div>
  </form>;
}
