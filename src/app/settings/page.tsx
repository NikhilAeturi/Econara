"use client";

import { useHierarchy } from "@/context/HierarchyContext";
import { ScopeSettings } from "@/components/console/ScopeSettings";
import { AccountCredentialPanel } from "@/components/console/AccountCredentialPanel";
import ThemeToggle from "@/components/ThemeToggle";

export default function SettingsPage() {
  const { activeCompanyId, loading, error } = useHierarchy();
  return <div className="console-page console-stack">
    <h1>Settings</h1>
    {loading && <p role="status">Loading company…</p>}
    {error && <p role="alert">{error}</p>}
    {activeCompanyId && <ScopeSettings key={activeCompanyId} scope={{ level: "company", companyId: activeCompanyId }} />}
    <AccountCredentialPanel />
    <section className="console-panel console-row"><h2>Appearance</h2><ThemeToggle /></section>
  </div>;
}
