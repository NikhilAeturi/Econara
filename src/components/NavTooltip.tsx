"use client";

import React, { useState, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface NavTooltipProps {
  label: string;
  subtitle?: string;
  badge?: string;
  enabled?: boolean;
  children: ReactNode;
}

export default function NavTooltip({
  label,
  subtitle,
  badge,
  enabled = true,
  children,
}: NavTooltipProps) {
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  if (!enabled) {
    return <>{children}</>;
  }

  function showTooltip() {
    if (!wrapperRef.current) return;
    const rect = wrapperRef.current.getBoundingClientRect();
    setCoords({
      top: rect.top + rect.height / 2,
      left: rect.right + 10,
    });
  }

  function hideTooltip() {
    setCoords(null);
  }

  return (
    <div
      ref={wrapperRef}
      onMouseEnter={showTooltip}
      onMouseLeave={hideTooltip}
      onFocus={showTooltip}
      onBlur={hideTooltip}
      style={{ display: "flex", width: "100%", justifyContent: "center" }}
    >
      {children}
      {coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: "fixed",
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              transform: "translateY(-50%)",
              zIndex: 9999,
              pointerEvents: "none",
              background: "var(--bg-card-solid, #141414)",
              border: "1px solid var(--border, #3f3f46)",
              borderRadius: "7px",
              padding: "6px 10px",
              boxShadow: "0 8px 24px rgba(0, 0, 0, 0.45)",
              whiteSpace: "nowrap",
              maxWidth: "240px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--text-bright, #ffffff)" }}>
                {label}
              </span>
              {badge && (
                <span
                  style={{
                    fontSize: "10px",
                    fontWeight: 700,
                    padding: "1px 6px",
                    borderRadius: "10px",
                    background: "rgba(37, 150, 190, 0.2)",
                    color: "var(--accent, #2596be)",
                  }}
                >
                  {badge}
                </span>
              )}
            </div>
            {subtitle && (
              <div
                style={{
                  fontSize: "11px",
                  color: "var(--text-dim, #71717a)",
                  marginTop: "2px",
                  whiteSpace: "normal",
                }}
              >
                {subtitle}
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
