"use client";

import { useState, useRef } from "react";
import Link from "next/link";

export default function OverviewPage() {
  const [query, setQuery] = useState("");
  const [isListening, setIsListening] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const now = new Date();
  const dayNumber = now.getDate();
  const weekday = now.toLocaleDateString("en-US", { weekday: "short" });
  const monthName = now.toLocaleDateString("en-US", { month: "long" });

  function handleAskSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    // Dispatch Cmd+K / Ctrl+K to open the global CommandPalette if available
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })
    );
  }

  function handleVoiceToggle() {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      inputRef.current?.focus();
      return;
    }

    if (isListening) {
      setIsListening(false);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    setIsListening(true);
    recognition.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript || "";
      if (transcript) setQuery(transcript);
      setIsListening(false);
      inputRef.current?.focus();
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
    recognition.start();
  }

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto" }}>
      {/* ── Top Executive Header Bar ── */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "24px",
          padding: "8px 0",
        }}
      >
        {/* Left: Date Badge + Tasks CTA + Calendar */}
        <div style={{ display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap" }}>
          {/* Circular Day Number */}
          <div
            style={{
              width: "64px",
              height: "64px",
              borderRadius: "9999px",
              background: "var(--bg-card-solid)",
              border: "1px solid var(--border-color-light)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "20px",
              fontWeight: 600,
              color: "var(--text-bright)",
              flexShrink: 0,
            }}
          >
            {dayNumber}
          </div>

          {/* Weekday & Month */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              fontSize: "13px",
              lineHeight: 1.35,
              fontWeight: 500,
              color: "var(--text-primary)",
            }}
          >
            <span>{weekday},</span>
            <span>{monthName}</span>
          </div>

          {/* Subtle Vertical Divider */}
          <div
            style={{
              width: "1px",
              height: "28px",
              background: "var(--border-color-light)",
              margin: "0 4px",
            }}
          />

          {/* Show my Tasks Pill Button */}
          <Link
            href="/operations"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "14px",
              padding: "12px 22px",
              borderRadius: "9999px",
              background: "#df5d3d",
              color: "#ffffff",
              fontSize: "13px",
              fontWeight: 500,
              textDecoration: "none",
              transition: "opacity 0.15s ease, transform 0.15s ease",
              whiteSpace: "nowrap",
            }}
          >
            <span>Show my Tasks</span>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="5" y1="12" x2="19" y2="12" />
              <polyline points="12 5 19 12 12 19" />
            </svg>
          </Link>

          {/* Circular Calendar Button with Notification Dot */}
          <Link
            href="/operations"
            aria-label="Schedule & Governance Calendar"
            style={{
              position: "relative",
              width: "44px",
              height: "44px",
              borderRadius: "9999px",
              background: "var(--bg-card-solid)",
              border: "1px solid var(--border-color-light)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text-primary)",
              textDecoration: "none",
              flexShrink: 0,
            }}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            <span
              style={{
                position: "absolute",
                top: "2px",
                right: "2px",
                width: "8px",
                height: "8px",
                borderRadius: "9999px",
                background: "#df5d3d",
              }}
            />
          </Link>
        </div>

        {/* Right: Conversational Prompt + Mic Button */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "28px",
            flex: "1 1 360px",
            justifyContent: "flex-end",
          }}
        >
          <form
            onSubmit={handleAskSubmit}
            style={{
              display: "flex",
              flexDirection: "column",
              minWidth: "260px",
              maxWidth: "380px",
              width: "100%",
            }}
          >
            <div
              style={{
                fontSize: "26px",
                fontWeight: 500,
                letterSpacing: "-0.025em",
                lineHeight: 1.2,
                color: "var(--text-bright)",
              }}
            >
              Hey, Need help?{" "}
              <span role="img" aria-label="wave">
                👋
              </span>
            </div>
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Just ask me anything!"
              aria-label="Ask Econara anything"
              style={{
                background: "transparent",
                border: "none",
                outline: "none",
                fontSize: "26px",
                fontWeight: 400,
                letterSpacing: "-0.025em",
                lineHeight: 1.25,
                color: "var(--text-primary)",
                caretColor: "var(--text-bright)",
                width: "100%",
                padding: 0,
                marginTop: "2px",
              }}
            />
          </form>

          {/* Circular Microphone Button */}
          <button
            type="button"
            onClick={handleVoiceToggle}
            aria-label={isListening ? "Stop listening" : "Voice input"}
            style={{
              width: "64px",
              height: "64px",
              borderRadius: "9999px",
              background: isListening ? "rgba(223, 93, 61, 0.14)" : "var(--bg-card-solid)",
              border: `1px solid ${isListening ? "#df5d3d" : "var(--border-color-light)"}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: isListening ? "#df5d3d" : "var(--text-bright)",
              cursor: "pointer",
              flexShrink: 0,
              transition: "border-color 0.15s ease, background 0.15s ease",
            }}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="22" />
            </svg>
          </button>
        </div>
      </header>
    </div>
  );
}
