"use client";

import Link from "next/link";
import { CreateCompanyForm } from "@/components/console/CreateCompanyForm";
import { useCapBACAuth } from "@/context/CapBACAuthContext";

export default function OnboardingPage() {
  const { operator, pending } = useCapBACAuth();
  return <main className="console-page console-stack">
    <h1>Create a company</h1>
    {pending && <p role="status">Checking access…</p>}
    {operator && <section className="console-panel console-stack"><CreateCompanyForm /></section>}
    {!pending && !operator && <p className="console-panel">An instance operator can create companies.</p>}
    <Link href="/overview">Company overview</Link>
  </main>;
}
