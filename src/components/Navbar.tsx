"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { Menu } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { getRouteMetadata } from "./navigation";

import { useNavigationLayout } from "@/context/NavigationLayoutContext";
import { useHierarchy } from "@/context/HierarchyContext";
import { useCapBACAuth } from "@/context/CapBACAuthContext";

export default function Navbar({ mobileNavigation = false, onToggleNavigation }: { mobileNavigation?: boolean; onToggleNavigation?: () => void }) {
  const { activeActor, operator } = useCapBACAuth();
  const { searchShortcut } = useNavigationLayout();
  const { permissions } = useHierarchy();
  const [signOutError, setSignOutError] = useState("");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const routeMeta = getRouteMetadata(pathname, searchParams?.get("tab"));

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside() {
      setShowUserMenu(false);
    }
    if (showUserMenu) {
      window.addEventListener("click", handleClickOutside);
      return () => window.removeEventListener("click", handleClickOutside);
    }
  }, [showUserMenu]);

  return (
    <header
      className="app-navbar"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        height: "52px",
        padding: "0 20px",
        borderBottom: "1px solid var(--border)",
        background: "var(--bg-secondary)",
        position: "fixed",
        top: 0,
        left: "var(--sidebar-width, 260px)",
        right: 0,
        zIndex: 50,
        transition: "left 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
      }}
    >
      {/* Left: Dynamic Route Icon & Title */}
      <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
        <button type="button" className="mobile-nav-toggle" aria-label="Open navigation" aria-expanded={mobileNavigation} onClick={onToggleNavigation}>
          <Menu size={20} aria-hidden />
        </button>
        <div style={{ color: "var(--accent, #2596be)", flexShrink: 0, display: "flex", alignItems: "center" }}>
          {routeMeta.icon}
        </div>
        <span
          style={{
            fontSize: "14px",
            fontWeight: 650,
            color: "var(--text-primary)",
            letterSpacing: "-0.01em",
          }}
        >
          {routeMeta.label}
        </span>
      </div>

      {/* Right: Actions & User Avatar */}
      <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
        {/* Quick Search Button */}
        <button
          onClick={() => {
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }));
          }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "6px",
            background: "transparent",
            border: "1px solid var(--border)",
            borderRadius: "6px",
            padding: "4px 8px",
            color: "var(--text-secondary)",
            fontSize: "12px",
            cursor: "pointer",
          }}
          aria-label="Quick search"
          aria-keyshortcuts="Control+K Meta+K"
          title={`Quick search (${searchShortcut})`}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <span>{searchShortcut}</span>
        </button>

        {/* Notifications Icon */}
        <Link
          href="/inbox"
          prefetch={false}
          style={{
            position: "relative",
            background: "transparent",
            border: "none",
            color: "var(--text-secondary)",
            cursor: "pointer",
            padding: "4px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            textDecoration: "none",
          }}
          title="Approval inbox" aria-label="Approval inbox"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M13.73 21a2 2 0 0 1-3.46 0" />
          </svg>

        </Link>

        {/* User Profile */}
        <div style={{ position: "relative" }} onClick={(e) => e.stopPropagation()}>
          <button
            onClick={() => setShowUserMenu(!showUserMenu)}
            style={{
              width: "28px",
              height: "28px",
              borderRadius: "50%",
              background: "var(--accent-dim, rgba(37, 150, 190, 0.15))",
              border: "1px solid var(--accent, #2596be)",
              color: "var(--accent, #2596be)",
              fontWeight: 700,
              fontSize: "12px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              outline: "none",
              padding: 0,
            }}
            title="Account Menu"
          >
            {activeActor.name.trim().slice(0, 1).toUpperCase() || "E"}
          </button>

          {/* User Dropdown */}
          {showUserMenu && (
            <div
              style={{
                position: "absolute",
                top: "36px",
                right: 0,
                width: "210px",
                background: "var(--bg-card-solid, #141414)",
                border: "1px solid var(--border)",
                borderRadius: "8px",
                boxShadow: "0 10px 25px rgba(0,0,0,0.3)",
                zIndex: 1000,
                padding: "6px",
                display: "flex",
                flexDirection: "column",
                gap: "2px",
              }}
            >
              <div style={{ padding: "8px", borderBottom: "1px solid var(--border)", marginBottom: "4px" }}>
                <div style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--text-primary)" }}>{activeActor.name}</div>
                <div style={{ fontSize: "11px", color: "var(--text-dim)" }}>{operator ? "Instance access" : "Company account"}</div>
              </div>
              <Link
                href="/settings"
                prefetch={false}
                onClick={() => setShowUserMenu(false)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "6px 8px",
                  fontSize: "12px",
                  color: "var(--text-secondary)",
                  textDecoration: "none",
                  borderRadius: "5px",
                  transition: "background 0.15s ease",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
              >
                Settings
              </Link>
              <button className="console-button console-button-secondary" type="button" onClick={async () => {
                try {
                  const response = await fetch("/api/session", { method: "DELETE" });
                  if (!response.ok) throw new Error();
                  sessionStorage.removeItem("econara:company");
                  window.location.assign("/sign-in");
                } catch {
                  setSignOutError("Unable to sign out.");
                }
              }}>Sign out</button>
              {signOutError && <p role="alert">{signOutError}</p>}
              {permissions.administer && <Link
                href="/api-keys"
                prefetch={false}
                onClick={() => setShowUserMenu(false)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "6px 8px",
                  fontSize: "12px",
                  color: "var(--text-secondary)",
                  textDecoration: "none",
                  borderRadius: "5px",
                  transition: "background 0.15s ease",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--bg-hover)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
              >
                API credentials
              </Link>}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
