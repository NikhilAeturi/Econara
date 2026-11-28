export default function ApiKeysPage() {
  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "24px" }}>
      <div>
        <h1 style={{ fontSize: "24px", fontWeight: 700, color: "var(--text-bright, #ffffff)", letterSpacing: "-0.02em" }}>
          API Keys
        </h1>
        <p style={{ fontSize: "14px", color: "var(--text-secondary)", marginTop: "4px" }}>
          Issue and rotate scoped secret tokens for programmatic access to the Econara API.
        </p>
      </div>
      <div
        style={{
          background: "var(--bg-card, rgba(18, 18, 18, 0.8))",
          border: "1px solid var(--border)",
          borderRadius: "10px",
          padding: "48px 24px",
          textAlign: "center",
        }}
      >
        <div style={{ fontSize: "36px", marginBottom: "12px" }}>🔑</div>
        <h3 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-primary)" }}>Active Credentials</h3>
        <p style={{ fontSize: "13px", color: "var(--text-secondary)", maxWidth: "420px", margin: "8px auto 0 auto" }}>
          Your production key is active and encrypted with AES-256.
        </p>
      </div>
    </div>
  );
}
