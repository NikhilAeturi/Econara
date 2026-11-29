"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "./ThemeProvider";
import { useHierarchy } from "@/context/HierarchyContext";

interface CommandItem {
  id: string;
  title: string;
  category: "Quick Actions" | "Overview" | "Company Overview" | "Ecosystem & Platform";
  icon: string;
  shortcut?: string;
  action: () => void;
  description?: string;
}

export default function CommandPalette() {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const { permissions, workspaces, projects } = useHierarchy();

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);

  // Open / close shortcut
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      } else if (e.key === "Escape" && isOpen) {
        setIsOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  // Focus input on open
  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  const close = useCallback(() => setIsOpen(false), []);

  const pages = [
    { title: "Overview", href: "/overview", icon: "⊞" },
    { title: "My work", href: "/my-work", icon: "☑" },
    { title: "Apps", href: "/applications", icon: "◇" },
    { title: "Workspaces", href: "/workspaces", icon: "◇" },
    { title: "Projects", href: "/projects", icon: "▤" },
    { title: "Operations", href: "/operations", icon: "≡" },
    { title: "Approval inbox", href: "/inbox", icon: "◉" },
    ...(permissions.viewCompany ? [
      { title: "Company resources", href: "/analytics", icon: "▥" },
      { title: "Company files", href: "/files", icon: "▤" },
      { title: "Company commitments", href: "/commitments", icon: "□" },
    ] : []),
    ...(permissions.administer ? [
      { title: "People & access", href: "/people-access", icon: "♙" },
      { title: "Audit ledger", href: "/security", icon: "◈" },
    ] : []),
    { title: "Settings", href: "/settings", icon: "⚙" },
    ...workspaces.map(({ id, name }) => ({ title: name, href: `/workspaces/${id}`, icon: "◇" })),
    ...projects.map(({ id, name }) => ({ title: name, href: `/projects/${id}`, icon: "▤" })),
  ];

  const commands: CommandItem[] = [
    {
      id: "theme", title: `Use ${theme === "dark" ? "light" : "dark"} theme`,
      category: "Quick Actions", icon: theme === "dark" ? "☀" : "☾",
      action: () => { toggleTheme(); close(); },
    },
    ...pages.map(({ title, href, icon }): CommandItem => ({
      id: href, title, icon, category: "Overview", action: () => { close(); router.push(href); },
    })),
  ];

  const filteredCommands = commands.filter((cmd) => {
    const q = query.toLowerCase().trim();
    if (!q) return true;
    return (
      cmd.title.toLowerCase().includes(q) ||
      cmd.description?.toLowerCase().includes(q) ||
      cmd.category.toLowerCase().includes(q)
    );
  });

  // Handle arrow keys & enter
  useEffect(() => {
    function handleNavigation(e: KeyboardEvent) {
      if (!isOpen) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev < filteredCommands.length - 1 ? prev + 1 : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev > 0 ? prev - 1 : filteredCommands.length - 1));
      } else if (e.key === "Enter" && filteredCommands[selectedIndex]) {
        e.preventDefault();
        filteredCommands[selectedIndex].action();
      }
    }

    window.addEventListener("keydown", handleNavigation);
    return () => window.removeEventListener("keydown", handleNavigation);
  }, [isOpen, filteredCommands, selectedIndex]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-overlay"
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.65)",
        backdropFilter: "blur(4px)",
        zIndex: 9999,
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: "14vh",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: "580px",
          background: "var(--bg-card-solid, #141414)",
          border: "1px solid var(--border)",
          borderRadius: "12px",
          boxShadow: "0 20px 40px rgba(0, 0, 0, 0.4)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Search Input Bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            padding: "14px 16px",
            borderBottom: "1px solid var(--border)",
            gap: "10px",
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ color: "var(--text-dim)" }}
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            aria-label="Find a page or scope"
            placeholder="Find a page or scope…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            style={{
              flex: 1,
              background: "transparent",
              border: "none",
              outline: "none",
              color: "var(--text-primary)",
              fontSize: "14px",
            }}
          />
          <kbd
            style={{
              fontSize: "11px",
              padding: "2px 6px",
              borderRadius: "4px",
              background: "var(--bg-tertiary)",
              color: "var(--text-dim)",
              border: "1px solid var(--border)",
            }}
          >
            ESC
          </kbd>
        </div>

        {/* Results List */}
        <div style={{ maxHeight: "360px", overflowY: "auto", padding: "8px" }}>
          {filteredCommands.length === 0 ? (
            <div style={{ padding: "24px 16px", textAlign: "center", color: "var(--text-dim)", fontSize: "13px" }}>
              No matching commands found
            </div>
          ) : (
            filteredCommands.map((cmd, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <div
                  key={cmd.id}
                  onClick={() => cmd.action()}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "10px 12px",
                    borderRadius: "6px",
                    cursor: "pointer",
                    background: isSelected ? "var(--bg-hover, rgba(255, 255, 255, 0.06))" : "transparent",
                    transition: "background 0.1s ease",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <span style={{ fontSize: "15px" }}>{cmd.icon}</span>
                    <div>
                      <div
                        style={{
                          fontSize: "13px",
                          fontWeight: 500,
                          color: isSelected ? "var(--text-bright, #fff)" : "var(--text-primary)",
                        }}
                      >
                        {cmd.title}
                      </div>
                      {cmd.description && (
                        <div style={{ fontSize: "11.5px", color: "var(--text-dim)", marginTop: "1px" }}>
                          {cmd.description}
                        </div>
                      )}
                    </div>
                  </div>
                  {cmd.shortcut && (
                    <kbd
                      style={{
                        fontSize: "11px",
                        padding: "2px 6px",
                        borderRadius: "4px",
                        background: "var(--bg-tertiary)",
                        color: "var(--text-dim)",
                        border: "1px solid var(--border)",
                        fontFamily: "monospace",
                      }}
                    >
                      {cmd.shortcut}
                    </kbd>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hint */}
        <div
          style={{
            padding: "8px 16px",
            borderTop: "1px solid var(--border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: "11px",
            color: "var(--text-dim)",
            background: "var(--bg-secondary)",
          }}
        >
          <span>Use ↑↓ to navigate, Enter to select</span>
          <span>Econara Command System</span>
        </div>
      </div>
    </div>
  );
}
