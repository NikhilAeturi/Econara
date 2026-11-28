"use client";

import React, { useState, useRef, useEffect } from "react";
import Modal from "./Modal";

export interface SovereignTenant {
  id: string;
  name: string;
  currencyUnit: string;
  status: "ONLINE" | "REHYDRATING" | "STANDBY";
  nodeType: "SOVEREIGN_NODE" | "FEDERATED_PEER";
}

const DEFAULT_TENANTS: SovereignTenant[] = [
  {
    id: "company-atlas",
    name: "Atlas Autonomous Enterprise",
    currencyUnit: "USD",
    status: "ONLINE",
    nodeType: "SOVEREIGN_NODE",
  },
];

export default function WorkspaceSelector() {
  const [tenants, setTenants] = useState<SovereignTenant[]>(DEFAULT_TENANTS);
  const [activeTenantId, setActiveTenantId] = useState<string>("company-atlas");
  const [isOpen, setIsOpen] = useState(false);
  const [isOnboardOpen, setIsOnboardOpen] = useState(false);

  // Onboard form state
  const [newCompanyId, setNewCompanyId] = useState("");
  const [newCompanyName, setNewCompanyName] = useState("");
  const [newCurrency, setNewCurrency] = useState("USD");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const dropdownRef = useRef<HTMLDivElement>(null);

  const activeTenant =
    tenants.find((t) => t.id === activeTenantId) || tenants[0];

  // Fetch tenants on mount
  useEffect(() => {
    async function loadTenants() {
      try {
        const res = await fetch("/api/runtime?section=tenants");
        if (res.ok) {
          const data = await res.json();
          if (data.tenants && Array.isArray(data.tenants)) {
            const mapped: SovereignTenant[] = data.tenants.map((t: any) => ({
              id: t.companyId || t.id,
              name: t.name || t.companyName || t.companyId,
              currencyUnit: t.currencyUnit || "USD",
              status: "ONLINE",
              nodeType: "SOVEREIGN_NODE",
            }));
            if (mapped.length > 0) {
              setTenants(mapped);
            }
          }
        }
      } catch {
        // Fallback to default
      }
    }
    loadTenants();
  }, []);

  // Close dropdown on outside click or Escape key
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsOpen(false);
      }
    }

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  async function handleOnboardTenant(e: React.FormEvent) {
    e.preventDefault();
    if (!newCompanyName.trim()) return;
    setIsLoading(true);
    setErrorMsg("");

    const formattedId =
      newCompanyId.trim() ||
      `company-${newCompanyName.toLowerCase().replace(/[^a-z0-9]/g, "-")}`;

    try {
      const res = await fetch("/api/runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "onboard_company",
          newCompanyId: formattedId,
          companyName: newCompanyName.trim(),
          currencyUnit: newCurrency.trim() || "USD",
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to onboard sovereign tenant");
      }

      const newTenant: SovereignTenant = {
        id: data.companyId,
        name: data.companyName,
        currencyUnit: data.currencyUnit,
        status: "ONLINE",
        nodeType: "SOVEREIGN_NODE",
      };

      setTenants((prev) => [...prev, newTenant]);
      setActiveTenantId(newTenant.id);
      setIsOnboardOpen(false);
      setNewCompanyId("");
      setNewCompanyName("");
    } catch (err: any) {
      setErrorMsg(err.message || String(err));
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <>
      <div
        ref={dropdownRef}
        style={{
          position: "relative",
          flex: 1,
          height: "100%",
          display: "flex",
          alignItems: "center",
        }}
      >
        {/* Trigger Button */}
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          aria-expanded={isOpen}
          style={{
            display: "flex",
            alignItems: "center",
            width: "100%",
            height: "100%",
            padding: "0 12px",
            background: isOpen ? "rgba(255, 255, 255, 0.05)" : "transparent",
            border: "none",
            cursor: "pointer",
            textAlign: "left",
            gap: "8px",
            transition: "background 0.15s ease",
            overflow: "hidden",
          }}
          onMouseEnter={(e) => {
            if (!isOpen) e.currentTarget.style.background = "rgba(255, 255, 255, 0.03)";
          }}
          onMouseLeave={(e) => {
            if (!isOpen) e.currentTarget.style.background = "transparent";
          }}
        >
          {/* Tenant Name & ID */}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontSize: "13px",
                fontWeight: 600,
                color: "var(--text-primary)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                letterSpacing: "-0.01em",
              }}
            >
              {activeTenant.name}
            </div>
            <div
              style={{
                fontSize: "10.5px",
                fontFamily: "monospace",
                color: "var(--text-muted)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                display: "flex",
                alignItems: "center",
                gap: "5px",
              }}
            >
              <span>{activeTenant.id}</span>
              <span>•</span>
              <span style={{ color: "#10b981" }}>Node Online</span>
            </div>
          </div>

          {/* Chevron */}
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{
              color: "var(--text-muted)",
              transform: isOpen ? "rotate(180deg)" : "rotate(0deg)",
              transition: "transform 0.15s ease",
              flexShrink: 0,
            }}
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>

        {/* Dropdown Menu */}
        {isOpen && (
          <div
            style={{
              position: "absolute",
              top: "calc(100% + 4px)",
              left: 4,
              width: "252px",
              background: "var(--bg-elevated, #141414)",
              border: "1px solid var(--border)",
              borderRadius: "8px",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.6)",
              zIndex: 9999,
              overflow: "hidden",
              animation: "fadeIn 0.1s ease",
            }}
          >
            {/* Header info */}
            <div
              style={{
                padding: "10px 12px 8px 12px",
                borderBottom: "1px solid var(--border)",
                background: "rgba(255, 255, 255, 0.02)",
              }}
            >
              <div
                style={{
                  fontSize: "10px",
                  fontWeight: 700,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  color: "var(--text-muted)",
                  marginBottom: "4px",
                }}
              >
                Sovereign Enterprise Enclave
              </div>
              <div
                style={{
                  fontSize: "11px",
                  fontFamily: "monospace",
                  color: "var(--accent, #2596be)",
                  wordBreak: "break-all",
                }}
              >
                Ed25519 • RFC 8032 Root
              </div>
            </div>

            {/* Tenant List */}
            <div style={{ maxHeight: "220px", overflowY: "auto", padding: "4px 0" }}>
              {tenants.map((tenant) => {
                const isSelected = tenant.id === activeTenant.id;
                return (
                  <button
                    key={tenant.id}
                    type="button"
                    onClick={() => {
                      setActiveTenantId(tenant.id);
                      setIsOpen(false);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      width: "100%",
                      padding: "8px 12px",
                      background: isSelected ? "rgba(37, 150, 190, 0.12)" : "transparent",
                      border: "none",
                      cursor: "pointer",
                      textAlign: "left",
                      gap: "8px",
                    }}
                    onMouseEnter={(e) => {
                      if (!isSelected) e.currentTarget.style.background = "var(--bg-hover)";
                    }}
                    onMouseLeave={(e) => {
                      if (!isSelected) e.currentTarget.style.background = "transparent";
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: "12.5px",
                          fontWeight: isSelected ? 600 : 400,
                          color: isSelected ? "var(--accent, #2596be)" : "var(--text-primary)",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {tenant.name}
                      </div>
                      <div
                        style={{
                          fontSize: "10px",
                          fontFamily: "monospace",
                          color: "var(--text-muted)",
                        }}
                      >
                        {tenant.id} • {tenant.currencyUnit}
                      </div>
                    </div>
                    {isSelected && (
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="var(--accent, #2596be)"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Bottom Actions */}
            <div
              style={{
                borderTop: "1px solid var(--border)",
                padding: "6px 6px",
                background: "rgba(255, 255, 255, 0.01)",
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setIsOnboardOpen(true);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  width: "100%",
                  padding: "7px 10px",
                  background: "transparent",
                  border: "none",
                  borderRadius: "5px",
                  color: "var(--text-secondary)",
                  fontSize: "12px",
                  fontWeight: 500,
                  cursor: "pointer",
                  textAlign: "left",
                  transition: "all 0.15s ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-hover)";
                  e.currentTarget.style.color = "var(--text-primary)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                  e.currentTarget.style.color = "var(--text-secondary)";
                }}
              >
                <span>+ New Company</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create New Company Modal */}
      <Modal
        isOpen={isOnboardOpen}
        onClose={() => setIsOnboardOpen(false)}
        title="Create New Company"
        subtitle="Establish an isolated enterprise runtime, genesis ledger, and dynamic ontology."
      >
        <form onSubmit={handleOnboardTenant} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {errorMsg && (
            <div
              style={{
                padding: "10px 12px",
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.3)",
                borderRadius: "6px",
                color: "#ef4444",
                fontSize: "12px",
              }}
            >
              {errorMsg}
            </div>
          )}

          <div>
            <label
              style={{
                display: "block",
                fontSize: "12px",
                fontWeight: 600,
                color: "var(--text-primary)",
                marginBottom: "6px",
              }}
            >
              Company Name
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Horizon Autonomous Freight Corp"
              value={newCompanyName}
              onChange={(e) => setNewCompanyName(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                background: "var(--bg-input, #1c1c1c)",
                border: "1px solid var(--border)",
                borderRadius: "6px",
                color: "var(--text-primary)",
                fontSize: "13px",
              }}
            />
          </div>

          <div>
            <label
              style={{
                display: "block",
                fontSize: "12px",
                fontWeight: 600,
                color: "var(--text-primary)",
                marginBottom: "6px",
              }}
            >
              Company ID (slug)
            </label>
            <input
              type="text"
              placeholder="company-horizon-freight (optional, auto-generated)"
              value={newCompanyId}
              onChange={(e) => setNewCompanyId(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                background: "var(--bg-input, #1c1c1c)",
                border: "1px solid var(--border)",
                borderRadius: "6px",
                color: "var(--text-primary)",
                fontSize: "13px",
                fontFamily: "monospace",
              }}
            />
          </div>

          <div>
            <label
              style={{
                display: "block",
                fontSize: "12px",
                fontWeight: 600,
                color: "var(--text-primary)",
                marginBottom: "6px",
              }}
            >
              Base Treasury Currency Unit
            </label>
            <select
              value={newCurrency}
              onChange={(e) => setNewCurrency(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                background: "var(--bg-input, #1c1c1c)",
                border: "1px solid var(--border)",
                borderRadius: "6px",
                color: "var(--text-primary)",
                fontSize: "13px",
              }}
            >
              <option value="USD">USD (United States Dollar)</option>
              <option value="EUR">EUR (Euro)</option>
              <option value="GBP">GBP (British Pound)</option>
              <option value="USDC">USDC (Cryptographic Stablecoin)</option>
            </select>
          </div>

          <div
            style={{
              padding: "10px 12px",
              background: "rgba(255, 255, 255, 0.02)",
              border: "1px solid var(--border)",
              borderRadius: "6px",
              fontSize: "11px",
              color: "var(--text-muted)",
            }}
          >
            🛡️ <strong>Cryptographic Isolation:</strong> Provisions an isolated 10-state FSM, Genesis block #0, dedicated State Footprint OCC tracker, and an Ed25519 identity keypair.
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: "10px",
              marginTop: "8px",
            }}
          >
            <button
              type="button"
              onClick={() => setIsOnboardOpen(false)}
              style={{
                padding: "8px 14px",
                background: "transparent",
                border: "1px solid var(--border)",
                borderRadius: "6px",
                color: "var(--text-secondary)",
                fontSize: "13px",
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading || !newCompanyName.trim()}
              style={{
                padding: "8px 16px",
                background: "var(--accent, #2596be)",
                border: "none",
                borderRadius: "6px",
                color: "#ffffff",
                fontSize: "13px",
                fontWeight: 600,
                cursor: isLoading ? "not-allowed" : "pointer",
                opacity: isLoading ? 0.7 : 1,
              }}
            >
              {isLoading ? "Creating Company..." : "Create Company"}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}
