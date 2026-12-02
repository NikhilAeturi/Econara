"use client";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="console-page console-stack" style={{ maxWidth: "560px", margin: "48px auto" }}>
      <section className="console-panel console-stack">
        <h1>Something went wrong</h1>
        <p className="console-muted">{error.message || "An unexpected error occurred."}</p>
        <div>
          <button type="button" className="console-button" onClick={() => reset()}>
            Try again
          </button>
        </div>
      </section>
    </div>
  );
}
