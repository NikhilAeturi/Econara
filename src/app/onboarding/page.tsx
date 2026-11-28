"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

interface Blueprint {
  id: string;
  name: string;
  category: string;
  description: string;
  recommendedPlan: string;
  defaultRegulatoryFields: string[];
  resourceCount: number;
  initialResources: Array<{ id: string; name: string; unit: string; totalCapacity: number }>;
  rolesCount: number;
}

interface Plan {
  id: string;
  name: string;
  monthlyPrice: number;
  limits: {
    maxMonthlyOperations: number;
    maxConcurrentAgents: number;
    maxWorkspaces: number;
    allocatedStorageGb: number;
  };
}

export default function OnboardingPage() {
  const router = useRouter();
  const [step, setStep] = useState<number>(1);
  const [blueprints, setBlueprints] = useState<Blueprint[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  // Form State
  const [selectedBlueprintId, setSelectedBlueprintId] = useState<string>("transportation");
  const [companyName, setCompanyName] = useState<string>("Atlas Freight Logistics Inc.");
  const [companyId, setCompanyId] = useState<string>("atlas-freight");
  const [tradingName, setTradingName] = useState<string>("Atlas Freight");
  const [organizationType, setOrganizationType] = useState<string>("corporation");
  const [functionalCurrency, setFunctionalCurrency] = useState<string>("USD");

  // Step 2: Regulatory & Operations
  const [dotNumber, setDotNumber] = useState<string>("3892812");
  const [mcNumber, setMcNumber] = useState<string>("1429810");
  const [scacCode, setScacCode] = useState<string>("ATLF");
  const [ein, setEin] = useState<string>("12-3456789");
  const [hqAddress, setHqAddress] = useState<string>("100 Enterprise Boulevard, Suite 400");
  const [hqCity, setHqCity] = useState<string>("Wilmington");
  const [hqState, setHqState] = useState<string>("DE");
  const [hqZip, setHqZip] = useState<string>("19801");

  // Step 3: Billing Plan
  const [selectedPlanId, setSelectedPlanId] = useState<string>("enterprise");

  // Step 4: Founder & Root Key
  const [founderName, setFounderName] = useState<string>("Nikhil (Executive Director)");
  const [founderEmail, setFounderEmail] = useState<string>("nikhil@atlasfreight.internal");
  const [generatedResult, setGeneratedResult] = useState<any>(null);

  useEffect(() => {
    async function loadTemplates() {
      try {
        const res = await fetch("/api/provisioning/templates");
        if (res.ok) {
          const data = await res.json();
          if (data.blueprints) setBlueprints(data.blueprints);
          if (data.plans) setPlans(data.plans);
        }
      } catch (err) {
        console.error("Failed to load blueprints:", err);
      } finally {
        setIsLoading(false);
      }
    }
    loadTemplates();
  }, []);

  const handleBlueprintChange = (id: string) => {
    setSelectedBlueprintId(id);
    const bp = blueprints.find((b) => b.id === id);
    if (bp) {
      setSelectedPlanId(bp.recommendedPlan);
      if (id === "transportation") {
        setCompanyName("Atlas Freight Logistics Inc.");
        setCompanyId("atlas-freight");
        setTradingName("Atlas Freight");
      } else if (id === "ai_compute") {
        setCompanyName("Hyperion Compute Systems Inc.");
        setCompanyId("hyperion-compute");
        setTradingName("Hyperion AI");
      } else if (id === "maritime") {
        setCompanyName("Pacific Sovereign Lines Ltd.");
        setCompanyId("pacific-lines");
        setTradingName("Pacific Maritime");
      } else {
        setCompanyName("Nova Enterprise Kernel Inc.");
        setCompanyId("nova-enterprise");
        setTradingName("Nova Corp");
      }
    }
  };

  const handleLaunchEnterprise = async () => {
    setIsSubmitting(true);
    setErrorMsg("");

    const payload = {
      companyId: companyId.trim().toLowerCase(),
      companyName: companyName.trim(),
      tradingName: tradingName.trim() || companyName.trim(),
      blueprintId: selectedBlueprintId,
      organizationType,
      billingPlan: selectedPlanId,
      functionalCurrency,
      regulatoryIdentifiers: {
        dotNumber: selectedBlueprintId === "transportation" ? dotNumber : undefined,
        mcNumber: selectedBlueprintId === "transportation" ? mcNumber : undefined,
        scacCode: selectedBlueprintId === "transportation" ? scacCode : undefined,
        ein: ein || undefined,
        fmcsaSafetyRating: selectedBlueprintId === "transportation" ? "Satisfactory" : undefined,
      },
      founder: {
        name: founderName.trim(),
        email: founderEmail.trim(),
      },
    };

    try {
      const res = await fetch("/api/provisioning/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Provisioning failed.");
      }

      setGeneratedResult(data.tenant);
      setStep(5); // Success step
    } catch (err: any) {
      setErrorMsg(err.message || String(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeBlueprint = blueprints.find((b) => b.id === selectedBlueprintId);

  return (
    <div style={{ maxWidth: "1080px", margin: "40px auto", padding: "0 24px", color: "var(--text-primary)" }}>
      {/* Header */}
      <div style={{ textAlign: "center", marginBottom: "36px" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "6px 14px", borderRadius: "20px", background: "rgba(99, 102, 241, 0.12)", border: "1px solid rgba(99, 102, 241, 0.3)", color: "var(--accent, #6366f1)", fontSize: "12px", fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase", marginBottom: "12px" }}>
          Sovereign Autonomous Node Provisioning
        </div>
        <h1 style={{ fontSize: "32px", fontWeight: 800, color: "var(--text-bright, #ffffff)", letterSpacing: "-0.03em" }}>
          Provision an Autonomous Company
        </h1>
        <p style={{ fontSize: "15px", color: "var(--text-secondary)", maxWidth: "640px", margin: "8px auto 0" }}>
          Launch a cryptographically sovereign enterprise kernel with dedicated resources, mathematical conservation invariants, and CapBAC authority in under 60 seconds.
        </p>
      </div>

      {/* Progress Steps */}
      {step <= 4 && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "36px", padding: "16px 24px", background: "var(--bg-card, rgba(18, 18, 18, 0.8))", border: "1px solid var(--border)", borderRadius: "12px" }}>
          {[
            { num: 1, label: "Identity & Blueprint" },
            { num: 2, label: "Regulatory & Operations" },
            { num: 3, label: "Infrastructure Sizing" },
            { num: 4, label: "Sovereign Root Key" },
          ].map((s) => (
            <div key={s.num} style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <div
                style={{
                  width: "28px",
                  height: "28px",
                  borderRadius: "50%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "13px",
                  fontWeight: 700,
                  background: step >= s.num ? "var(--accent, #6366f1)" : "var(--bg-hover, rgba(255, 255, 255, 0.05))",
                  color: step >= s.num ? "#ffffff" : "var(--text-secondary)",
                  border: step === s.num ? "2px solid #ffffff" : "none",
                }}
              >
                {step > s.num ? "✓" : s.num}
              </div>
              <span style={{ fontSize: "13px", fontWeight: step === s.num ? 600 : 500, color: step === s.num ? "var(--text-bright, #ffffff)" : "var(--text-secondary)" }}>
                {s.label}
              </span>
            </div>
          ))}
        </div>
      )}

      {errorMsg && (
        <div style={{ padding: "14px 18px", borderRadius: "8px", background: "rgba(239, 68, 68, 0.12)", border: "1px solid rgba(239, 68, 68, 0.3)", color: "var(--red, #ef4444)", fontSize: "13px", marginBottom: "24px" }}>
          <strong>Provisioning Error:</strong> {errorMsg}
        </div>
      )}

      {/* Wizard Content Cards */}
      <div style={{ background: "var(--bg-card, rgba(18, 18, 18, 0.8))", border: "1px solid var(--border)", borderRadius: "14px", padding: "32px", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }}>
        {/* STEP 1: Identity & Blueprint */}
        {step === 1 && (
          <div>
            <h2 style={{ fontSize: "18px", fontWeight: 700, marginBottom: "8px", color: "var(--text-bright)" }}>
              Step 1: Choose Your Enterprise Blueprint
            </h2>
            <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginBottom: "24px" }}>
              Select a pre-engineered industry substrate or start with a universal enterprise template.
            </p>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px", marginBottom: "28px" }}>
              {blueprints.map((bp) => (
                <div
                  key={bp.id}
                  onClick={() => handleBlueprintChange(bp.id)}
                  style={{
                    padding: "18px",
                    borderRadius: "10px",
                    border: selectedBlueprintId === bp.id ? "2px solid var(--accent, #6366f1)" : "1px solid var(--border)",
                    background: selectedBlueprintId === bp.id ? "rgba(99, 102, 241, 0.08)" : "var(--bg-hover, rgba(255, 255, 255, 0.02))",
                    cursor: "pointer",
                    transition: "all 0.15s ease",
                  }}
                >
                  <div style={{ fontSize: "14px", fontWeight: 700, color: "var(--text-bright)", marginBottom: "6px" }}>
                    {bp.name}
                  </div>
                  <p style={{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.4, marginBottom: "12px" }}>
                    {bp.description}
                  </p>
                  <div style={{ fontSize: "11px", color: "var(--accent, #6366f1)", fontWeight: 600 }}>
                    {bp.resourceCount} Universal Resources • {bp.rolesCount} Pre-configured Roles
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "20px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, marginBottom: "6px" }}>
                  Legal Entity Name
                </label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, marginBottom: "6px" }}>
                  Trading Name (DBA)
                </label>
                <input
                  type="text"
                  value={tradingName}
                  onChange={(e) => setTradingName(e.target.value)}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, marginBottom: "6px" }}>
                  Unique Sovereign Company ID (Namespace Slug)
                </label>
                <input
                  type="text"
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, ""))}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                />
                <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>Used for cryptographic URNs & ledger anchoring.</span>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, marginBottom: "6px" }}>
                  Organization Type
                </label>
                <select
                  value={organizationType}
                  onChange={(e) => setOrganizationType(e.target.value)}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                >
                  <option value="corporation">Corporation (C-Corp / S-Corp)</option>
                  <option value="llc">Limited Liability Company (LLC)</option>
                  <option value="cooperative">Cooperative / Mutual</option>
                  <option value="partnership">Partnership</option>
                  <option value="sovereign_entity">Sovereign Federated Entity</option>
                </select>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "32px" }}>
              <button
                type="button"
                onClick={() => setStep(2)}
                disabled={!companyName.trim() || !companyId.trim()}
                style={{ padding: "10px 24px", borderRadius: "8px", background: "var(--accent, #6366f1)", color: "#ffffff", border: "none", fontSize: "13px", fontWeight: 600, cursor: "pointer" }}
              >
                Continue to Regulatory & Operations →
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: Regulatory & Operations */}
        {step === 2 && (
          <div>
            <h2 style={{ fontSize: "18px", fontWeight: 700, marginBottom: "8px", color: "var(--text-bright)" }}>
              Step 2: Regulatory Authorities & Headquarters
            </h2>
            <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginBottom: "24px" }}>
              Configure formal regulatory certificates, FMCSA USDOT/MC operating authority, and physical operational terminals.
            </p>

            {selectedBlueprintId === "transportation" && (
              <div style={{ padding: "16px", borderRadius: "10px", background: "rgba(99, 102, 241, 0.05)", border: "1px solid rgba(99, 102, 241, 0.2)", marginBottom: "24px" }}>
                <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--accent, #6366f1)", marginBottom: "12px" }}>
                  🚛 Motor Carrier Regulatory Identifiers (FMCSA / USDOT)
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "16px" }}>
                  <div>
                    <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>
                      USDOT Number
                    </label>
                    <input
                      type="text"
                      value={dotNumber}
                      onChange={(e) => setDotNumber(e.target.value)}
                      style={{ width: "100%", padding: "8px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                    />
                  </div>
                  <div>
                    <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>
                      MC Operating Authority #
                    </label>
                    <input
                      type="text"
                      value={mcNumber}
                      onChange={(e) => setMcNumber(e.target.value)}
                      style={{ width: "100%", padding: "8px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                    />
                  </div>
                  <div>
                    <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>
                      SCAC Alpha Code
                    </label>
                    <input
                      type="text"
                      value={scacCode}
                      onChange={(e) => setScacCode(e.target.value.toUpperCase())}
                      style={{ width: "100%", padding: "8px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                    />
                  </div>
                </div>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "20px", marginBottom: "24px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, marginBottom: "6px" }}>
                  Federal Tax ID / EIN
                </label>
                <input
                  type="text"
                  value={ein}
                  onChange={(e) => setEin(e.target.value)}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, marginBottom: "6px" }}>
                  Primary Accounting Currency
                </label>
                <select
                  value={functionalCurrency}
                  onChange={(e) => setFunctionalCurrency(e.target.value)}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                >
                  <option value="USD">USD ($) - United States Dollar</option>
                  <option value="EUR">EUR (€) - Euro</option>
                  <option value="GBP">GBP (£) - British Pound</option>
                  <option value="CAD">CAD ($) - Canadian Dollar</option>
                </select>
              </div>
            </div>

            <div>
              <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, marginBottom: "6px" }}>
                Headquarters Street Address
              </label>
              <input
                type="text"
                value={hqAddress}
                onChange={(e) => setHqAddress(e.target.value)}
                style={{ width: "100%", padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px", marginBottom: "12px" }}
              />

              <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gap: "12px" }}>
                <input
                  type="text"
                  placeholder="City"
                  value={hqCity}
                  onChange={(e) => setHqCity(e.target.value)}
                  style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                />
                <input
                  type="text"
                  placeholder="State (e.g. DE)"
                  value={hqState}
                  onChange={(e) => setHqState(e.target.value)}
                  style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                />
                <input
                  type="text"
                  placeholder="ZIP"
                  value={hqZip}
                  onChange={(e) => setHqZip(e.target.value)}
                  style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                />
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", marginTop: "32px" }}>
              <button
                type="button"
                onClick={() => setStep(1)}
                style={{ padding: "10px 20px", borderRadius: "8px", background: "transparent", color: "var(--text-secondary)", border: "1px solid var(--border)", fontSize: "13px", cursor: "pointer" }}
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                style={{ padding: "10px 24px", borderRadius: "8px", background: "var(--accent, #6366f1)", color: "#ffffff", border: "none", fontSize: "13px", fontWeight: 600, cursor: "pointer" }}
              >
                Continue to Sizing & Plan →
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: Billing Plan & Infrastructure Sizing */}
        {step === 3 && (
          <div>
            <h2 style={{ fontSize: "18px", fontWeight: 700, marginBottom: "8px", color: "var(--text-bright)" }}>
              Step 3: Sizing & Sovereign Infrastructure Tier
            </h2>
            <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginBottom: "24px" }}>
              Choose compute, state-footprint concurrency capacity, and escrow limits for your enterprise.
            </p>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "16px", marginBottom: "32px" }}>
              {plans.map((p) => (
                <div
                  key={p.id}
                  onClick={() => setSelectedPlanId(p.id)}
                  style={{
                    padding: "20px",
                    borderRadius: "10px",
                    border: selectedPlanId === p.id ? "2px solid var(--accent, #6366f1)" : "1px solid var(--border)",
                    background: selectedPlanId === p.id ? "rgba(99, 102, 241, 0.08)" : "var(--bg-hover, rgba(255, 255, 255, 0.02))",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "15px", fontWeight: 700, color: "var(--text-bright)", marginBottom: "4px" }}>
                      {p.name}
                    </div>
                    <div style={{ fontSize: "24px", fontWeight: 800, color: "var(--accent, #6366f1)", marginBottom: "16px" }}>
                      ${p.monthlyPrice.toLocaleString()}<span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>/mo</span>
                    </div>
                    <ul style={{ listStyle: "none", padding: 0, margin: 0, fontSize: "12px", color: "var(--text-secondary)", display: "flex", flexDirection: "column", gap: "8px" }}>
                      <li>⚡ {p.limits.maxMonthlyOperations === -1 ? "Unlimited" : p.limits.maxMonthlyOperations.toLocaleString()} Consequential Ops/mo</li>
                      <li>🤖 Up to {p.limits.maxConcurrentAgents === -1 ? "Unlimited" : p.limits.maxConcurrentAgents} Autonomous Agents</li>
                      <li>🗂️ {p.limits.maxWorkspaces === -1 ? "Unlimited" : p.limits.maxWorkspaces} Isolated Workspaces</li>
                      <li>💾 {p.limits.allocatedStorageGb} GB Storage WAL</li>
                    </ul>
                  </div>
                  <div style={{ marginTop: "20px" }}>
                    <span style={{ fontSize: "11px", fontWeight: 700, color: selectedPlanId === p.id ? "var(--accent, #6366f1)" : "var(--text-secondary)" }}>
                      {selectedPlanId === p.id ? "● Selected Tier" : "Select Tier"}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <button
                type="button"
                onClick={() => setStep(2)}
                style={{ padding: "10px 20px", borderRadius: "8px", background: "transparent", color: "var(--text-secondary)", border: "1px solid var(--border)", fontSize: "13px", cursor: "pointer" }}
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => setStep(4)}
                style={{ padding: "10px 24px", borderRadius: "8px", background: "var(--accent, #6366f1)", color: "#ffffff", border: "none", fontSize: "13px", fontWeight: 600, cursor: "pointer" }}
              >
                Continue to Root Sovereign Identity →
              </button>
            </div>
          </div>
        )}

        {/* STEP 4: Founder & Root Key */}
        {step === 4 && (
          <div>
            <h2 style={{ fontSize: "18px", fontWeight: 700, marginBottom: "8px", color: "var(--text-bright)" }}>
              Step 4: Sovereign Root Authority & Launch
            </h2>
            <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginBottom: "24px" }}>
              Assign the initial Board Member / Sovereign Actor identity. Econara will generate pure RFC 8032 Ed25519 keypairs and issue your root CapBAC authority token.
            </p>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "20px", marginBottom: "28px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, marginBottom: "6px" }}>
                  Executive Director / Founder Name
                </label>
                <input
                  type="text"
                  value={founderName}
                  onChange={(e) => setFounderName(e.target.value)}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, marginBottom: "6px" }}>
                  Primary Executive Email
                </label>
                <input
                  type="email"
                  value={founderEmail}
                  onChange={(e) => setFounderEmail(e.target.value)}
                  style={{ width: "100%", padding: "10px 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
                />
              </div>
            </div>

            {/* Blueprint Summary Box */}
            <div style={{ padding: "18px", borderRadius: "10px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border)", marginBottom: "28px" }}>
              <div style={{ fontSize: "13px", fontWeight: 700, color: "var(--text-bright)", marginBottom: "8px" }}>
                Summary of Autonomous Substrate to be Provisioned:
              </div>
              <ul style={{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.6, paddingLeft: "18px", margin: 0 }}>
                <li><strong>Tenant ID:</strong> <code>{companyId}</code> ({companyName})</li>
                <li><strong>Blueprint:</strong> {activeBlueprint?.name}</li>
                <li><strong>Resources Seeded:</strong> {activeBlueprint?.initialResources.map((r) => `${r.totalCapacity} ${r.unit} (${r.name})`).join(", ")}</li>
                <li><strong>Cryptographic Ledgers:</strong> Pure Ed25519 keys, SHA-256 genesis block, and append-only WAL</li>
                <li><strong>Governance Engine:</strong> CapBAC root delegation depth 5 with separation of duties (SoD)</li>
              </ul>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <button
                type="button"
                onClick={() => setStep(3)}
                style={{ padding: "10px 20px", borderRadius: "8px", background: "transparent", color: "var(--text-secondary)", border: "1px solid var(--border)", fontSize: "13px", cursor: "pointer" }}
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={handleLaunchEnterprise}
                disabled={isSubmitting || !founderName.trim() || !founderEmail.trim()}
                style={{
                  padding: "12px 32px",
                  borderRadius: "8px",
                  background: isSubmitting ? "var(--bg-hover)" : "var(--green, #10b981)",
                  color: "#ffffff",
                  border: "none",
                  fontSize: "14px",
                  fontWeight: 700,
                  cursor: isSubmitting ? "not-allowed" : "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}
              >
                {isSubmitting ? "Provisioning Sovereign Node..." : "🚀 Launch Sovereign Enterprise"}
              </button>
            </div>
          </div>
        )}

        {/* STEP 5: Success & Key Custody Receipt */}
        {step === 5 && generatedResult && (
          <div style={{ textAlign: "center", padding: "16px 0" }}>
            <div style={{ width: "64px", height: "64px", borderRadius: "50%", background: "rgba(16, 185, 129, 0.15)", border: "2px solid var(--green, #10b981)", color: "var(--green, #10b981)", fontSize: "28px", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 16px" }}>
              ✓
            </div>
            <h2 style={{ fontSize: "24px", fontWeight: 800, color: "var(--text-bright)", marginBottom: "8px" }}>
              {generatedResult.companyName} is Live!
            </h2>
            <p style={{ fontSize: "14px", color: "var(--text-secondary)", maxWidth: "560px", margin: "0 auto 24px" }}>
              Your sovereign enterprise kernel has been provisioned. All conservation invariants have been verified, root CapBAC authority tokens have been issued, and initial capacity is reserved.
            </p>

            <div style={{ maxWidth: "600px", margin: "0 auto 28px", textAlign: "left", padding: "20px", borderRadius: "10px", background: "rgba(0,0,0,0.4)", border: "1px solid var(--border)" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, textTransform: "uppercase", color: "var(--accent, #6366f1)", marginBottom: "12px" }}>
                🔑 Sovereign Cryptographic Receipt
              </div>
              <div style={{ fontSize: "12px", display: "flex", flexDirection: "column", gap: "8px", fontFamily: "var(--font-mono, monospace)" }}>
                <div><strong>Company ID:</strong> {generatedResult.companyId}</div>
                <div><strong>Canonical Hash:</strong> <span style={{ color: "var(--green)" }}>{generatedResult.profileCanonicalHash}</span></div>
                <div><strong>Root Actor ID:</strong> {generatedResult.founderActorId}</div>
                <div><strong>Public Key (Ed25519):</strong> <span style={{ wordBreak: "break-all" }}>{generatedResult.founderPublicKeyHex}</span></div>
                {generatedResult.founderPrivateKeyHex && (
                  <div>
                    <strong>Private Key (Save Offline!):</strong>
                    <div style={{ wordBreak: "break-all", color: "#f59e0b", padding: "8px", background: "rgba(245, 158, 11, 0.1)", borderRadius: "4px", marginTop: "4px" }}>
                      {generatedResult.founderPrivateKeyHex}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "center", gap: "16px" }}>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([JSON.stringify(generatedResult, null, 2)], { type: "application/json" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `${generatedResult.companyId}-sovereign-credentials.json`;
                  a.click();
                }}
                style={{ padding: "10px 20px", borderRadius: "8px", background: "transparent", color: "var(--text-primary)", border: "1px solid var(--border)", fontSize: "13px", fontWeight: 600, cursor: "pointer" }}
              >
                📥 Download Key Receipt (JSON)
              </button>

              <button
                type="button"
                onClick={() => router.push(`/overview?tenantId=${generatedResult.companyId}`)}
                style={{ padding: "10px 28px", borderRadius: "8px", background: "var(--accent, #6366f1)", color: "#ffffff", border: "none", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}
              >
                Enter Executive Cockpit →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
