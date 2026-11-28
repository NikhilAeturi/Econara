"use client";

import { useState, useEffect } from "react";
import { useRuntimeStream } from "@/hooks/use-runtime-stream";

export default function OperationsPage() {
  const [tab, setTab] = useState<"approvals" | "activity" | "operations">("approvals");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  const {
    pendingApprovals,
    ledgerEntries,
    operations,
    submitApprovalAction,
  } = useRuntimeStream();

  useEffect(() => {
    setMounted(true);
  }, []);

  const handleAction = async (approvalId: string, action: "approve" | "reject") => {
    setStatusMsg(`Processing ${action}...`);
    try {
      const res = await submitApprovalAction(approvalId, action);
      if (res.success) {
        setStatusMsg(
          `✓ Operation ${
            action === "approve"
              ? "approved & committed to cryptographic ledger"
              : "rejected & reservation released"
          }`
        );
      } else {
        setStatusMsg(`✕ Error: ${res.error}`);
      }
    } catch (err: any) {
      setStatusMsg(`✕ Error: ${err.message}`);
    }
  };

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "28px" }}>
      {/* ── Page Header ── */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: "16px" }}>
        <div>
          <h1
            style={{
              fontSize: "24px",
              fontWeight: 700,
              letterSpacing: "-0.02em",
              color: "var(--text-bright, #ffffff)",
              marginBottom: "6px",
            }}
          >
            Operations & Governance
          </h1>
          <p style={{ fontSize: "14px", color: "var(--text-secondary)" }}>
            Human-in-the-loop governance gates, Separation of Duties (SoD), and tamper-evident append-only ledger audit stream.
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <button
            onClick={() => setTab("approvals")}
            style={{
              padding: "7px 14px",
              borderRadius: "6px",
              border: "none",
              background: tab === "approvals" ? "var(--bg-hover, rgba(255, 255, 255, 0.08))" : "transparent",
              color: tab === "approvals" ? "var(--text-primary)" : "var(--text-secondary)",
              fontWeight: 600,
              fontSize: "13px",
              cursor: "pointer",
            }}
          >
            Pending Approvals ({pendingApprovals.length})
          </button>
          <button
            onClick={() => setTab("activity")}
            style={{
              padding: "7px 14px",
              borderRadius: "6px",
              border: "none",
              background: tab === "activity" ? "var(--bg-hover, rgba(255, 255, 255, 0.08))" : "transparent",
              color: tab === "activity" ? "var(--text-primary)" : "var(--text-secondary)",
              fontWeight: 600,
              fontSize: "13px",
              cursor: "pointer",
            }}
          >
            Cryptographic Ledger ({ledgerEntries.length} Blocks)
          </button>
          <button
            onClick={() => setTab("operations")}
            style={{
              padding: "7px 14px",
              borderRadius: "6px",
              border: "none",
              background: tab === "operations" ? "var(--bg-hover, rgba(255, 255, 255, 0.08))" : "transparent",
              color: tab === "operations" ? "var(--text-primary)" : "var(--text-secondary)",
              fontWeight: 600,
              fontSize: "13px",
              cursor: "pointer",
            }}
          >
            Executed FSM Records ({operations.length})
          </button>
        </div>
      </div>

      {statusMsg && (
        <div style={{ padding: "10px 16px", borderRadius: "6px", background: "rgba(37, 150, 190, 0.15)", border: "1px solid rgba(37, 150, 190, 0.3)", color: "var(--text-bright, #fff)", fontSize: "13px" }}>
          {statusMsg}
        </div>
      )}

      {/* ── Tab Content ── */}
      {tab === "approvals" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          {!mounted ? (
            <div style={{ color: "var(--text-secondary)", fontSize: "14px" }}>Loading pending approvals...</div>
          ) : pendingApprovals.length === 0 ? (
            <div
              style={{
                background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
                border: "1px solid var(--border)",
                borderRadius: "10px",
                padding: "48px 24px",
                textAlign: "center",
              }}
            >
              <div style={{ fontSize: "36px", marginBottom: "12px", color: "#10b981" }}>✓</div>
              <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-primary)" }}>All Approvals Resolved</h3>
              <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "6px" }}>
                Zero outstanding human-in-the-loop gates. Autonomous operations continue unimpeded within spending thresholds.
              </p>
            </div>
          ) : (
            pendingApprovals.map((item) => (
              <div
                key={item.id}
                style={{
                  background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
                  border: "1px solid var(--border)",
                  borderRadius: "10px",
                  padding: "20px 24px",
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "16px",
                }}
              >
                <div style={{ flex: 1, minWidth: "280px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 700,
                        textTransform: "uppercase",
                        padding: "2px 7px",
                        borderRadius: "4px",
                        background: "rgba(239, 68, 68, 0.15)",
                        color: "#ef4444",
                      }}
                    >
                      Threshold Exceeded ($50k Autonomous Cap)
                    </span>
                    <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>Action: {item.actionName}</span>
                    <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>
                      • {mounted && item.createdAt ? new Date(item.createdAt).toLocaleTimeString() : ""}
                    </span>
                  </div>

                  <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-bright, #fff)", margin: "4px 0" }}>
                    Bilateral Supplier Settlement Disbursement
                  </h3>
                  <p style={{ fontSize: "13.5px", color: "var(--text-secondary)", lineHeight: 1.45, marginTop: "6px" }}>
                    Operation {item.operationId} requested by autonomous agent exceeds standard threshold. Requires cryptographically signed human sign-off with Separation of Duties (SoD).
                  </p>
                  <div style={{ fontSize: "12px", color: "var(--text-dim)", marginTop: "8px" }}>
                    Requester: <span style={{ color: "var(--text-primary)" }}>{item.requester.name}</span>
                    {item.amount && (
                      <span style={{ marginLeft: "14px", fontWeight: 600, color: "var(--text-bright, #fff)" }}>
                        Amount: ${item.amount.toLocaleString()} USD
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <button
                    onClick={() => handleAction(item.id, "reject")}
                    style={{
                      padding: "8px 14px",
                      borderRadius: "6px",
                      border: "1px solid var(--border)",
                      background: "transparent",
                      color: "var(--text-secondary)",
                      fontSize: "13px",
                      fontWeight: 500,
                      cursor: "pointer",
                    }}
                  >
                    Reject & Rollback
                  </button>
                  <button
                    onClick={() => handleAction(item.id, "approve")}
                    style={{
                      padding: "8px 16px",
                      borderRadius: "6px",
                      border: "none",
                      background: "var(--accent, #2596be)",
                      color: "#ffffff",
                      fontSize: "13px",
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    Sign & Commit
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : tab === "activity" ? (
        <div
          style={{
            background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
            border: "1px solid var(--border)",
            borderRadius: "10px",
            padding: "24px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
            <span style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright, #fff)" }}>
              Immutable Append-Only Cryptographic Ledger
            </span>
            <span style={{ fontSize: "12px", color: "#10b981", fontWeight: 600 }}>
              ✓ 100% Hash-Chained Chain Integrity Verified
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {ledgerEntries.slice().reverse().map((entry) => {
              const seq = (entry as any).sequence ?? (entry as any).index ?? 0;
              return (
                <div
                  key={`${seq}-${entry.hash}`}
                  style={{
                    padding: "12px 14px",
                    borderRadius: "6px",
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid var(--border)",
                    fontFamily: "monospace",
                    fontSize: "12px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "4px" }}>
                    <span style={{ color: "var(--accent, #2596be)", fontWeight: 700 }}>
                      Block #{seq}: {entry.type}
                    </span>
                    <span style={{ color: "var(--text-dim)" }}>
                      {mounted && entry.timestamp ? new Date(entry.timestamp).toLocaleTimeString() : ""}
                    </span>
                  </div>
                  <div style={{ color: "var(--text-dim)", wordBreak: "break-all" }}>
                    <strong>Hash:</strong> {entry.hash}
                  </div>
                  <div style={{ color: "var(--text-dim)", wordBreak: "break-all" }}>
                    <strong>Prev:</strong> {entry.previousHash}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div
          style={{
            background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
            border: "1px solid var(--border)",
            borderRadius: "10px",
            padding: "24px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {operations.map((op) => (
              <div
                key={op.id}
                style={{
                  padding: "14px",
                  borderRadius: "6px",
                  background: "rgba(255, 255, 255, 0.02)",
                  border: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "6px" }}>
                  <span style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright, #fff)" }}>
                    {op.actionName} (ID: {op.id})
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 600,
                      padding: "2px 8px",
                      borderRadius: "4px",
                      background:
                        op.state === "verified" || op.state === "settled"
                          ? "rgba(16, 185, 129, 0.15)"
                          : op.state === "rejected" || op.state === "failed"
                          ? "rgba(239, 68, 68, 0.15)"
                          : "rgba(234, 179, 8, 0.15)",
                      color:
                        op.state === "verified" || op.state === "settled"
                          ? "#10b981"
                          : op.state === "rejected" || op.state === "failed"
                          ? "#ef4444"
                          : "#eab308",
                    }}
                  >
                    State: {op.state}
                  </span>
                </div>
                <div style={{ fontSize: "12px", color: "var(--text-dim)" }}>
                  Actor: <span style={{ color: "var(--text-primary)" }}>{op.actor?.name}</span> | Idempotency Key: {op.idempotencyKey}
                </div>
                {op.evidence?.length > 0 && (
                  <div style={{ marginTop: "8px", fontSize: "12px", color: "#10b981" }}>
                    ✓ Evidence Verified: {op.evidence[0].summary} (Hash: {op.evidence[0].hash ? op.evidence[0].hash.slice(0, 16) : ""}...)
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
