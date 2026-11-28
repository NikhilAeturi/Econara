"use client";

import React, { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { useNavigationLayout } from "@/context/NavigationLayoutContext";
import NavTooltip from "./NavTooltip";

export interface ContextualSidebarItem {
  id: string;
  label: string;
  subtitle?: string;
  icon: ReactNode;
  active?: boolean;
  count?: number;
  badge?: string;
  onClick?: () => void;
  href?: string;
}

export interface ContextualSidebarSection {
  title?: string;
  items: ContextualSidebarItem[];
}

export interface ContextualSidebarLayoutProps {
  title?: string;
  sidebarWidth?: number;
  collapsedWidth?: number;
  headerAction?: ReactNode;
  collapsedHeaderAction?: ReactNode;
  sections?: ContextualSidebarSection[];
  renderExtraContent?: (collapsed: boolean) => ReactNode;
  sidebarFooter?: (collapsed: boolean) => ReactNode;
  flush?: boolean;
  children: ReactNode;
}

export default function ContextualSidebarLayout({
  title,
  sidebarWidth = 244,
  collapsedWidth = 56,
  headerAction,
  collapsedHeaderAction,
  sections = [],
  renderExtraContent,
  sidebarFooter,
  flush = true,
  children,
}: ContextualSidebarLayoutProps) {
  const { isSecondaryCollapsed, toggleSecondarySidebar, registerSecondarySidebar } = useNavigationLayout();

  useEffect(() => {
    const unregister = registerSecondarySidebar();
    return unregister;
  }, [registerSecondarySidebar]);

  const currentWidth = isSecondaryCollapsed ? collapsedWidth : sidebarWidth;

  return (
    <div
      style={
        flush
          ? {
              margin: "-28px -32px",
              minHeight: "calc(100vh - 52px)",
              display: "flex",
              alignItems: "stretch",
            }
          : {
              minHeight: "calc(100vh - 52px)",
              display: "flex",
              alignItems: "stretch",
            }
      }
    >
      {/* ── Contextual Secondary Sidebar ── */}
      <aside
        style={{
          width: `${currentWidth}px`,
          minWidth: `${currentWidth}px`,
          flexShrink: 0,
          borderRight: "1px solid var(--border-subtle, var(--border))",
          background: "var(--bg-secondary)",
          display: "flex",
          flexDirection: "column",
          transition: "width 0.2s cubic-bezier(0.4, 0, 0.2, 1), min-width 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
          overflow: "hidden",
        }}
      >
        {/* Top Bar with Section Title & Collapse Toggle */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: isSecondaryCollapsed ? "center" : "space-between",
            padding: isSecondaryCollapsed ? "12px 8px" : "12px 12px 10px 14px",
            borderBottom: "1px solid var(--border-subtle, var(--border))",
            minHeight: "46px",
            flexShrink: 0,
          }}
        >
          {!isSecondaryCollapsed && (
            <span
              style={{
                fontSize: "12px",
                fontWeight: 700,
                letterSpacing: "0.04em",
                textTransform: "uppercase",
                color: "var(--text-secondary)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {title || "Navigation"}
            </span>
          )}
          <NavTooltip
            label={isSecondaryCollapsed ? `Expand ${title || "sidebar"}` : `Collapse ${title || "sidebar"}`}
            enabled={isSecondaryCollapsed}
          >
            <button
              type="button"
              onClick={toggleSecondarySidebar}
              aria-label={isSecondaryCollapsed ? "Expand contextual sidebar" : "Collapse contextual sidebar"}
              title={isSecondaryCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: "28px",
                height: "28px",
                borderRadius: "6px",
                border: "1px solid transparent",
                background: "transparent",
                color: "var(--text-dim, #71717a)",
                cursor: "pointer",
                transition: "background 0.15s ease, color 0.15s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "var(--bg-hover)";
                e.currentTarget.style.color = "var(--text-primary)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
                e.currentTarget.style.color = "var(--text-dim, #71717a)";
              }}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{
                  transform: isSecondaryCollapsed ? "rotate(180deg)" : "none",
                  transition: "transform 0.2s ease",
                }}
              >
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M9 3v18" />
                <path d="m16 15-3-3 3-3" />
              </svg>
            </button>
          </NavTooltip>
        </div>

        {/* Scrollable Body */}
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: isSecondaryCollapsed ? "12px 8px" : "14px 10px",
            display: "flex",
            flexDirection: "column",
            gap: isSecondaryCollapsed ? "10px" : "16px",
          }}
        >
          {/* Optional Header CTA */}
          {isSecondaryCollapsed ? collapsedHeaderAction : headerAction}

          {/* Declarative Sections */}
          {sections.map((section, sIdx) => (
            <div key={sIdx} style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
              {section.title &&
                (isSecondaryCollapsed ? (
                  sIdx > 0 && (
                    <div
                      style={{
                        height: "1px",
                        width: "24px",
                        background: "var(--border-subtle, var(--border))",
                        margin: "2px auto 4px",
                      }}
                    />
                  )
                ) : (
                  <div
                    style={{
                      fontSize: "10.5px",
                      fontWeight: 700,
                      letterSpacing: "0.06em",
                      textTransform: "uppercase",
                      color: "var(--text-dim)",
                      padding: "2px 8px 4px",
                    }}
                  >
                    {section.title}
                  </div>
                ))}

              {section.items.map((item) => {
                const active = Boolean(item.active);
                const badgeText =
                  item.badge ?? (item.count !== undefined && item.count > 0 ? String(item.count) : undefined);

                const itemStyle: React.CSSProperties = isSecondaryCollapsed
                  ? {
                      position: "relative",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: "38px",
                      height: "38px",
                      borderRadius: "7px",
                      border: active ? "1px solid var(--border-subtle, var(--border))" : "1px solid transparent",
                      background: active ? "var(--bg-hover)" : "transparent",
                      color: active ? "var(--accent, #2596be)" : "var(--text-secondary)",
                      cursor: "pointer",
                      textDecoration: "none",
                      transition: "background 0.15s ease, color 0.15s ease",
                    }
                  : {
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      width: "100%",
                      padding: "8px 10px",
                      borderRadius: "7px",
                      border: active ? "1px solid var(--border-subtle, var(--border))" : "1px solid transparent",
                      background: active ? "var(--bg-hover)" : "transparent",
                      color: active ? "var(--text-bright)" : "var(--text-secondary)",
                      fontSize: "13px",
                      fontWeight: active ? 600 : 450,
                      cursor: "pointer",
                      textAlign: "left",
                      textDecoration: "none",
                      transition: "background 0.15s ease, color 0.15s ease",
                    };

                const inner = isSecondaryCollapsed ? (
                  <>
                    <span style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {item.icon}
                    </span>
                    {badgeText && (
                      <span
                        style={{
                          position: "absolute",
                          top: "5px",
                          right: "5px",
                          width: "6px",
                          height: "6px",
                          borderRadius: "50%",
                          background: "var(--accent, #2596be)",
                        }}
                      />
                    )}
                  </>
                ) : (
                  <>
                    <span
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "9px",
                        minWidth: 0,
                        overflow: "hidden",
                      }}
                    >
                      <span
                        style={{
                          display: "flex",
                          alignItems: "center",
                          flexShrink: 0,
                          color: active ? "var(--accent, #2596be)" : "inherit",
                          opacity: active ? 1 : 0.8,
                        }}
                      >
                        {item.icon}
                      </span>
                      <span
                        style={{
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {item.label}
                      </span>
                    </span>
                    {badgeText && (
                      <span
                        style={{
                          fontSize: "10.5px",
                          fontWeight: 600,
                          padding: "1px 6px",
                          borderRadius: "10px",
                          background: "rgba(255,255,255,0.06)",
                          color: "var(--text-dim)",
                          flexShrink: 0,
                        }}
                      >
                        {badgeText}
                      </span>
                    )}
                  </>
                );

                return (
                  <NavTooltip
                    key={item.id}
                    label={item.label}
                    subtitle={item.subtitle}
                    badge={badgeText}
                    enabled={isSecondaryCollapsed}
                  >
                    {item.href ? (
                      <Link href={item.href} style={itemStyle}>
                        {inner}
                      </Link>
                    ) : (
                      <button type="button" onClick={item.onClick} style={itemStyle}>
                        {inner}
                      </button>
                    )}
                  </NavTooltip>
                );
              })}
            </div>
          ))}

          {/* Optional Custom Extra Content (e.g. Workspace Tree, Storage Sources) */}
          {renderExtraContent && renderExtraContent(isSecondaryCollapsed)}
        </div>

        {/* Optional Footer */}
        {sidebarFooter && (
          <div
            style={{
              borderTop: "1px solid var(--border-subtle, var(--border))",
              padding: isSecondaryCollapsed ? "10px 8px" : "10px 12px",
              flexShrink: 0,
            }}
          >
            {sidebarFooter(isSecondaryCollapsed)}
          </div>
        )}
      </aside>

      {/* ── Main Content Area ── */}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>{children}</div>
    </div>
  );
}
