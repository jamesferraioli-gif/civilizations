"use client";

/** Last resort: shown when even the page frame fails. It has to bring its own html and body. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          minHeight: "100vh",
          margin: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "1rem",
          padding: "2rem",
          textAlign: "center",
          background: "#0c0a09",
          color: "#f5f5f4",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <h1 style={{ fontSize: "1.875rem", margin: 0 }}>Something went wrong</h1>
        <p style={{ color: "#a8a29e", maxWidth: "28rem", margin: 0 }}>
          Civilizations could not load. Any action you already saved is still saved.
        </p>
        <button
          type="button"
          onClick={reset}
          style={{
            padding: "0.5rem 1rem",
            borderRadius: "0.375rem",
            border: 0,
            background: "#f5f5f4",
            color: "#1c1917",
            fontSize: "1rem",
            cursor: "pointer",
          }}
        >
          Try again
        </button>
      </body>
    </html>
  );
}
