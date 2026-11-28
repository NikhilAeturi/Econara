"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import ThemeToggle from "../../components/ThemeToggle";
import Modal from "../../components/Modal";
import { CompanyProfile, CompanyCertificate, BillingPlanId } from "@/lib/profile/types";

type SettingsSectionId = "legal" | "regulatory" | "certificates" | "billing" | "cryptographic" | "appearance";

export default function SettingsPage() {
  const searchParams = useSearchParams();
  const [profile, setProfile] = useState<CompanyProfile | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [activeCompanyId, setActiveCompanyId] = useState<string>("company-atlas");
  const [activeSection, setActiveSection] = useState<SettingsSectionId>("legal");

  // Modals
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [isAddCertOpen, setIsAddCertOpen] = useState(false);
  const [isChangePlanOpen, setIsChangePlanOpen] = useState(false);

  // Edit Profile Form State
  const [editLegalName, setEditLegalName] = useState("");
  const [editTradingName, setEditTradingName] = useState("");
  const [editDotNumber, setEditDotNumber] = useState("");
  const [editMcNumber, setEditMcNumber] = useState("");
  const [editScacCode, setEditScacCode] = useState("");
  const [editEin, setEditEin] = useState("");
  const [editPrimaryEmail, setEditPrimaryEmail] = useState("");
  const [editDispatchPhone, setEditDispatchPhone] = useState("");

  // Add Certificate Form State
  const [newCertType, setNewCertType] = useState<any>("liability_insurance");
  const [newCertName, setNewCertName] = useState("");
  const [newCertIssuer, setNewCertIssuer] = useState("");
  const [newCertNumber, setNewCertNumber] = useState("");
  const [newCertCoverage, setNewCertCoverage] = useState<number>(1000000);

  // Plan Form State
  const [newPlanId, setNewPlanId] = useState<BillingPlanId>("enterprise");

  async function fetchProfile(id: string) {
    try {
      const res = await fetch(`/api/tenants/${id}/profile`);
      if (res.ok) {
        const data = await res.json();
        if (data.profile) {
          setProfile(data.profile);
          setEditLegalName(data.profile.legalName || "");
          setEditTradingName(data.profile.tradingName || "");
          setEditDotNumber(data.profile.regulatoryIdentifiers?.dotNumber || "");
          setEditMcNumber(data.profile.regulatoryIdentifiers?.mcNumber || "");
          setEditScacCode(data.profile.regulatoryIdentifiers?.scacCode || "");
          setEditEin(data.profile.regulatoryIdentifiers?.ein || "");
          setEditPrimaryEmail(data.profile.contacts?.primaryEmail || "");
          setEditDispatchPhone(data.profile.contacts?.dispatchPhone || "");
          setNewPlanId(data.profile.billing?.planId || "enterprise");
        }
      }
    } catch (err) {
      console.error("Failed to load profile:", err);
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    fetchProfile(activeCompanyId);
  }, [activeCompanyId]);

  useEffect(() => {
    const section = searchParams?.get("section") as SettingsSectionId | null;
    if (section && ["legal", "regulatory", "certificates", "billing", "cryptographic", "appearance"].includes(section)) {
      setActiveSection(section);
      const el = document.getElementById(`section-${section}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }, [searchParams, isLoading]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch(`/api/tenants/${activeCompanyId}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          legalName: editLegalName,
          tradingName: editTradingName,
          contacts: {
            primaryEmail: editPrimaryEmail,
            dispatchPhone: editDispatchPhone,
          },
          regulatoryIdentifiers: {
            dotNumber: editDotNumber,
            mcNumber: editMcNumber,
            scacCode: editScacCode,
            ein: editEin,
          },
        }),
      });

      if (res.ok) {
        const data = await res.json();
        setProfile(data.profile);
        setIsEditProfileOpen(false);
      }
    } catch (err) {
      console.error("Failed to save profile:", err);
    }
  }

  async function handleAddCertificate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch(`/api/tenants/${activeCompanyId}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_certificate",
          certificate: {
            type: newCertType,
            name: newCertName,
            issuer: newCertIssuer,
            certificateNumber: newCertNumber,
            coverageAmount: Number(newCertCoverage),
            currency: "USD",
            validFrom: new Date().toISOString(),
            validUntil: new Date(Date.now() + 365 * 86400000).toISOString(),
            status: "active",
          },
        }),
      });

      if (res.ok) {
        const data = await res.json();
        setProfile(data.profile);
        setIsAddCertOpen(false);
        setNewCertName("");
        setNewCertIssuer("");
        setNewCertNumber("");
      }
    } catch (err) {
      console.error("Failed to add certificate:", err);
    }
  }

  async function handleChangePlan(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch(`/api/tenants/${activeCompanyId}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_billing",
          planId: newPlanId,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        setProfile(data.profile);
        setIsChangePlanOpen(false);
      }
    } catch (err) {
      console.error("Failed to update plan:", err);
    }
  }

  function jumpToSection(id: SettingsSectionId) {
    setActiveSection(id);
    const el = document.getElementById(`section-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  return (
    <div style={{ maxWidth: "1200px", margin: "0 auto", width: "100%", display: "flex", flexDirection: "column", gap: "28px", paddingBottom: "60px" }}>
      {/* Top Header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: "16px" }}>
        <div>
          <h1 style={{ fontSize: "26px", fontWeight: 700, color: "var(--text-bright, #ffffff)", letterSpacing: "-0.02em" }}>
            Settings & Sovereign Profile
          </h1>
          <p style={{ fontSize: "14px", color: "var(--text-secondary)", marginTop: "4px" }}>
            Company legal identity, FMCSA/USDOT regulatory registrations, insurance certificates, billing tiers, and cryptographic proof root.
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <Link
            href="/onboarding"
            style={{
              padding: "8px 16px",
              borderRadius: "8px",
              background: "var(--accent, #6366f1)",
              color: "#ffffff",
              fontSize: "13px",
              fontWeight: 600,
              textDecoration: "none",
              display: "flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            + Provision New Company
          </Link>
        </div>
      </div>

      {isLoading ? (
        <div style={{ padding: "40px", textAlign: "center", color: "var(--text-secondary)", fontSize: "14px" }}>
          Loading sovereign company profile...
        </div>
      ) : profile ? (
        <>
          {/* 1. Legal Entity & Operations Profile */}
          <div
            id="section-legal"
            style={{
              scrollMarginTop: "72px",
              background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
              border: "1px solid var(--border)",
              borderRadius: "12px",
              padding: "24px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "20px", paddingBottom: "16px", borderBottom: "1px solid var(--border)" }}>
              <div>
                <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)" }}>
                  Sovereign Legal Entity Profile
                </div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "2px" }}>
                  Chartered business identity, dynamic ontology industry category, and physical headquarters
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEditProfileOpen(true)}
                style={{ padding: "6px 14px", borderRadius: "6px", background: "var(--bg-hover, rgba(255, 255, 255, 0.05))", border: "1px solid var(--border)", color: "var(--text-primary)", fontSize: "12.5px", fontWeight: 600, cursor: "pointer" }}
              >
                Edit Legal Details
              </button>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "20px" }}>
              <div>
                <span style={{ fontSize: "11.5px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600, letterSpacing: "0.04em" }}>Legal Name</span>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)", marginTop: "3px" }}>{profile.legalName}</div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>DBA: {profile.tradingName}</div>
              </div>

              <div>
                <span style={{ fontSize: "11.5px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600, letterSpacing: "0.04em" }}>Industry Substrate</span>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--accent, #6366f1)", marginTop: "3px", textTransform: "capitalize" }}>
                  {profile.industry.replace(/_/g, " ")}
                </div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Org: {profile.organizationType.toUpperCase()}</div>
              </div>

              <div>
                <span style={{ fontSize: "11.5px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600, letterSpacing: "0.04em" }}>Operating Currencies</span>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)", marginTop: "3px" }}>
                  {profile.operatingCurrencies.functionalCurrency} (Functional)
                </div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  Settlement: {profile.operatingCurrencies.acceptedSettlementCurrencies.join(", ")}
                </div>
              </div>

              <div>
                <span style={{ fontSize: "11.5px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600, letterSpacing: "0.04em" }}>Contact & Dispatch</span>
                <div style={{ fontSize: "13px", color: "var(--text-primary)", marginTop: "3px" }}>{profile.contacts.primaryEmail}</div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>{profile.contacts.dispatchPhone || "No dispatch phone"}</div>
              </div>
            </div>

            {profile.addresses.length > 0 && (
              <div style={{ marginTop: "20px", paddingTop: "16px", borderTop: "1px dashed var(--border)", fontSize: "12.5px" }}>
                <span style={{ fontWeight: 600, color: "var(--text-secondary)" }}>Primary Headquarters: </span>
                <span style={{ color: "var(--text-primary)" }}>
                  {profile.addresses[0].street1}{profile.addresses[0].street2 ? `, ${profile.addresses[0].street2}` : ""}, {profile.addresses[0].city}, {profile.addresses[0].stateOrProvince} {profile.addresses[0].postalCode}, {profile.addresses[0].country}
                </span>
              </div>
            )}
          </div>

          {/* 2. Regulatory Identifiers & Operating Authority */}
          <div
            id="section-regulatory"
            style={{
              scrollMarginTop: "72px",
              background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
              border: "1px solid var(--border)",
              borderRadius: "12px",
              padding: "24px",
            }}
          >
            <div style={{ marginBottom: "20px", paddingBottom: "16px", borderBottom: "1px solid var(--border)" }}>
              <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)" }}>
                Regulatory Identifiers & Operating Authorities
              </div>
              <div style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "2px" }}>
                Government agency registration numbers, motor carrier authorities, and safety compliance ratings
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px" }}>
              <div style={{ padding: "14px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border)" }}>
                <span style={{ fontSize: "11px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600 }}>USDOT Number</span>
                <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)", marginTop: "4px" }}>
                  {profile.regulatoryIdentifiers.dotNumber || "Not Assigned"}
                </div>
              </div>

              <div style={{ padding: "14px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border)" }}>
                <span style={{ fontSize: "11px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600 }}>MC Operating Authority</span>
                <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)", marginTop: "4px" }}>
                  {profile.regulatoryIdentifiers.mcNumber ? `MC-${profile.regulatoryIdentifiers.mcNumber}` : "Not Assigned"}
                </div>
              </div>

              <div style={{ padding: "14px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border)" }}>
                <span style={{ fontSize: "11px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600 }}>SCAC Carrier Code</span>
                <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--accent, #6366f1)", marginTop: "4px" }}>
                  {profile.regulatoryIdentifiers.scacCode || "N/A"}
                </div>
              </div>

              <div style={{ padding: "14px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border)" }}>
                <span style={{ fontSize: "11px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600 }}>Federal EIN / Tax ID</span>
                <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)", marginTop: "4px" }}>
                  {profile.regulatoryIdentifiers.ein || "N/A"}
                </div>
              </div>

              <div style={{ padding: "14px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border)" }}>
                <span style={{ fontSize: "11px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600 }}>FMCSA Safety Rating</span>
                <div style={{ fontSize: "14px", fontWeight: 700, color: "var(--green, #10b981)", marginTop: "4px" }}>
                  ✓ {profile.regulatoryIdentifiers.fmcsaSafetyRating || "Not Rated"}
                </div>
              </div>
            </div>
          </div>

          {/* 3. Insurance & Operating Certificates */}
          <div
            id="section-certificates"
            style={{
              scrollMarginTop: "72px",
              background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
              border: "1px solid var(--border)",
              borderRadius: "12px",
              padding: "24px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "20px", paddingBottom: "16px", borderBottom: "1px solid var(--border)" }}>
              <div>
                <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)" }}>
                  Operating Authority & Insurance Certificates
                </div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "2px" }}>
                  Verified insurance policies, cargo liability bounds, and machine-readable compliance certificates
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddCertOpen(true)}
                style={{ padding: "6px 14px", borderRadius: "6px", background: "var(--accent, #6366f1)", color: "#ffffff", border: "none", fontSize: "12.5px", fontWeight: 600, cursor: "pointer" }}
              >
                + Add Certificate
              </button>
            </div>

            {profile.certificates.length === 0 ? (
              <div style={{ textAlign: "center", padding: "24px", color: "var(--text-secondary)", fontSize: "13px" }}>
                No certificates registered yet.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                {profile.certificates.map((cert) => (
                  <div
                    key={cert.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "14px 18px",
                      borderRadius: "8px",
                      background: "rgba(255, 255, 255, 0.02)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>{cert.name}</div>
                      <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
                        Issuer: {cert.issuer} • Cert #{cert.certificateNumber}
                        {cert.coverageAmount ? ` • Coverage: $${cert.coverageAmount.toLocaleString()} ${cert.currency}` : ""}
                      </div>
                    </div>
                    <span style={{ padding: "4px 10px", borderRadius: "12px", fontSize: "11.5px", fontWeight: 600, background: cert.status === "active" ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)", color: cert.status === "active" ? "var(--green, #10b981)" : "var(--red, #ef4444)" }}>
                      {cert.status.toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 4. Billing Plan & Infrastructure Capacity */}
          <div
            id="section-billing"
            style={{
              scrollMarginTop: "72px",
              background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
              border: "1px solid var(--border)",
              borderRadius: "12px",
              padding: "24px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "20px", paddingBottom: "16px", borderBottom: "1px solid var(--border)" }}>
              <div>
                <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)" }}>
                  Subscription Billing Plan & Capacity Limits
                </div>
                <div style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "2px" }}>
                  Autonomous execution quota, concurrent agent slots, and storage boundaries
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsChangePlanOpen(true)}
                style={{ padding: "6px 14px", borderRadius: "6px", background: "var(--bg-hover, rgba(255, 255, 255, 0.05))", border: "1px solid var(--border)", color: "var(--text-primary)", fontSize: "12.5px", fontWeight: 600, cursor: "pointer" }}
              >
                Change Billing Plan
              </button>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: "24px" }}>
              <div style={{ padding: "18px", borderRadius: "10px", background: "rgba(99, 102, 241, 0.08)", border: "1px solid rgba(99, 102, 241, 0.2)" }}>
                <span style={{ fontSize: "11px", color: "var(--accent, #6366f1)", fontWeight: 700, textTransform: "uppercase" }}>Active Tier</span>
                <div style={{ fontSize: "20px", fontWeight: 800, color: "var(--text-bright)", marginTop: "4px" }}>
                  {profile.billing.planName}
                </div>
                <div style={{ fontSize: "24px", fontWeight: 800, color: "var(--accent, #6366f1)", marginTop: "8px" }}>
                  ${profile.billing.monthlyPrice.toLocaleString()}<span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>/month</span>
                </div>
                <div style={{ fontSize: "12px", color: "var(--green, #10b981)", fontWeight: 600, marginTop: "6px" }}>
                  ● Status: {profile.billing.status.toUpperCase()}
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}>
                <div style={{ padding: "12px 16px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border)" }}>
                  <span style={{ fontSize: "11px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600 }}>Monthly Operations</span>
                  <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)", marginTop: "4px" }}>
                    {profile.billing.limits.maxMonthlyOperations === -1 ? "Unlimited" : profile.billing.limits.maxMonthlyOperations.toLocaleString()}
                  </div>
                </div>

                <div style={{ padding: "12px 16px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border)" }}>
                  <span style={{ fontSize: "11px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600 }}>Concurrent Agents</span>
                  <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)", marginTop: "4px" }}>
                    {profile.billing.limits.maxConcurrentAgents === -1 ? "Unlimited" : profile.billing.limits.maxConcurrentAgents} Slots
                  </div>
                </div>

                <div style={{ padding: "12px 16px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border)" }}>
                  <span style={{ fontSize: "11px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600 }}>Workspace Domains</span>
                  <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)", marginTop: "4px" }}>
                    {profile.billing.limits.maxWorkspaces === -1 ? "Unlimited" : profile.billing.limits.maxWorkspaces} Units
                  </div>
                </div>

                <div style={{ padding: "12px 16px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border)" }}>
                  <span style={{ fontSize: "11px", color: "var(--text-secondary)", textTransform: "uppercase", fontWeight: 600 }}>Storage WAL Boundary</span>
                  <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)", marginTop: "4px" }}>
                    {profile.billing.limits.allocatedStorageGb} GB
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 5. Sovereign Cryptographic Identity & Root Verification */}
          <div
            id="section-cryptographic"
            style={{
              scrollMarginTop: "72px",
              background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
              border: "1px solid var(--border)",
              borderRadius: "12px",
              padding: "24px",
            }}
          >
            <div style={{ marginBottom: "16px", paddingBottom: "14px", borderBottom: "1px solid var(--border)" }}>
              <div style={{ fontSize: "16px", fontWeight: 700, color: "var(--text-bright)" }}>
                Cryptographic Ground Truth & Root Verification
              </div>
              <div style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "2px" }}>
                RFC 8785 canonical profile hash, pure Ed25519 root authority public key, and offline provability
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "10px", fontSize: "12.5px", fontFamily: "var(--font-mono, monospace)" }}>
              <div>
                <strong style={{ color: "var(--text-secondary)" }}>Canonical Profile Digest (RFC 8785):</strong>{" "}
                <span style={{ color: "var(--green, #10b981)" }}>{profile.canonicalHash}</span>
              </div>
              <div>
                <strong style={{ color: "var(--text-secondary)" }}>Root Sovereign Public Key (Ed25519):</strong>{" "}
                <span style={{ wordBreak: "break-all", color: "var(--text-primary)" }}>{profile.rootAuthorityPublicKeyHex || "Initialized on node genesis"}</span>
              </div>
              <div>
                <strong style={{ color: "var(--text-secondary)" }}>Tenant URN:</strong>{" "}
                <span style={{ color: "var(--accent, #6366f1)" }}>urn:econara:tenant:{profile.companyId}</span>
              </div>
            </div>
          </div>
        </>
      ) : null}

      {/* 6. Appearance & Platform Theme */}
      <div
        id="section-appearance"
        style={{
          scrollMarginTop: "72px",
          background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
          border: "1px solid var(--border)",
          borderRadius: "12px",
          padding: "24px",
          display: "flex",
          flexDirection: "column",
          gap: "20px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: "16px", borderBottom: "1px solid var(--border)" }}>
          <div>
            <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>Appearance & Theme</div>
            <div style={{ fontSize: "12.5px", color: "var(--text-secondary)", marginTop: "2px" }}>
              Toggle between Dark and Light mode
            </div>
          </div>
          <ThemeToggle />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>Platform Version</div>
            <div style={{ fontSize: "12.5px", color: "var(--text-secondary)", marginTop: "2px" }}>
              Econara Autonomous Enterprise Kernel 1.0.0
            </div>
          </div>
          <span style={{ fontSize: "12px", color: "var(--green, #10b981)", fontWeight: 600 }}>Up to date</span>
        </div>
      </div>

      {/* Modal: Edit Legal Profile */}
      <Modal
        isOpen={isEditProfileOpen}
        onClose={() => setIsEditProfileOpen(false)}
        title="Edit Sovereign Legal Details"
        subtitle="Update corporate name, regulatory authorities, and contact parameters"
      >
        <form onSubmit={handleSaveProfile} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Legal Entity Name</label>
            <input
              type="text"
              value={editLegalName}
              onChange={(e) => setEditLegalName(e.target.value)}
              style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Trading Name (DBA)</label>
            <input
              type="text"
              value={editTradingName}
              onChange={(e) => setEditTradingName(e.target.value)}
              style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <div>
              <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>USDOT Number</label>
              <input
                type="text"
                value={editDotNumber}
                onChange={(e) => setEditDotNumber(e.target.value)}
                style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>MC Authority #</label>
              <input
                type="text"
                value={editMcNumber}
                onChange={(e) => setEditMcNumber(e.target.value)}
                style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
              />
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <div>
              <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>SCAC Code</label>
              <input
                type="text"
                value={editScacCode}
                onChange={(e) => setEditScacCode(e.target.value.toUpperCase())}
                style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Federal EIN</label>
              <input
                type="text"
                value={editEin}
                onChange={(e) => setEditEin(e.target.value)}
                style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
              />
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "12px" }}>
            <button
              type="button"
              onClick={() => setIsEditProfileOpen(false)}
              style={{ padding: "8px 16px", borderRadius: "6px", background: "transparent", border: "1px solid var(--border)", color: "var(--text-secondary)", fontSize: "12.5px", cursor: "pointer" }}
            >
              Cancel
            </button>
            <button
              type="submit"
              style={{ padding: "8px 20px", borderRadius: "6px", background: "var(--accent, #6366f1)", border: "none", color: "#ffffff", fontSize: "12.5px", fontWeight: 600, cursor: "pointer" }}
            >
              Save Profile
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Add Certificate */}
      <Modal
        isOpen={isAddCertOpen}
        onClose={() => setIsAddCertOpen(false)}
        title="Add Operating / Insurance Certificate"
        subtitle="Record tamper-evident insurance policy or regulatory authority document"
      >
        <form onSubmit={handleAddCertificate} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <div>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Certificate Type</label>
            <select
              value={newCertType}
              onChange={(e) => setNewCertType(e.target.value)}
              style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
            >
              <option value="liability_insurance">Commercial Auto / Public Liability</option>
              <option value="cargo_insurance">Motor Truck Cargo Insurance</option>
              <option value="operating_authority">Operating Authority Certificate</option>
              <option value="hazmat_permit">Hazardous Materials Safety Permit</option>
              <option value="customs_bond">Customs & Border Protection Bond</option>
              <option value="soc2_attestation">SOC2 Compliance Attestation</option>
            </select>
          </div>

          <div>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Policy / Certificate Name</label>
            <input
              type="text"
              placeholder="e.g. Primary Commercial Auto Liability Policy"
              value={newCertName}
              onChange={(e) => setNewCertName(e.target.value)}
              required
              style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <div>
              <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Issuing Underwriter / Agency</label>
              <input
                type="text"
                placeholder="e.g. Great West Casualty Company"
                value={newCertIssuer}
                onChange={(e) => setNewCertIssuer(e.target.value)}
                required
                style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Policy / Document Number</label>
              <input
                type="text"
                placeholder="e.g. GWC-992812"
                value={newCertNumber}
                onChange={(e) => setNewCertNumber(e.target.value)}
                required
                style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
              />
            </div>
          </div>

          <div>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>Coverage Limit ($ USD)</label>
            <input
              type="number"
              value={newCertCoverage}
              onChange={(e) => setNewCertCoverage(Number(e.target.value))}
              style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "rgba(0,0,0,0.3)", color: "#fff", fontSize: "13px" }}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "12px" }}>
            <button
              type="button"
              onClick={() => setIsAddCertOpen(false)}
              style={{ padding: "8px 16px", borderRadius: "6px", background: "transparent", border: "1px solid var(--border)", color: "var(--text-secondary)", fontSize: "12.5px", cursor: "pointer" }}
            >
              Cancel
            </button>
            <button
              type="submit"
              style={{ padding: "8px 20px", borderRadius: "6px", background: "var(--accent, #6366f1)", border: "none", color: "#ffffff", fontSize: "12.5px", fontWeight: 600, cursor: "pointer" }}
            >
              Add Certificate
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Change Billing Plan */}
      <Modal
        isOpen={isChangePlanOpen}
        onClose={() => setIsChangePlanOpen(false)}
        title="Select Enterprise Infrastructure Tier"
        subtitle="Upgrade or scale autonomous operations and agent concurrency limits"
      >
        <form onSubmit={handleChangePlan} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {(["starter", "growth", "enterprise", "sovereign_node"] as BillingPlanId[]).map((plan) => (
            <label
              key={plan}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "14px",
                borderRadius: "8px",
                border: newPlanId === plan ? "2px solid var(--accent, #6366f1)" : "1px solid var(--border)",
                background: newPlanId === plan ? "rgba(99, 102, 241, 0.08)" : "rgba(255, 255, 255, 0.02)",
                cursor: "pointer",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <input
                  type="radio"
                  name="billingPlan"
                  value={plan}
                  checked={newPlanId === plan}
                  onChange={() => setNewPlanId(plan)}
                />
                <div>
                  <div style={{ fontSize: "13.5px", fontWeight: 700, textTransform: "capitalize", color: "var(--text-bright)" }}>
                    {plan.replace("_", " ")}
                  </div>
                  <div style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
                    {plan === "starter" ? "$0/mo • 1k ops • 3 agents" : plan === "growth" ? "$499/mo • 50k ops • 15 agents" : plan === "enterprise" ? "$2,499/mo • 500k ops • 50 agents" : "$7,999/mo • Unlimited • Sovereign multi-sig"}
                  </div>
                </div>
              </div>
            </label>
          ))}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "12px" }}>
            <button
              type="button"
              onClick={() => setIsChangePlanOpen(false)}
              style={{ padding: "8px 16px", borderRadius: "6px", background: "transparent", border: "1px solid var(--border)", color: "var(--text-secondary)", fontSize: "12.5px", cursor: "pointer" }}
            >
              Cancel
            </button>
            <button
              type="submit"
              style={{ padding: "8px 20px", borderRadius: "6px", background: "var(--accent, #6366f1)", border: "none", color: "#ffffff", fontSize: "12.5px", fontWeight: 600, cursor: "pointer" }}
            >
              Update Billing Tier
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
