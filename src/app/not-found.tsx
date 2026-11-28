import Link from "next/link";

export default function NotFound() {
  return (
    <div style={{ maxWidth: "600px", margin: "80px auto", textAlign: "center", padding: "24px" }}>
      <h2 style={{ fontSize: "24px", fontWeight: 700, color: "var(--text-bright, #fff)", marginBottom: "8px" }}>
        Page Not Found
      </h2>
      <p style={{ fontSize: "14px", color: "var(--text-secondary)", marginBottom: "20px" }}>
        The requested page or enterprise substrate could not be located.
      </p>
      <Link
        href="/overview"
        style={{
          display: "inline-block",
          padding: "8px 16px",
          background: "var(--accent, #2596be)",
          color: "#fff",
          borderRadius: "6px",
          textDecoration: "none",
          fontSize: "13px",
          fontWeight: 600,
        }}
      >
        Return to Overview
      </Link>
    </div>
  );
}
