"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body style={{ background: "#0e0f13", color: "#e5e7eb", fontFamily: "system-ui, sans-serif", padding: "48px 24px" }}>
        <div style={{ maxWidth: "520px", margin: "0 auto", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "8px", padding: "24px" }}>
          <h1 style={{ fontSize: "18px", margin: "0 0 8px" }}>Application error</h1>
          <p style={{ color: "#9ca3af", fontSize: "14px", margin: "0 0 16px" }}>
            {error.message || "An unexpected error occurred."}
          </p>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              background: "#2596be",
              color: "#fff",
              border: 0,
              borderRadius: "6px",
              padding: "8px 14px",
              cursor: "pointer",
              fontSize: "13px",
              fontWeight: 600,
            }}
          >
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
